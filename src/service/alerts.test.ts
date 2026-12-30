import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { hits, Pattern } from "../core/pattern.js";
import { seededRandom } from "../core/random.js";
import { Tape } from "../core/script/tape.js";
import type { Result } from "../model/errors.js";
import { BAR_MS, TIMEFRAMES, type Candle, type Market } from "../model/venue.js";
import { fixedClock } from "../platform/clock.js";
import { AlertRepository } from "../repository/alerts.js";
import { newNotificationRepository } from "../repository/notifications.js";
import { PushDeviceRepository } from "../repository/push-devices.js";
import { AlertInput, AlertService, LookInput, MAX_ALERTS, sureWords } from "./alerts.js";
import { newNotifyService } from "./notify.js";
import { DeviceInput, MAX_DEVICES, PushService } from "./push.js";

const USER = "usr_aaaaaaaaaa";
const OTHER = "usr_bbbbbbbbbb";
const H = BAR_MS["1h"];
const T0 = 20_000 * 86_400_000;
const LEVEL = { symbol: "SOL", pattern: { kind: "price", level: 100 } };

let db: TestDb;
let clock: ReturnType<typeof fixedClock>;
let closes: Map<string, number[]>;
let asked: string[];
let broken: Set<string>;
let errors: ReturnType<typeof vi.spyOn>;
let n = 1n;

/** Bars from T0 on, as many as have opened; the last one is still forming. */
const barsOf = (symbol: string): Candle[] =>
  (closes.get(symbol) ?? []).flatMap((c, i, all): Candle[] => {
    const at = (v: number): bigint => BigInt(Math.round(v * 1e8));
    const o = all[i - 1] ?? c;
    return T0 + i * H > clock.now() ? [] : [{ time: T0 + i * H, open: at(o), high: at(Math.max(o, c)), low: at(Math.min(o, c)), close: at(c) }];
  });
const store = {
  markets: () => Promise.resolve({ value: [...closes.keys()].map((symbol): Market => ({ symbol, class: "crypto", maxLeverage: 10, tradable: true })), at: 0, current: true }),
  history: (s: string) => Promise.resolve(barsOf(s)),
  latest: (s: string, tf: string) => {
    asked.push(`${s} ${tf}`);
    return broken.has(s) ? Promise.reject(new Error(`no ${s}`)) : Promise.resolve(barsOf(s));
  },
};
const serviceOver = (alerts: AlertRepository, writes: Pick<AlertRepository, "fire"> = alerts): AlertService => {
  const random = () => seededRandom(n++);
  const notify = newNotifyService({ notifications: newNotificationRepository(db), watches: { fire: () => Promise.reject(new Error("not used")) }, alerts: writes, gate: { admit: () => Promise.reject(new Error("not used")) }, queue: null, clock, random, ownHost: "cognis.example", telegramSecret: null });
  return new AlertService({ alerts, store, notify, clock, random });
};
let service: AlertService;
const inbox = () => newNotificationRepository(db).listByUser(USER, 0, 200);
const View = z.object({ id: z.string(), words: z.string(), fired: z.number(), last_fired: z.object({ bar: z.number() }).nullable(), sure_words: z.string() });
const made = (r: Result<unknown>): z.output<typeof View> => {
  if (!r.ok) throw new Error(r.error.message);
  return View.parse(r.value);
};
const make = async (over: object = {}, user = USER) => made(await service.create(user, AlertInput.parse({ ...LEVEL, cooldown_bars: 0, ...over })));
const lists = async (user = USER) => z.array(View).parse(await service.list(user));
/** To the moment bar k has closed, give or take. */
const closeOf = (k: number, late = 1_000): void => {
  clock.advance(T0 + (k + 1) * H + late - clock.now());
};

