import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { token } from "../../test/fake-jupiter.js";
import { runs } from "../../test/runs.js";
import { LAUNCHPADS } from "../model/launchpads.js";
import { blocked, BUY_COST, entryFor, equityOf, factsOf, HuntInput, lamports, lossLine, newHunt, next, observe, paperBuy, paperSell, refusedBy, type Hunt, type HuntState, type Token } from "./hunt.js";
import { TOKEN_EXAMPLES, TOKEN_LANGUAGE } from "./library.js";
import { readScript } from "./script/script.js";
import { FACTS, SETTINGS, TOKENS } from "./script/token.js";
import { parseTokenFile, toTokenSource } from "./token-file.js";

const MIN = 60_000;
const T0 = 20_000 * 86_400_000 + 3_600_000;
const HEAD = 'name = "T"\nvenue = "pumpfun"\n';
const fileOf = (body: string, top = ""): string => `${HEAD}${top}\ndef on_token():\n${body
  .split("\n")
  .map((l) => `    ${l}`)
  .join("\n")}\n`;
const hunt = (source: string, params = {}): Hunt => {
  const r = parseTokenFile(source, params);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.hunt;
};
const issue = (source: string, params = {}): string => {
  const r = parseTokenFile(source, params);
  return r.ok ? "accepted" : `${String(r.issues[0]?.line)}: ${r.issues[0]?.message ?? ""}`;
};
const young = (over: Partial<Token> = {}): Token => token({ createdAt: T0 - 30 * MIN, ...over });

const usd = fc.double({ min: 0, max: 1e10, noNaN: true });
const share = fc.double({ min: 0, max: 100, noNaN: true });
/** Any token the feed could describe, the kind that passes most checks and its edges included. */
const anyToken: fc.Arbitrary<Token> = fc
  .record({ launchpad: fc.constantFrom(...LAUNCHPADS), age: fc.oneof(fc.constantFrom(5, 1_440, 4.99, 1_441), fc.integer({ min: 0, max: 100_000 })), graduated: fc.boolean(), liquidity: fc.oneof(fc.constantFrom(10_000, 50_000), usd), mcap: fc.oneof(fc.constantFrom(20_000, 100_000, 5_000_000), usd), holders: fc.oneof(fc.constantFrom(149, 150, 5_000), fc.nat()), traders1h: fc.oneof(fc.constantFrom(49, 50, 900), fc.nat()), volume1h: fc.oneof(fc.constantFrom(10_000, 90_000), usd), volume5m: usd, change5m: fc.oneof(fc.constantFrom(5, 60, 20), fc.double({ min: -100, max: 5_000, noNaN: true })), buyShare5m: fc.oneof(fc.constantFrom(55, 80), share), devPct: fc.option(fc.oneof(fc.constant(5), share)), topPct: fc.option(fc.oneof(fc.constant(30), share)), safeRights: fc.boolean() })
  .map(({ age, ...t }) => young({ ...t, createdAt: T0 - Math.round(age * MIN) }));
/** Mostly good tokens, one thing at a time wrong, so that both answers come up. */
const nearly = fc.tuple(anyToken, fc.constantFrom<keyof Token>("launchpad", "createdAt", "graduated", "liquidity", "mcap", "holders", "traders1h", "volume1h", "change5m", "buyShare5m", "devPct", "topPct", "safeRights")).map(([t, k]) => young({ [k]: t[k], volume5m: t.volume5m }));

const older = fc
  .record({ stage: fc.constantFrom("any", "any", "graduated", "curve"), pads: fc.uniqueArray(fc.constantFrom(...LAUNCHPADS), { minLength: 1 }), dev: fc.constantFrom(0, 5, 99.5, 100), top: fc.constantFrom(12.25, 30, 100), safe: fc.boolean(), stop: fc.integer({ min: 12, max: 360 }), take: fc.integer({ min: 3, max: 5_000 }), trail: fc.option(fc.integer({ min: 3, max: 90 })), hold: fc.integer({ min: 2, max: 10_080 }), move: fc.integer({ min: -100, max: 59 }), liquidity: fc.oneof({ weight: 3, arbitrary: fc.constant(10_000) }, { weight: 1, arbitrary: fc.integer({ min: 0, max: 400_000 }) }) })
  .map((r): Hunt => HuntInput.parse({ name: 'Old "one"', filters: { stage: r.stage, launchpads: r.pads, max_dev_pct: r.dev, max_top_holders_pct: r.top, safe_rights: r.safe, min_liquidity_usd: r.liquidity }, entry: { min_change_5m_pct: r.move }, exit: { stop_loss_pct: r.stop / 4, take_profit_pct: r.take, trailing_pct: r.trail, max_hold_min: r.hold }, guardrails: { max_round_trip_pct: 7.5 } }));

