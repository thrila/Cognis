import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runs } from "../../test/runs.js";
import { OWN_ACCOUNT } from "../platform/phoenix.js";
import { decodeCopy, encodeCopy, follow, newCopy, opensOf, tooFar, type CopyLook, type CopyRules, type CopyState, type CopyStep, type Mark } from "./copy.js";
import { later, type WalletTrade } from "../model/wallet.js";
import { bpsOf } from "../model/fixed.js";
import { defaultPolicy, floorsOf, SLIP_BPS } from "./guardrails.js";

// SPEC.md "Wider strategy language", copying.

const T0 = Date.UTC(2026, 11, 31, 10);
const P = 100_000_000n;
const RULES: CopyRules = { wallet: "w", markets: [], maxDelayMs: 60_000, maxGapBps: 30, stopBps: 200, takeBps: 400, maxHoldMs: 3_600_000, policy: { ...defaultPolicy(OWN_ACCOUNT), max_trades_per_day: 50, max_losses_in_row: 20 } };
const mark = (price: bigint): Mark => ({ price, maxLeverage: 20, tradable: true });
let slot = 1;
const trade = (before: number, after: number, over: Partial<WalletTrade> = {}): WalletTrade => ({ place: [(slot += 1), 0, 0, 0], at: T0, symbol: "SOL", book: "0/0", before: BigInt(before), after: BigInt(after), price: 100n * P, ...over });
const look = (over: Partial<CopyLook> = {}): CopyLook => ({ trades: [], missed: false, marks: new Map([["SOL", mark(100n * P)]]), stopping: false, now: T0, ...over });
const ready = (): CopyState => follow(RULES, OWN_ACCOUNT, newCopy(OWN_ACCOUNT, T0), look()).state;
const go = (s: CopyState, over: Partial<CopyLook> = {}, c = RULES): CopyStep => follow(c, OWN_ACCOUNT, s, look(over));
const said = (s: CopyStep): string => s.log.map((l) => l.text).join(" ");
const opened = (): CopyState => go(ready(), { trades: [trade(0, 5)] }).state;