beforeEach(async () => {
  db = sqliteDb();
  clock = fixedClock(T0);
  closes = new Map([["SOL", []], ["ETH", []]]);
  asked = [];
  broken = new Set();
  for (const u of [USER, OTHER]) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  await newNotificationRepository(db).setChannel({ userId: USER, kind: "telegram", target: "1", secret: null, minSeverity: "info", createdAt: 0 });
  service = serviceOver(new AlertRepository(db));
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe("market pattern alerts", () => {
  it("say how sure the pattern is, and tell of it once when its bar has closed", async () => {
    closes.set("SOL", [90, 101, 90, 95, 101, 102]);
    closeOf(3);
    const a = await make();
    expect(a).toMatchObject({ words: "SOL closed at or above 100", fired: 0, last_fired: null });
    // Bar 4 is forming: 101 is only its price so far (MN-AL-1), and bar 1 closed before the alert was made.
    clock.advance(H - 2_000);
    expect(await service.check(6)).toBe(0);
    clock.advance(2_000);
    expect(await service.check(6)).toBe(1);
    expect(await service.check(6)).toBe(0);
    const [note] = await inbox();
    expect(note).toMatchObject({ source: "watch", severity: "notable", title: "SOL closed at or above 100", linksJson: '{"market":"SOL"}' });
    expect(note?.body).toMatch(/^1h bar closed at 101\.00, \d{4}-\d\d-\d\d 05:00 UTC\. .* not a forecast\.$/);
    expect((await lists())[0]).toMatchObject({ fired: 1, last_fired: { bar: T0 + 4 * H } });
    closeOf(5);
    expect(await service.check(6)).toBe(0);
  });

  it("belong to one person, are capped, and refuse a market Garuda does not have", async () => {
    closes.set("SOL", [90]);
    closeOf(0);
    const results = await Promise.all(Array.from({ length: MAX_ALERTS + 3 }, () => service.create(USER, AlertInput.parse(LEVEL))));
    expect(results.filter((r) => r.ok)).toHaveLength(MAX_ALERTS);
    const id = (await lists())[0]?.id ?? "";
    expect(await lists(OTHER)).toEqual([]);
    expect(await service.remove(OTHER, id)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await service.remove(USER, id)).toMatchObject({ ok: true });
    expect(await lists()).toHaveLength(MAX_ALERTS - 1);
    expect(await service.create(USER, AlertInput.parse({ ...LEVEL, symbol: "NOPE" }))).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await service.create(USER, AlertInput.parse({ ...LEVEL, symbol: "eth" }))).toMatchObject({ ok: false, error: { message: "there are no prices for ETH yet" } });
    expect(AlertInput.safeParse({ ...LEVEL, cooldown_bars: 501 }).success).toBe(false);
  });

  // MN-AL-4: the sealed fifth changes nothing that is said about a pattern, only where it shows on a chart.
  it("judge a pattern without the sealed last fifth", async () => {
    const calm = Array.from({ length: 400 }, (_, i) => 90 + (i % 7));
    const sure = async (tail: number[]) => {
      closes.set("SOL", [...calm, ...tail]);
      closeOf(499);
      const r = await service.look(LookInput.parse({ symbol: "SOL", pattern: { kind: "price", level: 95 } }));
      return z.object({ sure: z.object({ times: z.number() }), sure_words: z.string(), recent: z.array(z.number()), now: z.boolean(), note: z.string() }).parse(r.ok ? r.value : null);
    };
    const a = await sure(Array.from({ length: 100 }, () => 50));
    const b = await sure([...Array.from({ length: 99 }, (_, i) => (i % 2 === 0 ? 10 : 500)), 500]);
    expect(b.sure).toEqual(a.sure);
    expect(a.sure.times).toBeGreaterThan(20);
    expect([a.now, b.now]).toEqual([false, true]);
    expect(b.recent.length).toBeGreaterThan(a.recent.length);
    expect(a.sure_words).toMatch(/^It came up \d+ times; 12 bars later price was higher \d+% of the time, against \d+% from any bar: (no better|better|worse) than usual\.$/);
  });

  // Invariants MN-AL-1, 2 and 5 against a reference: for any prices, any times the check runs and
  // any outages, the bars told of are those a plain loop over the spec would pick.
  it("tell of the bars the spec says, whenever the checks run", async () => {
    const pattern = Pattern.parse(LEVEL.pattern);
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom(90, 101), { minLength: 40, maxLength: 60 }), fc.integer({ min: 0, max: 4 }), fc.array(fc.record({ wait: fc.integer({ min: 60_000, max: 16 * H }), down: fc.boolean() }), { minLength: 1, maxLength: 12 }), async (cs, cooldown, checks) => {
        await db.batch([db.prepare("DELETE FROM deliveries"), db.prepare("DELETE FROM notifications"), db.prepare("DELETE FROM alerts")]);
        clock.advance(T0 + 2 * H - clock.now());
        closes.set("SOL", cs);
        await make({ cooldown_bars: cooldown });
        const want: number[] = [];
        let judged = 1;
        for (const c of checks) {
          clock.advance(c.wait);
          if (c.down) broken.add("SOL");
          else broken.clear();
          const before = asked.length;
          await service.check(6);
          if (c.down || asked.length === before) continue;
          const closed = Math.floor((clock.now() - T0) / H) - 1;
          const last = Math.min(closed, cs.length - 1);
          const t = new Tape(barsOf("SOL"));
          const from = Math.max(judged + 1, (want.at(-1) ?? -Infinity) + cooldown + 1, closed - 11);
          let hit: number | null = null;
          for (let i = from; i <= last; i += 1) if (hits(pattern, t, i)) hit = i;
          if (hit !== null) want.push(hit);
          judged = Math.max(judged, last);
        }
        broken.clear();
        const told = (await inbox()).map((x) => (Date.parse(`${/, (.{16}) UTC/.exec(x.body)?.[1]?.replace(" ", "T") ?? ""}:00Z`) - T0) / H - 1);
        expect(told.sort((a, b) => a - b)).toEqual(want);
      }),
      { numRuns: 120 },
    );
  });

  it("never leave a new bar unread for want of trying: a shut market is asked less often", async () => {
    closes.set("SOL", [90]);
    closeOf(0);
    await make();
    closeOf(1);
    for (let i = 0; i < 30; i += 1) {
      await service.check(6);
      clock.advance(60_000);
    }
    // Every six minutes on hourly bars, not every minute.
    expect(asked).toHaveLength(5);
  });

  it("keep checking the others when one market cannot be read, and never beyond the budget", async () => {
    closes = new Map(["AAA", "BBB", "CCC", "SOL"].map((s) => [s, [90, 101]]));
    closeOf(0);
    for (const symbol of closes.keys()) await make({ symbol });
    closeOf(1);
    broken = new Set(["AAA", "BBB"]);
    expect(await service.check(2)).toBe(0);
    expect(asked).toEqual(["AAA 1h", "BBB 1h"]);
    // The two that failed wait at the back of the line.
    clock.advance(60_000);
    expect(await service.check(2)).toBe(2);
    expect(asked.slice(2)).toEqual(["CCC 1h", "SOL 1h"]);
    broken.clear();
    clock.advance(5 * 60_000);
    expect(await service.check(6)).toBe(2);
    expect(errors).toHaveBeenCalledTimes(2);
  });

  it("ask for a market once however many alerts are on it, and pass over a stored rule that no longer reads", async () => {
    closes.set("SOL", [90, 101]);
    closeOf(0);
    await make();
    await make({ pattern: { kind: "price", level: 95 } });
    await make({ pattern: { kind: "price", level: 500 } });
    await db.prepare("INSERT INTO alerts (id, user_id, name, symbol, timeframe, pattern_json, severity, cooldown_bars, sure_json, checked_bar, created_at) VALUES ('alert_zzzzzzzzzz', ?, 'x', 'SOL', '1h', '{}', 'info', 0, '{}', 0, 0)").bind(USER).run();
    closeOf(1);
    expect(await service.check(6)).toBe(2);
    expect(asked).toEqual(["SOL 1h"]);
    expect(await lists()).toHaveLength(3);
  });

  // MN-AL-3: at every write a firing makes, a crash leaves all of it or none, and it is told next time.
  it("leave the firing and its notification together or neither, whichever write fails", async () => {
    closes.set("SOL", [90, 101]);
    closeOf(0);
    await make();
    closeOf(1);
    const rows = async () => z.object({ n: z.number() }).parse(await db.prepare("SELECT (SELECT COUNT(*) FROM notifications) + (SELECT COUNT(*) FROM deliveries) AS n").first()).n;
    for (const at of [0, 1, 2]) {
      db.failNextBatchAfter(at);
      expect(await service.check(6)).toBe(0);
      expect([await rows(), (await lists())[0]?.fired]).toEqual([0, 0]);
      clock.advance(6 * 60_000);
    }
    expect(await service.check(6)).toBe(1);
    expect(await rows()).toBe(2);
  });

  // MN-AL-2 under every order the database calls of several checks can resolve in.
  it("fire once for a bar however many checks race on it", async () => {
    const cs = [90, 101, 90, 101, 90, 101, 90, 101];
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), fc.integer({ min: 2, max: 4 }), fc.integer({ min: 0, max: 3 }), async (s, checks, cooldown) => {
        await db.batch([db.prepare("DELETE FROM deliveries"), db.prepare("DELETE FROM notifications"), db.prepare("DELETE FROM alerts")]);
        clock.advance(T0 + H + 1 - clock.now());
        closes.set("SOL", cs);
        await make({ cooldown_bars: cooldown });
        const raced = new Proxy(new AlertRepository(db), {
          get: (target, prop): unknown => {
            const v: unknown = Reflect.get(target, prop);
            if (typeof v !== "function") return v;
            return async (...args: unknown[]): Promise<unknown> => {
              await s.schedule(Promise.resolve(), `db ${String(prop)}`);
              const out: unknown = await Reflect.apply(v, target, args);
              return out;
            };
          },
        });
        const racing = serviceOver(raced);
        // The clock moves on between checks that are still going.
        const all = [1, 3, 5, 7].flatMap((k) => Array.from({ length: checks }, () => s.schedule(Promise.resolve(), `bar ${String(k)}`).then(() => { if (clock.now() < T0 + (k + 1) * H) closeOf(k); return racing.check(6); })));
        await s.waitFor(Promise.all(all));
        const bars = (await inbox()).map((x) => Number(/ (\d\d):00 UTC/.exec(x.body)?.[1]) - 1).sort((a, b) => a - b);
        expect(bars.length).toBeGreaterThanOrEqual(1);
        bars.slice(1).forEach((b, i) => expect(b - (bars[i] ?? 0)).toBeGreaterThan(cooldown));
        expect((await lists())[0]).toMatchObject({ fired: bars.length, last_fired: { bar: T0 + (bars.at(-1) ?? 0) * H } });
      }),
      { numRuns: 120 },
    );
    expect(errors).not.toHaveBeenCalled();
  });

  it("are checked on every timeframe", async () => {
    closes.set("SOL", [90, 90]);
    clock.advance(BAR_MS["4h"]);
    for (const timeframe of TIMEFRAMES) await make({ timeframe });
    clock.advance(BAR_MS["4h"]);
    await service.check(6);
    expect([...asked].sort()).toEqual(["SOL 15m", "SOL 1h", "SOL 4h", "SOL 5m"]);
  });
});