describe("older setups as files", () => {
  // Two implementations of one meaning: the filters, and the file they are shown as.
  it("pick the same tokens, for any setup and any token", () => {
    let bought = 0;
    fc.assert(
      fc.property(older, fc.array(fc.oneof(anyToken, nearly), { minLength: 1, maxLength: 12 }), (h, drawn) => {
        const file = hunt(toTokenSource(h));
        // Most of them from a launchpad the setup takes, or nearly all would stop there.
        const tokens = drawn.map((t, i) => (i % 4 === 0 ? t : { ...t, launchpad: h.filters.launchpads[0] ?? t.launchpad }));
        expect(file.guardrails).toEqual(h.guardrails);
        expect(file.filters.launchpads).toEqual(h.filters.launchpads);
        for (const t of tokens) {
          expect(refusedBy(file, t, T0) === null).toBe(refusedBy(h, t, T0) === null);
          if (refusedBy(h, t, T0) === null) bought += 1;
        }
        const [a, b] = [h, file].map((x) => next(x, newHunt(x, T0), tokens, false, T0));
        expect(b?.kind === "buy" ? [b.token.mint, b.token.volume5m, b.size] : b).toEqual(a?.kind === "buy" ? [a.token.mint, a.token.volume5m, a.size] : a);
      }),
      { numRuns: runs(400) },
    );
    expect(bought).toBeGreaterThan(runs(100));
  });
  it("leave them at the same moment and for the same reason", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(older, fc.array(fc.tuple(fc.integer({ min: 20, max: 300 }), fc.integer({ min: 1, max: 4 })), { minLength: 1, maxLength: 40 }), (h, path) => {
        const file = hunt(toTokenSource(h));
        const t = young({ launchpad: "pump.fun" });
        const start = (x: Hunt): HuntState => paperBuy(newHunt(x, T0), t, lamports(0.1), 1_000n, T0, x === file ? { stopBps: Math.round(h.exit.stop_loss_pct * 100), takeBps: h.exit.take_profit_pct * 100, trailBps: h.exit.trailing_pct === null ? null : h.exit.trailing_pct * 100, holdMin: h.exit.max_hold_min, because: [] } : null);
        let [a, b, usdNow, now] = [start(h), start(file), t.usd, T0];
        for (const [pct, wait] of path) {
          usdNow = (usdNow * pct) / 100;
          now += wait * MIN;
          [a, b] = [observe(a, new Map([[t.mint, usdNow]]), now), observe(b, new Map([[t.mint, usdNow]]), now)];
          const [x, y] = [next(h, a, [], false, now), next(file, b, [], false, now, new Map([[t.mint, t]]))];
          expect(y.kind === "sell" ? y.exit : y.kind).toBe(x.kind === "sell" ? x.exit : x.kind);
          if (x.kind === "sell") return void seen.add(x.exit);
        }
      }),
      { numRuns: runs(400) },
    );
    expect([...seen].sort()).toEqual(expect.arrayContaining(["stop", "target"]));
  });
});