describe("copying a wallet", () => {
  it("copies nothing on its first look, and opens what the wallet opens after it", () => {
    const first = go(newCopy(OWN_ACCOUNT, T0), { trades: [trade(0, 5)] });
    expect([first.state.held, first.state.copied, first.state.passed]).toEqual([null, 0, 0]);
    expect(go(first.state, { trades: [trade(0, 5, { place: [1, 0, 0, 0] })] }).state.held).toBeNull();
    const s = opened();
    expect(s.held).toMatchObject({ symbol: "SOL", side: "long", theirs: 100n * P });
    expect(s.account.position).toMatchObject({ side: "long", entry: 10_005_000_000n });
    expect(s.held?.stop).toBe(9_804_900_000n);
    expect(s.held?.take).toBe(10_405_200_000n);
    expect(decodeCopy(encodeCopy(s))).toEqual(s);
  });
  it("opens nothing when the wallet adds to a trade, trims it, or closes it", () => {
    for (const [a, b] of [[5, 9], [9, 5], [5, 0], [-5, -9], [-5, 0], [0, 0]] as const) expect(opensOf(trade(a, b))).toBeNull();
    expect([opensOf(trade(0, 1)), opensOf(trade(0, -1)), opensOf(trade(5, -5)), opensOf(trade(-5, 5))]).toEqual(["long", "short", "short", "long"]);
  });
  it("closes when that same position is closed, and turns over with it", () => {
    const s = opened();
    expect(go(s, { trades: [trade(5, 2)] }).state.held).not.toBeNull();
    expect(go(s, { trades: [trade(5, 0, { book: "0/1" })] }).state.held).not.toBeNull();
    expect(go(s, { trades: [trade(5, 0, { symbol: "BTC" })] }).state.held).not.toBeNull();
    const out = go(s, { trades: [trade(5, 0)] });
    expect([out.state.held, said(out)]).toEqual([null, "The wallet closed its trade."]);
    expect(go(s, { trades: [trade(5, -5)] }).state.held).toMatchObject({ side: "short" });
  });
  it("MN-WL-5: is held to the delay and the price gap at their exact edges", () => {
    const at = (over: Partial<WalletTrade>, now = T0): string => said(go(ready(), { trades: [trade(0, 5, over)], now }));
    expect(at({}, T0 + 60_000)).toMatch(/Bought/);
    expect(at({}, T0 + 60_001)).toMatch(/seconds old/);
    expect(at({ at: T0 + 5_001 })).toMatch(/not one to trust/);
    // The copy buys at 100.05. 30 bps under that is a wallet price of 99.7507...
    expect(at({ price: 9_975_100_000n })).toMatch(/Bought/);
    expect(at({ price: 9_975_000_000n })).toMatch(/away from the wallet's/);
    expect(at({ price: 10_035_200_000n })).toMatch(/away from the wallet's/);
    expect([tooFar(10_030n, 10_000n, 30), tooFar(10_031n, 10_000n, 30), tooFar(9_970n, 10_000n, 30), tooFar(9_969n, 10_000n, 30), tooFar(1n, 0n, 30)]).toEqual([false, true, false, true, true]);
  });
  it("says why it did not copy a trade", () => {
    const why = (s: CopyState, over: Partial<CopyLook>, c = RULES): string => said(go(s, over, c));
    const open = [trade(0, 5)];
    expect(why(ready(), { trades: open }, { ...RULES, markets: ["BTC"] })).toMatch(/not on your list/);
    expect(why(ready(), { trades: open, marks: new Map() })).toMatch(/no price/);
    expect(why(ready(), { trades: open, marks: new Map([["SOL", { ...mark(100n * P), tradable: false }]]) })).toMatch(/shut/);
    expect(why(ready(), { trades: [trade(0, 5), trade(5, 0)] })).toMatch(/already left it/);
    expect(why(opened(), { trades: [trade(0, 5, { book: "1/0" })] })).toMatch(/the copy is in SOL/);
    expect(why({ ...ready(), pausedDay: Math.floor(T0 / 86_400_000) }, { trades: open })).toMatch(/paused/);
    expect(why({ ...ready(), tradesToday: 50 }, { trades: open })).toMatch(/trade limit/);
    expect(why({ ...ready(), lossesInRow: 20 }, { trades: open })).toMatch(/losses in a row/);
    expect(why(ready(), { trades: open }, { ...RULES, policy: { ...RULES.policy, max_leverage_x100: 0, daily_profit_cap_bps: null } })).toMatch(/under \$10/);
    expect(go(ready(), { trades: open, stopping: true })).toMatchObject({ end: "Stopped by you.", state: { held: null } });
  });
  it("minds its own stop, target and time, whatever the wallet does", () => {
    const at = (price: bigint, now = T0): string => said(go(opened(), { marks: new Map([["SOL", mark(price)]]), now }));
    expect(at(9_804_900_001n)).toBe("");
    expect(at(9_804_900_000n)).toMatch(/stop loss/);
    expect(at(10_405_199_999n)).toBe("");
    expect(at(10_405_200_000n)).toMatch(/take profit/);
    expect(at(100n * P, T0 + 3_599_999)).toBe("");
    expect(at(100n * P, T0 + 3_600_000)).toMatch(/as long as you allow/);
  });
  it("keeps its stop while the wallet cannot be read, and closes when trades were missed", () => {
    const blind = go(opened(), { trades: null });
    expect([blind.state.held !== null, blind.log.length]).toEqual([true, 1]);
    expect(go(blind.state, { trades: null }).log).toEqual([]);
    expect(said(go(blind.state, { trades: null, marks: new Map([["SOL", mark(90n * P)]]) }))).toMatch(/stop loss/);
    expect(said(go(blind.state))).toMatch(/can be read again/);
    expect(go(opened(), { missed: true }).state.held).toBeNull();
  });
  it("waits for a price to leave at, and forgets nothing meanwhile", () => {
    const wait = go(opened(), { trades: [trade(5, 0)], marks: new Map() });
    expect(wait.state).toMatchObject({ held: { leaving: "The wallet closed its trade." }, why: "Leaving SOL: waiting for its price." });
    expect(go(wait.state).state.held).toBeNull();
    const stop = go(opened(), { stopping: true, marks: new Map() });
    expect([stop.end, stop.state.held === null]).toEqual([null, false]);
    expect(go(stop.state, { stopping: true })).toMatchObject({ end: "Stopped by you.", state: { held: null } });
  });
  it("stops for the day, and for good, at the person's own lines", () => {
    const s = opened();
    const worth = (equity: bigint): CopyState => ({ ...s, account: { ...s.account, balance: equity } });
    const f = floorsOf(s.account, OWN_ACCOUNT, RULES.policy);
    const flat = new Map([["SOL", mark(s.account.position?.entry ?? 0n)]]);
    const day = go(worth(f.daily), { marks: flat });
    expect([day.end, day.state.held, day.state.pausedDay]).toEqual([null, null, Math.floor(T0 / 86_400_000)]);
    expect(go(worth(f.daily + 1n), { marks: flat }).state.held).not.toBeNull();
    expect(go(worth(f.drawdown), { marks: flat }).end).toMatch(/drawdown stop/);
    expect(go(day.state, { trades: [trade(0, 5, { at: T0 + 86_400_000 })], now: T0 + 86_400_000 }).state.held).not.toBeNull();
  });
  it("MN-WL-5: opens nothing once today's profit cap is reached", () => {
    const cap = { ...RULES, policy: { ...RULES.policy, daily_profit_cap_bps: 100 } };
    const s = ready();
    const line = bpsOf(s.account.starting, 100);
    const up = (won: bigint): string => said(go({ ...s, account: { ...s.account, balance: s.account.startOfDay + won } }, { trades: [trade(0, 5)] }, cap));
    expect(up(line)).toMatch(/Not copied: today's profit cap is reached/);
    expect(up(line - 1n)).toMatch(/Bought/);
  });
  it("minds a short trade the other way up, and one with no target or time only by its stop", () => {
    const s = go(ready(), { trades: [trade(0, -5)] }).state;
    const at = (from: CopyState, price: bigint, now = T0, c = RULES): string => said(go(from, { marks: new Map([["SOL", mark(price)]]), now }, c));
    const [stop, take] = [s.held?.stop ?? 0n, s.held?.take ?? 0n];
    expect([stop > 100n * P, take < 100n * P]).toEqual([true, true]);
    expect([at(s, stop - 1n), at(s, take + 1n)]).toEqual(["", ""]);
    expect(at(s, stop)).toMatch(/stop loss/);
    expect(at(s, take)).toMatch(/take profit/);
    const bare = { ...RULES, takeBps: null, maxHoldMs: null };
    const open = go(ready(), { trades: [trade(0, 5)] }, bare).state;
    expect(open.held?.take).toBeNull();
    expect(at(open, 150n * P, T0 + 7_200_000, bare)).toBe("");
    expect(at(open, 98n * P, T0, bare)).toMatch(/stop loss/);
  });
  it("counts what it copied, passed over, won and lost, and keeps the last trades", () => {
    const s = opened();
    expect(s).toMatchObject({ copied: 1, passed: 0, tradesToday: 1, wins: 0, lossesInRow: 0 });
    const out = (from: CopyState, price: bigint): CopyState => go(from, { trades: [trade(5, 0)], marks: new Map([["SOL", mark(price)]]) }).state;
    const won = out(s, 102n * P);
    expect(won).toMatchObject({ wins: 1, lossesInRow: 0, recent: [{ symbol: "SOL", side: "long", entry: 10_005_000_000n, openedAt: T0, closedAt: T0, why: "The wallet closed its trade." }] });
    expect(won.recent[0]?.pnl).toBeGreaterThan(0n);
    const lost = out(s, 99n * P);
    expect(lost).toMatchObject({ wins: 0, lossesInRow: 1 });
    expect(out({ ...s, lossesInRow: 3 }, 102n * P).lossesInRow).toBe(0);
    const again = out(go(lost, { trades: [trade(0, 5)] }).state, 99n * P);
    expect([again.copied, again.tradesToday, again.lossesInRow, again.recent.length]).toEqual([2, 2, 2, 2]);
    expect(go(s, { trades: [trade(0, 5, { book: "1/0" })] }).state.passed).toBe(1);
  });
  it("writes each step with the numbers behind it", () => {
    const s = go(ready(), { trades: [trade(0, 5)], now: T0 + 20_000 });
    const thread = `SOL@${String(T0 + 20_000)}`;
    expect(s.log).toMatchObject([
      { kind: "decision", name: "copy long", text: "The wallet went long SOL at 100.00, 20 seconds ago.", symbol: "SOL", thread, signals: ["wallet"], values: { their_price: 100, delay_s: 20 } },
      { kind: "fill", name: "opened", symbol: "SOL", thread, signals: ["wallet"], values: { price: 100.05, stop: 98.049 } },
    ]);
    expect(s.log[0]?.values["gap_pct"]).toBeCloseTo(0.05, 6);
    expect((s.log[1]?.values["size"] ?? 0) * 1e6).toBeCloseTo(Number(s.state.account.position?.size), 0);
    const out = go(s.state, { trades: [trade(5, 0)], marks: new Map([["SOL", mark(102n * P)]]) });
    expect(out.log).toMatchObject([{ kind: "fill", name: "closed", symbol: "SOL", thread, signals: ["wallet"], values: { pnl: Number(out.state.recent[0]?.pnl) / 1e6 } }]);
    expect(go(ready(), { trades: [trade(0, -5)] }).log[1]?.text).toMatch(/^Sold SOL/);
    expect(go(ready(), { trades: [trade(0, 5)], marks: new Map() }).log).toMatchObject([{ kind: "decision", name: "not copied", symbol: "SOL", values: { their_price: 100 } }]);
    expect(go(opened(), { missed: true }).log.map((l) => [l.kind, l.name])).toEqual([["note", "trades missed"], ["fill", "closed"]]);
    expect(go(ready(), { stopping: true }).log).toMatchObject([{ kind: "limit", name: "stopped", text: "Stopped by you." }]);
  });
  it("says where it stands", () => {
    expect(newCopy(OWN_ACCOUNT, T0)).toMatchObject({ blind: false, why: "Looking at the wallet for the first time." });
    expect(ready().why).toBe("Waiting for the wallet to open a trade.");
    expect(opened().why).toBe("Copying the wallet's long in SOL.");
    expect(go(ready(), { trades: null }).state.why).toBe("The wallet's trades cannot be read now. Trying again.");
    const paused = { ...ready(), pausedDay: Math.floor(T0 / 86_400_000) };
    expect(go(paused).state.why).toBe("Paused until 00:00 UTC.");
  });
  it("says it is paused once, and names the line it reached", () => {
    const s = opened();
    const f = floorsOf(s.account, OWN_ACCOUNT, RULES.policy);
    const at = { ...s, account: { ...s.account, balance: f.daily } };
    const flat = new Map([["SOL", mark(s.account.position?.entry ?? 0n)]]);
    const day = go(at, { marks: flat });
    expect(day.log.map((l) => [l.kind, l.name])).toEqual([["limit", "paused"], ["fill", "closed"]]);
    expect(day.log[0]?.text).toMatch(/^Equity \$.* reached today's stop at \$/);
    expect(go(day.state, { marks: flat }).log).toEqual([]);
    const over = go({ ...s, account: { ...s.account, balance: f.drawdown } }, { marks: flat });
    expect(over.end).toMatch(/^Equity \$.* reached your drawdown stop at \$/);
    expect(over.log.at(-1)).toMatchObject({ kind: "limit", name: "stopped" });
  });
  it("MN-WL-5: never takes the same trade twice, and measures a short from the price a short gets", () => {
    const t = trade(0, 5);
    const once = go(ready(), { trades: [t] }).state;
    const stopped = go(once, { trades: [t], marks: new Map([["SOL", mark(98n * P)]]) });
    expect(stopped.state).toMatchObject({ held: null, copied: 1, passed: 0 });
    expect(go(stopped.state, { trades: [t] })).toMatchObject({ log: [], state: { held: null, copied: 1, passed: 0 } });
    // A short sells at 99.95. 30 bps over that is a wallet price of 100.2507...
    const short = (price: bigint): string => said(go(ready(), { trades: [trade(0, -5, { price })] }));
    expect(short(10_025_000_000n)).toMatch(/Sold/);
    expect(short(10_025_100_000n)).toMatch(/away from the wallet's/);
  });
  it("puts any two trades in the order of the chain", () => {
    const place = fc.tuple(fc.nat(3), fc.nat(3), fc.nat(3), fc.nat(3));
    // A place read as one number in base 4 is a second way to order them.
    const one = (p: readonly number[]): number => p.reduce((sum, d) => sum * 4 + d, 0);
    fc.assert(fc.property(place, place, (a, b) => { expect(Math.sign(later(a, b))).toBe(Math.sign(one(a) - one(b))); }), { numRuns: runs(2_000) });
  });
});

// A second, simple version of the rules, written from SPEC.md in plain numbers. Every limit of the
// account is out of reach here, so what is left is whom to follow: when to be in, and which way.
interface Plain {
  their: Map<string, number>;
  mine: { book: string; symbol: string; side: number; stop: number; take: number; at: number } | null;
  price: Map<string, number>;
  now: number;
}
const BOOKS = ["0/0", "0/1"];
const SYMBOLS = ["SOL", "BTC"];
const Moves = fc.array(
  fc.record({
    wait: fc.constantFrom(1_000, 10_000, 59_000, 61_000, 1_800_000),
    /** Percent, whole: far from the edges that the examples above cover exactly. */
    moves: fc.tuple(fc.integer({ min: -5, max: 5 }), fc.integer({ min: -5, max: 5 })),
    trades: fc.array(fc.record({ book: fc.constantFrom(...BOOKS), symbol: fc.constantFrom(...SYMBOLS), to: fc.integer({ min: -2, max: 2 }), late: fc.constantFrom(0, 30_000, 90_000), off: fc.constantFrom(0, 0, 0, 100, -100) }), { maxLength: 4 }),
  }),
  { minLength: 1, maxLength: 40 },
);
describe("the copy against a plain model", () => {
  // Invariants: it is in exactly the trade the plain rules put it in; every entry is inside the delay and
  // the gap; every entry's worst loss is inside the risk it is allowed (MN-WL-5).
  it("MN-WL-5: agrees on every step", () => {
    let entries = 0;
    fc.assert(
      fc.property(Moves, (steps) => {
        const m: Plain = { their: new Map(), mine: null, price: new Map([["SOL", 100], ["BTC", 50_000]]), now: T0 };
        const c: CopyRules = { ...RULES, policy: { ...RULES.policy, risk_per_trade_bps: 1, daily_stop_bps: 900, daily_profit_cap_bps: null } };
        let s = follow(c, OWN_ACCOUNT, newCopy(OWN_ACCOUNT, T0), look()).state;
        let n = 0;
        for (const step of steps) {
          m.now += step.wait;
          SYMBOLS.forEach((sym, k) => m.price.set(sym, Math.round((m.price.get(sym) ?? 0) * (100 + (step.moves[k] ?? 0))) / 100));
          const priceOf = (sym: string): number => m.price.get(sym) ?? 0;
          const batch = step.trades.map((t) => {
            const key = `${t.book} ${t.symbol}`;
            const before = m.their.get(key) ?? 0;
            m.their.set(key, t.to);
            return { ...t, key, before, theirPrice: (priceOf(t.symbol) * (10_000 + t.off)) / 10_000, at: m.now - t.late };
          });
          // The plain rules.
          let mine = m.mine;
          if (mine !== null) {
            const p = priceOf(mine.symbol);
            if ((p - mine.stop) * mine.side <= 0 || (p - mine.take) * mine.side >= 0 || m.now - mine.at >= 3_600_000) mine = null;
          }
          batch.forEach((t, k) => {
            if (mine !== null && mine.book === t.book && mine.symbol === t.symbol && Math.sign(t.to) !== mine.side) mine = null;
            const side = Math.sign(t.to);
            const left = batch.slice(k + 1).some((x) => x.key === t.key && Math.sign(x.to) !== side);
            if (side === 0 || Math.sign(t.before) === side || mine !== null || left || t.late > 60_000 || t.off !== 0) return;
            const fill = priceOf(t.symbol) * (1 + side * 0.0005);
            mine = { book: t.book, symbol: t.symbol, side, stop: fill * (1 - side * 0.02), take: fill * (1 + side * 0.04), at: m.now };
          });
          m.mine = mine;
          const was = s;
          const r = follow(c, OWN_ACCOUNT, s, {
            trades: batch.map((t): WalletTrade => ({ place: [(n += 1), 0, 0, 0], at: t.at, symbol: t.symbol, book: t.book, before: BigInt(t.before), after: BigInt(t.to), price: BigInt(Math.round(t.theirPrice * 1e8)) })),
            missed: false,
            marks: new Map(SYMBOLS.map((sym) => [sym, mark(BigInt(Math.round(priceOf(sym) * 100)) * 1_000_000n)])),
            stopping: false,
            now: m.now,
          });
          s = decodeCopy(encodeCopy(r.state));
          expect(r.end).toBeNull();
          const got = s.held === null ? null : { book: s.held.book, symbol: s.held.symbol, side: s.held.side };
          expect(got).toEqual(mine === null ? null : { book: m.mine?.book, symbol: m.mine?.symbol, side: m.mine?.side === 1 ? "long" : "short" });
          const pos = s.account.position;
          expect(pos === null ? null : [pos.symbol, pos.side]).toEqual(s.held === null ? null : [s.held.symbol, s.held.side]);
          for (const l of r.log.filter((x) => x.name.startsWith("copy "))) {
            entries += 1;
            expect(l.values["delay_s"]).toBeLessThanOrEqual(60);
            expect(Math.abs(l.values["gap_pct"] ?? 99)).toBeLessThanOrEqual(0.3);
            expect(l.values["risk"]).toBeLessThanOrEqual((Number(was.account.balance) / 1e6) * 0.0001 * 1.05);
          }
        }
      }),
      { numRuns: runs(300) },
    );
    expect(entries).toBeGreaterThan(runs(300));
    expect(SLIP_BPS).toBe(5);
  });
});