describe("devices with push on", () => {
  const KEYS = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  const device = (i: number) => DeviceInput.parse({ endpoint: `https://fcm.googleapis.com/fcm/send/${String(i)}`, ...KEYS, label: `Phone ${String(i)}` });
  const push = (key: string | null = "k") => new PushService({ devices: new PushDeviceRepository(db), clock, publicKey: key });
  const kinds = async (user = USER) => (await newNotificationRepository(db).channels(user)).map((c) => c.kind);

  it("open the push channel, are never shown with their address, and close it when the last one goes", async () => {
    expect(await push(null).add(USER, device(1))).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await push().add(USER, device(1))).toMatchObject({ ok: true });
    expect(await push().add(USER, device(2))).toMatchObject({ ok: true });
    expect(await push().add(USER, device(2))).toMatchObject({ ok: true });
    const state = await push().state(USER);
    expect(state.devices.map((d) => d.label).sort()).toEqual(["Phone 1", "Phone 2"]);
    expect(JSON.stringify(state)).not.toContain("googleapis");
    expect(await push().state(OTHER)).toEqual({ key: "k", devices: [] });
    // Someone else cannot turn it off.
    expect(await push().remove(OTHER, { endpoint: device(1).endpoint })).toMatchObject({ value: { removed: false } });
    expect(await push().remove(USER, { endpoint: device(1).endpoint })).toMatchObject({ value: { removed: true } });
    expect(await kinds()).toEqual(["push", "telegram"]);
    expect(await push().remove(USER, { endpoint: device(2).endpoint })).toMatchObject({ value: { removed: true } });
    expect(await kinds()).toEqual(["telegram"]);
  });
  it("move with the browser when another person signs in on it, and are capped", async () => {
    await push().add(USER, device(1));
    await push().add(OTHER, device(1));
    expect([(await push().state(USER)).devices.length, (await push().state(OTHER)).devices.length]).toEqual([0, 1]);
    for (let i = 2; i <= MAX_DEVICES + 1; i += 1) await push().add(USER, device(i));
    expect(await push().add(USER, device(99))).toMatchObject({ ok: false, error: { code: "limit_reached" } });
    expect((await push().state(USER)).devices).toHaveLength(MAX_DEVICES);
  });
  it("must be on a known push service with a browser's keys", () => {
    expect(DeviceInput.safeParse({ endpoint: "https://evil.example/x", ...KEYS }).success).toBe(false);
    expect(DeviceInput.safeParse({ endpoint: "https://fcm.googleapis.com/x", ...KEYS, auth: "AAAA" }).success).toBe(false);
  });
});