describe("a token file", () => {
  it("reads every fact of a token under its own name", () => {
    const t = young({ createdAt: T0 - 90 * MIN, usd: 0.25, liquidity: 1, mcap: 2, holders: 3, traders1h: 4, volume1h: 5, volume5m: 6, change5m: 7, buyShare5m: 8, devPct: 9, topPct: 10, safeRights: true, graduated: false });
    const want: Record<(typeof FACTS)[number], number> = { age: 90, price: 0.25, liquidity: 1, market_cap: 2, holders: 3, traders_1h: 4, volume_1h: 5, volume_5m: 6, change_5m: 7, buy_share: 8, dev_share: 9, top_share: 10, safe: 1, graduated: 0 };
    expect(Object.fromEntries(FACTS.map((f, i) => [f, factsOf(t, T0)[i]]))).toEqual(want);
    for (const f of FACTS) {
      const score = f === "safe" || f === "graduated" ? `1 if ${f} else 0` : f;
      expect([f, entryFor(hunt(fileOf(`buy(stop=20, score=${score})`)), t, T0)?.score]).toEqual([f, want[f]]);
    }
  });
  it("carries its exits, its size and its reasons with the purchase, and skips what the feed does not say", () => {
    const h = hunt(fileOf('a = signal("clean", dev_share < 5)\nsignal("huge", holders > 1_000_000)\nif a:\n    buy(stop=12.5, target=40, trail=9, hold=33, size=0.5)', "per_trade = 0.2\n"));
    expect(entryFor(h, young(), T0)).toEqual({ plan: { stopBps: 1_250, takeBps: 4_000, trailBps: 900, holdMin: 33, because: ["clean"] }, score: 0, size: lamports(0.1) });
    expect(entryFor(h, young({ devPct: null }), T0)).toBeNull();
    expect(entryFor(h, young({ launchpad: "moonshot" }), T0)).toBeNull();
    // Turned round, a missing number would pass a plain comparison: the token is skipped all the same.
    expect(entryFor(hunt(fileOf("if not dev_share > 5:\n    buy(stop=20)")), young({ devPct: null }), T0)).toBeNull();
    // What is never asked may be missing.
    expect(entryFor(hunt(fileOf("buy(stop=20)")), young({ devPct: null, topPct: null }), T0)).not.toBeNull();
  });
  it("takes the highest score first, and what trades most between equals", () => {
    const h = hunt(fileOf("buy(stop=20, score=holders)"));
    const [a, b, c] = [young({ mint: "a", holders: 10, volume5m: 9 }), young({ mint: "b", holders: 20, volume5m: 1 }), young({ mint: "c", holders: 20, volume5m: 2 })];
    for (const list of [[a, b, c], [c, b, a]]) expect(next(h, newHunt(h, T0), list, false, T0)).toMatchObject({ kind: "buy", token: { mint: "c" } });
  });
  it("MN-PF-10: sells when the file asks, but never later than its own stop", () => {
    const h = hunt(fileOf("if position.open:\n    if buy_share < 40 or position.peak > 30 or position.minutes > 50:\n        go_flat()\n    return\nbuy(stop=20)"));
    const t = young();
    const s = paperBuy(newHunt(h, T0), t, lamports(0.1), 1_000n, T0, entryFor(h, t, T0)?.plan ?? null);
    const at = (state: HuntState, by: number, now: number, facts: Partial<Token> = {}) => next(h, observe(state, new Map([[t.mint, t.usd * by]]), now), [], false, now, new Map([[t.mint, young(facts)]]));
    expect(at(s, 1, T0 + MIN).kind).toBe("wait");
    expect(at(s, 1, T0 + MIN, { buyShare5m: 39 })).toMatchObject({ kind: "sell", exit: "signal" });
    expect(at(s, 1.31, T0 + MIN)).toMatchObject({ exit: "signal" });
    expect(at(s, 1, T0 + 51 * MIN)).toMatchObject({ exit: "signal" });
    expect(at(s, 0.8, T0 + MIN, { buyShare5m: 39 })).toMatchObject({ exit: "stop" });
    // With nothing said about the token now, its stop still holds.
    expect(next(h, observe(s, new Map([[t.mint, t.usd * 0.5]]), T0 + MIN), [], false, T0 + MIN)).toMatchObject({ exit: "stop" });
  });
  // Invariant: whatever a file asks and whatever tokens do, losing everything open still leaves the total limit whole.
  it("MN-PF-9: no file spends past its limits, even when every token goes to zero", () => {
    fc.assert(
      fc.property(fc.record({ size: fc.integer({ min: 10, max: 100 }), per: fc.integer({ min: 1, max: 49 }), open: fc.integer({ min: 1, max: 5 }) }), fc.array(fc.tuple(fc.constantFrom("buy", "zero", "win"), fc.integer({ min: 1, max: 700 })), { maxLength: 60 }), (r, moves) => {
        const h = hunt(fileOf(`buy(stop=90, size=${String(r.size / 100)})`, `per_trade = ${String(r.per / 100)}\nmax_open = ${String(r.open)}\nmax_losses_in_row = 20\nmax_trades_per_day = 200\n`));
        let s = newHunt(h, T0);
        let now = T0;
        for (const [i, [kind, wait]] of moves.entries()) {
          now += wait * MIN;
          s = observe(s, new Map(s.held.map((p) => [p.mint, p.entryUsd])), now);
          const p = s.held[0];
          if (kind === "buy") {
            const n = next(h, s, [young({ mint: `m${String(i)}` })], false, now);
            if (n.kind === "buy") {
              expect(n.size <= lamports(h.guardrails.per_trade_sol)).toBe(true);
              expect(blocked(h, s)).toBeNull();
              s = paperBuy(s, n.token, n.size, 1_000n, now, n.plan);
            }
          } else if (p !== undefined) s = paperSell(s, p, kind === "zero" ? 0n : p.size * 2n, "stop", now).state;
          expect(s.cash >= lossLine(h) - BUY_COST).toBe(true);
          expect(s.held.length).toBeLessThanOrEqual(r.open);
          expect(equityOf(s) >= s.cash).toBe(true);
        }
      }),
      { numRuns: runs(200) },
    );
  });
  it("says what is wrong, and on which line", () => {
    expect(issue(fileOf("buy(target=5)"))).toContain("buy needs a stop");
    expect(issue(fileOf("buy(stop=2)"))).toContain("from 3 to 90%");
    expect(issue(fileOf("buy(stop=91)"))).toContain("from 3 to 90%");
    expect(issue(fileOf("buy(stop=20, size=1.5)"))).toContain("from 0.1 to 1");
    expect(entryFor(hunt(fileOf("buy(stop=holders)")), young({ holders: 91 }), T0)).toBeNull();
    expect(issue(fileOf("buy(stop=20, hold=2.5)"))).toContain("a whole number from 2 to 10080 minutes");
    expect(issue(fileOf("buy(stop=20, leverage=5)"))).toContain("not `leverage`");
    expect(issue(fileOf("x = close\nbuy(stop=20)"))).toContain("`close` is not set anywhere");
    expect(issue(fileOf("x = rsi(price, 14)\nbuy(stop=20)"))).toContain("there is no `rsi` here");
    expect(issue(fileOf("pass"))).toContain("the file never buys");
    expect(issue(`${HEAD}def on_bar():\n    pass\n`)).toContain("needs an on_token() function");
    expect(issue(fileOf("buy(stop=20)", "per_trade = 0.5\ndaily_loss = 0.5\n"))).toBe("3: `per_trade`: must be below the daily loss limit: one token can go to zero");
    expect(issue(fileOf("buy(stop=20)", 'launchpads = ["pump.fun", "nowhere"]\n'))).toMatch(/^3: `launchpads`/);
    expect(issue(fileOf("buy(stop=20)", "max_open = 9\n"))).toMatch(/^3: `max_open`/);
    // Each kind of file sends the other's to the right place.
    const wrong = readScript(TOKEN_EXAMPLES[0]?.source ?? "");
    expect(wrong.ok ? "" : wrong.issue.message).toContain("start_token_hunt");
    expect(issue('name = "T"\nuniverse = ["SOL"]\ntimeframe = "1h"\ndef on_token():\n    buy(stop=20)\n')).toContain('set `venue` at the top');
  });
  it("MN-SF-2: answers any text at all, and every damaged version of a real file", () => {
    fc.assert(fc.property(fc.string({ unit: "binary", maxLength: 300 }), (s) => typeof parseTokenFile(s).ok === "boolean"), { numRuns: runs(300) });
    const real = TOKEN_EXAMPLES.map((e) => e.source);
    fc.assert(
      fc.property(fc.constantFrom(...real), fc.nat(), fc.nat({ max: 30 }), fc.constantFrom("", "(", ")", ":", "\n", " ", "=", "9", '"', "buy"), (s, at, cut, put) => {
        const i = at % s.length;
        const r = parseTokenFile(s.slice(0, i) + put + s.slice(i + cut));
        if (r.ok) entryFor(r.hunt, young(), T0);
        return true;
      }),
      { numRuns: runs(600) },
    );
  });
  it("has starters that are read and find something, and a guide that names every word", () => {
    const good = young({ createdAt: T0 - 800 * MIN, liquidity: 60_000, mcap: 200_000, holders: 900, change5m: 12, volume5m: 6_000 });
    for (const e of TOKEN_EXAMPLES) {
      const h = hunt(e.source);
      expect([e.id, h.name, (h.script?.params.length ?? 0) > 3, h.script?.signals.length, entryFor(h, good, T0)?.plan?.because.length]).toEqual([e.id, e.title, true, 4, 4]);
    }
    for (const word of [...FACTS, ...SETTINGS, ...TOKENS.calls.keys(), ...[...TOKENS.position.keys()].map((k) => `position.${k}`), ...LAUNCHPADS]) expect([word, TOKEN_LANGUAGE.includes(word)]).toEqual([word, true]);
  });
  it("takes values for its variables inside their bounds", () => {
    const h = hunt(TOKEN_EXAMPLES[0]?.source ?? "", { stop: 33 });
    expect(entryFor(h, young(), T0)?.plan?.stopBps).toBe(3_300);
    expect(issue(TOKEN_EXAMPLES[0]?.source ?? "", { stop: 91 })).toContain("it must be from 3 to 90");
    expect(issue(TOKEN_EXAMPLES[0]?.source ?? "", { nothing: 1 })).toContain("no variable called");
  });
});
