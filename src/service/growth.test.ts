import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { pass } from "../../test/stages.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import { fixedClock } from "../platform/clock.js";
import { DAY_MS, GrowthRepository } from "../repository/growth.js";
import { firstSource, GrowthService, MOST_SOURCES_A_DAY, PAGE_GROUPS, pageGroup, sourceOf, staffFrom, type GrowthReport, type Steps } from "./growth.js";

// SPEC.md "Growth numbers".

const NOW = 20_000 * DAY_MS + 5_000;
const STAFF = "usr_staffstaff";
const Visit = z.object({ day: z.number(), page: z.string(), source: z.string(), device: z.string(), count: z.number() });

let db: TestDb;
beforeEach(() => {
  db = sqliteDb();
});
afterEach(() => db.close());

const service = (on: TestDb, now = NOW): GrowthService => new GrowthService({ growth: new GrowthRepository(on), clock: fixedClock(now), staff: new Set([STAFF]) });
const stored = async (on: TestDb): Promise<z.infer<typeof Visit>[]> => z.array(Visit).parse((await on.prepare("SELECT * FROM visits ORDER BY day, page, source, device").all()).results);

const report = async (on: TestDb, query: unknown, now = NOW): Promise<GrowthReport> => {
  const r = await service(on, now).report(STAFF, query);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
};