describe("the words for how sure a pattern is", () => {
  const s = { times: 40, worked: 24, usual: 0.5, share: 0.6, low: 0.4, high: 0.7, z: 1.2, verdict: "better" as const, move: 1 };
  // Each pattern is judged by what it aims at: on in its own direction, back when stretched, or simply far.
  it("name what was counted, for every pattern and side", () => {
    const did = (v: object): string => /price (.*) 60% of the time/.exec(sureWords(Pattern.parse(v), s))?.[1] ?? "";
    for (const kind of ["breakout", "trend_cross", "engulfing", "price"]) expect([did({ kind, side: "up", ...(kind === "price" ? { level: 1 } : {}) }), did({ kind, side: "down", ...(kind === "price" ? { level: 1 } : {}) })], kind).toEqual(["was higher", "was lower"]);
    expect([did({ kind: "stretched", side: "up" }), did({ kind: "stretched", side: "down" })]).toEqual(["was lower", "was higher"]);
    expect([did({ kind: "big_move" }), did({ kind: "big_move", side: "up" }), did({ kind: "big_move", side: "down" }), did({ kind: "squeeze" })]).toEqual(["moved more than usual", "was higher", "was lower", "moved more than usual"]);
  });
  it("say it once, and say when there is nothing to judge by", () => {
    const p = Pattern.parse({ kind: "breakout" });
    expect(sureWords(p, s)).toBe("It came up 40 times; 12 bars later price was higher 60% of the time, against 50% from any bar: better than usual.");
    expect(sureWords(p, { ...s, times: 1, verdict: "too_few" })).toBe("It came up 1 time; 12 bars later price was higher 60% of the time, against 50% from any bar: too few to say.");
    expect(sureWords(p, { ...s, share: null })).toBe("It has not come up in the stored bars, so there is nothing to judge it by.");
  });
});

describe("what an alert takes and gives", () => {
  it("reads a market in any case, fills in the rest, and refuses anything else", () => {
    const of = (v: object) => AlertInput.safeParse({ ...LEVEL, ...v });
    expect(of({ symbol: "sol" }).data).toMatchObject({ symbol: "SOL", timeframe: "1h", severity: "notable", cooldown_bars: 6 });
    expect(["", "SO L", "x".repeat(17), "SOL!", "!SOL"].map((symbol) => of({ symbol }).success)).toEqual([false, false, false, false, false]);
    expect([of({ name: "  " }).success, of({ name: " a " }).data?.name, of({ name: "x".repeat(61) }).success, of({ cooldown_bars: 500 }).success, of({ cooldown_bars: -1 }).success]).toEqual([false, "a", false, true, false]);
    expect(of({ extra: 1 }).success).toBe(false);
  });
  it("is given back whole, and never as a trade or a promise", async () => {
    closes.set("SOL", [90, 101, 90]);
    closeOf(2);
    const r = await service.create(USER, AlertInput.parse({ ...LEVEL, name: "My level", severity: "urgent", cooldown_bars: 3 }));
    expect(r).toMatchObject({ ok: true, value: { name: "My level", symbol: "SOL", timeframe: "1h", pattern: LEVEL.pattern, severity: "urgent", cooldown_bars: 3, fired: 0, last_fired: null, created_at: clock.now() } });
    expect(await service.list(USER)).toEqual([r.ok ? r.value : null]);
    const look = await service.look(LookInput.parse(LEVEL));
    expect(look).toMatchObject({ ok: true, value: { symbol: "SOL", timeframe: "1h", words: "SOL closed at or above 100", recent: [T0 + H], now: false, after_bars: 12, note: "Judged on past bars before the sealed last fifth. It says what happened before, not what will. An alert never trades." } });
  });
  it("says so when prices cannot be read, and when a stored rule no longer reads", async () => {
    closes.set("SOL", [90, 90]);
    closeOf(1);
    const a = await make();
    vi.spyOn(store, "history").mockRejectedValue(new Error("down"));
    expect(await service.look(LookInput.parse(LEVEL))).toMatchObject({ ok: false, error: { code: "internal", message: "prices could not be read just now", fix: "try again in a minute" } });
    expect(await service.create(USER, AlertInput.parse(LEVEL))).toMatchObject({ ok: false, error: { code: "internal" } });
    await db.prepare("UPDATE alerts SET pattern_json = '{\"kind\":\"gone\"}' WHERE id = ?").bind(a.id).run();
    expect(await service.list(USER)).toEqual([]);
    closes.set("SOL", [90, 90, 101]);
    closeOf(2);
    expect(await service.check(6)).toBe(0);
    expect(await inbox()).toEqual([]);
  });
});