const anything = fc.oneof(fc.anything(), fc.string({ unit: "binary" }), fc.webUrl(), fc.emailAddress(), fc.ipV4(), fc.ipV6(), fc.domain());
const checked = /^(?=.{1,40}$)[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;

describe("what a visitor sends", () => {
  // MN-GR-3: a source is a checked host name or "other"; a page group is one of the fixed set.
  it("never becomes free text", () => {
    fc.assert(
      fc.property(anything, fc.string({ unit: "binary" }), (sent, path) => {
        const source = sourceOf(sent);
        expect(source).toMatch(checked);
        expect(source).not.toMatch(/^[0-9.]+$/);
        const kept = firstSource(sent);
        expect(kept).toBe(sent === undefined || sent === null ? null : source);
        expect(PAGE_GROUPS).toContain(pageGroup(path));
      }),
      { numRuns: 3_000 },
    );
  });

  it("keeps a host or a campaign name, and groups pages", () => {
    expect(["WWW.Google.com", " t.co ", "product_hunt", "1.2.3.4", "a b", "https://x.com/", "x".repeat(41), 7].map(sourceOf)).toEqual(["google.com", "t.co", "product_hunt", "other", "other", "other", "other", "other"]);
    expect(["/", "/docs/", "/u/ada", "/app", "/app/desk/dep_x", "/app/sign-in", "/privacy", "/nope", "constructor"].map(pageGroup)).toEqual(["home", "docs", "profile", "app", "app", "sign-in", "legal", "other", "other"]);
  });

  it("reads the staff list, leaving out what is not a user id", () => {
    expect([...staffFrom(` ${STAFF} ,, admin, usr_ , *`)]).toEqual([STAFF]);
    expect(staffFrom(undefined).size).toBe(0);
  });
});

describe("counting visits", () => {
  // The reference: every visit adds one to its own total; a named source the day has not seen is
  // "other" once the day is full.
  interface Model {
    day: number;
    totals: Map<string, number>;
    named: Map<number, Set<string>>;
  }
  interface Real {
    db: TestDb;
    repo: GrowthRepository;
  }
  const MOST = 3;
  class Count implements fc.AsyncCommand<Model, Real> {
    constructor(
      readonly source: string,
      readonly page: string,
      readonly device: string,
      readonly later: number,
    ) {}
    check(): boolean {
      return true;
    }
    async run(m: Model, r: Real): Promise<void> {
      m.day += this.later;
      const seen = m.named.get(m.day) ?? new Set<string>();
      m.named.set(m.day, seen);
      const fixed = this.source === "direct" || this.source === "other";
      const kept = fixed || seen.has(this.source) || seen.size < MOST ? this.source : "other";
      if (kept !== "direct" && kept !== "other") seen.add(kept);
      const key = `${String(m.day)} ${this.page} ${kept} ${this.device}`;
      m.totals.set(key, (m.totals.get(key) ?? 0) + 1);
      await r.repo.count(m.day, this.page, this.source, this.device, MOST);
      const got = new Map((await stored(r.db)).map((v) => [`${String(v.day)} ${v.page} ${v.source} ${v.device}`, v.count]));
      expect(got).toEqual(m.totals);
    }
    toString(): string {
      return `count(${this.source}, ${this.page}, ${this.device}, +${String(this.later)}d)`;
    }
  }

  it("matches the reference, with no more named sources a day than the cap", async () => {
    const command = fc.tuple(fc.constantFrom("a.com", "b.com", "c.com", "d.com", "e.com", "direct", "other"), fc.constantFrom("home", "app"), fc.constantFrom("phone", "desktop"), fc.constantFrom(0, 0, 0, 1)).map((a) => new Count(...a));
    await fc.assert(
      fc.asyncProperty(fc.commands([command], { maxCommands: 40 }), async (commands) => {
        const own = sqliteDb();
        try {
          await fc.asyncModelRun(() => ({ model: { day: 100, totals: new Map(), named: new Map() }, real: { db: own, repo: new GrowthRepository(own) } }), commands);
        } finally {
          own.close();
        }
      }),
      { numRuns: 100 },
    );
  });

  it("holds a day to 200 sources, whatever is sent", async () => {
    const growth = service(db);
    for (let i = 0; i < MOST_SOURCES_A_DAY + 20; i += 1) await growth.visit({ page: "/", source: `s${String(i)}.com`, device: "phone" });
    await growth.visit({ page: "/", source: "direct", device: "phone" });
    await growth.visit({ page: "/", source: "<script>", device: "fridge" });
    const rows = await stored(db);
    expect(new Set(rows.map((r) => r.source)).size).toBe(MOST_SOURCES_A_DAY);
    expect(rows.reduce((n, r) => n + r.count, 0)).toBe(MOST_SOURCES_A_DAY + 22);
  });

  // MN-GR-1, MN-GR-3: only the four set things and a count, however much is sent.
  it("keeps nothing else that was sent", async () => {
    await service(db).visit({ page: "/u/ada?token=secret", source: "News.example", device: "TOKEN", ua: "Mozilla/5.0", ip: "10.0.0.1" });
    expect(await stored(db)).toEqual([{ day: 20_000, page: "profile", source: "news.example", device: "other", count: 1 }]);
    for (const junk of [null, 4, "x", [], {}, { page: 4 }, { page: "x".repeat(201) }]) await service(db).visit(junk);
    expect((await stored(db)).length).toBe(1);
  });
});

type Kind = "agent" | "backtest" | "run" | "passed" | "failed" | "paper" | "sandbox" | "huntPaper" | "huntLive";
const KINDS: readonly Kind[] = ["agent", "backtest", "run", "passed", "failed", "paper", "sandbox", "huntPaper", "huntLive"];
interface Account {
  age: number;
  source: string | null;
  did: { kind: Kind; after: number }[];
}

async function seed(on: TestDb, accounts: readonly Account[]): Promise<void> {
  const run = async (sql: string, ...values: (string | number | null)[]): Promise<void> => {
    await on.prepare(sql).bind(...values).run();
  };
  for (const [i, a] of accounts.entries()) {
    const u = `u${String(i)}`;
    const made = NOW - a.age;
    await run("INSERT INTO users (id, wallet_pubkey, created_at, first_source) VALUES (?, NULL, ?, ?)", u, made, a.source);
    await run("INSERT INTO api_keys (id, user_id, key_hash, label, created_at) VALUES (?, ?, ?, 'k', 0)", `k${u}`, u, `h${u}`);
    for (const id of [`t${u}`, `p${u}`]) await run("INSERT INTO playbooks (id, version, user_id, name, symbol, spec_json, created_by, created_at) VALUES (?, 1, ?, 'n', 'SOL', '{}', 'me', 0)", id, u);
    await pass(on, `p${u}@1`);
    for (const [j, d] of a.did.entries()) {
      const id = `${u}-${String(j)}`;
      const at = made + d.after;
      if (d.kind === "agent") await run("INSERT INTO agents (user_id, key_id, name, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?)", u, `k${u}`, id, at, at);
      else if (d.kind === "backtest") await run("INSERT INTO playbook_tests (id, user_id, playbook_id, version, program, fingerprint, summary_json, result_json, created_at, last_at) VALUES (?, ?, ?, 1, 'squire', ?, '{}', '{}', ?, ?)", id, u, `t${u}`, id, at, at);
      else if (d.kind === "run") await run("INSERT INTO runs (id, user_id, strategy_id, strategy_version, tape_id, seed, settings_json, status, created_at) VALUES (?, ?, 's', 1, 't', '1', '{}', 'done', ?)", id, u, at);
      else if (d.kind === "passed" || d.kind === "failed") await run("INSERT INTO playbook_proofs (id, user_id, playbook_id, version, program, policy_json, passed, opened, result_json, created_at) VALUES (?, ?, ?, 1, 'squire', '{}', ?, 1, '{}', ?)", id, u, `t${u}`, d.kind === "passed" ? 1 : 0, at);
      else if (d.kind === "paper") await run("INSERT INTO deployments (id, user_id, playbook_id, playbook_version, mode, program_json, policy_json, status, state_json, created_at) VALUES (?, ?, ?, 1, 'paper', '{}', '{}', 'stopped', '{}', ?)", id, u, `p${u}`, at);
      else if (d.kind === "sandbox") {
        await run("INSERT OR IGNORE INTO venue_connections (id, user_id, label, mode, tier, venue_account, personal, sealed_key, hint, created_at) VALUES (?, ?, 'l', 'sandbox', 'squire', ?, 0, 'x', '0000', 0)", `c${u}`, u, `v${u}`);
        await run("INSERT INTO deployments (id, user_id, playbook_id, playbook_version, mode, connection_id, venue_account, program_json, policy_json, status, state_json, created_at) VALUES (?, ?, ?, 1, 'sandbox', ?, ?, '{}', '{}', 'stopped', '{}', ?)", id, u, `p${u}`, `c${u}`, `v${u}`, at);
      } else await run("INSERT INTO hunts (id, user_id, name, spec_json, mode, status, state_json, next_at, created_at) VALUES (?, ?, 'h', '{}', ?, 'stopped', '{}', 0, ?)", id, u, d.kind === "huntPaper" ? "paper" : "live", at);
    }
  }
}

// The reference model of the funnel, written from SPEC.md: each account once per step.
function steps(accounts: readonly Account[]): Steps {
  const who = (f: (a: Account) => boolean): number => accounts.filter(f).length;
  const did = (...kinds: Kind[]) => (a: Account): boolean => a.did.some((d) => kinds.includes(d.kind));
  const old = (a: Account): boolean => a.age >= 14 * DAY_MS;
  const back = (a: Account): boolean => a.did.some((d) => ["run", "backtest", "paper", "sandbox", "huntPaper", "huntLive"].includes(d.kind) && d.after >= 7 * DAY_MS && d.after < 14 * DAY_MS);
  return {
    signed_up: accounts.length,
    agent: who(did("agent")),
    tested: who(did("backtest", "run")),
    validated: who(did("passed")),
    paper: who(did("paper", "huntPaper")),
    week2: who((a) => old(a) && back(a)),
    week2_of: who(old),
    week2_early: who((a) => !old(a)),
  };
}
const monday = (at: number): number => {
  const d = new Date(at);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
};
const grouped = <K>(accounts: readonly Account[], key: (a: Account) => K): Map<K, Steps> => new Map([...new Set(accounts.map(key))].map((k) => [k, steps(accounts.filter((a) => key(a) === k))]));

const near = (days: number) => fc.constantFrom(days * DAY_MS - 1, days * DAY_MS, days * DAY_MS + 1);
const account: fc.Arbitrary<Account> = fc.record({
  age: fc.oneof(fc.integer({ min: 0, max: 60 * DAY_MS }), near(14), near(30)),
  source: fc.constantFrom(null, "direct", "a.com", "b.com"),
  did: fc.array(fc.record({ kind: fc.constantFrom(...KINDS), after: fc.oneof(fc.integer({ min: 0, max: 30 * DAY_MS }), near(7), near(14)) }), { maxLength: 6 }),
});

describe("the funnel", () => {
  // MN-GR-5: each step counts an account once, and no step has more accounts than signed up.
  it("matches the reference model, in total, by source and by week", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(account, { maxLength: 8 }), async (accounts) => {
        const own = sqliteDb();
        try {
          await seed(own, accounts);
          const got = await report(own, {});
          const inside = accounts.filter((a) => a.age <= 30 * DAY_MS);
          expect(got.funnel).toEqual(steps(inside));
          expect(new Map(got.sources.map(({ source, visits: _visits, ...rest }) => [source, rest]))).toEqual(grouped(inside, (a) => a.source ?? "unknown"));
          expect(new Map(got.weeks.map(({ week, ...rest }) => [week, rest]))).toEqual(grouped(inside, (a) => monday(NOW - a.age)));
          for (const s of [got.funnel, ...got.sources, ...got.weeks]) for (const n of [s.agent, s.tested, s.validated, s.paper, s.week2_of]) expect(n).toBeLessThanOrEqual(s.signed_up);
        } finally {
          own.close();
        }
      }),
      { numRuns: 300 },
    );
  });

  it("gives visits by day with empty days as nothing, and by source beside the sign-ups", async () => {
    await service(db, NOW - 2 * DAY_MS).visit({ page: "/", source: "a.com", device: "phone" });
    await service(db).visit({ page: "/", source: "a.com", device: "phone" });
    await service(db).visit({ page: "/docs", source: "b.com", device: "desktop" });
    await service(db, NOW - 10 * DAY_MS).visit({ page: "/", source: "old.com", device: "phone" });
    await seed(db, [{ age: DAY_MS, source: "a.com", did: [] }]);
    const got = await report(db, { from: String(NOW - 2 * DAY_MS), to: String(NOW) });
    expect(got.days.map((d) => d.visits)).toEqual([1, 0, 2]);
    expect(got.sources.map((s) => [s.source, s.visits, s.signed_up])).toEqual([["a.com", 2, 1], ["b.com", 1, 0]]);
  });

  // MN-GR-2.
  it("gives nothing to anyone not named, and refuses a period that makes no sense", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), fc.anything(), async (user, query) => {
        fc.pre(user !== STAFF);
        expect(await service(db).report(user, query)).toMatchObject({ ok: false, error: { code: "not_found" } });
      }),
    );
    const code = async (q: unknown): Promise<string> => {
      const r = await service(db).report(STAFF, q);
      return r.ok ? "ok" : r.error.code;
    };
    expect(await code({ from: "5", to: "4" })).toBe("invalid_input");
    expect(await code({ from: "0", to: String(NOW) })).toBe("invalid_input");
    expect(await code({ from: "-1" })).toBe("invalid_input");
    expect(await code({ from: String(NOW - 366 * DAY_MS), to: String(NOW) })).toBe("ok");
    expect(await code({ to: "0" })).toBe("ok");
  });
});
