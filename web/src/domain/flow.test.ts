import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Guardrails, Sweep } from "../api/schemas.js";
import { controlsFor, fit, same } from "./guardrails.js";
import { age, filterWords, shortUsd, trialWords } from "./hunt.js";
import { doneSteps, isStep, lockedWords, nextStep, nextWords, passed, share, STEPS, timeLeft } from "./steps.js";
import { join, luckBar } from "./sweep.js";

const standing = fc.record({ stage: fc.constantFrom("test", "validating", "failed", "paper", "live"), tradable: fc.boolean(), onPaper: fc.boolean(), live: fc.boolean() });

describe("the five steps", () => {
  // Invariant: live is offered only when the server says it may trade or it already does, and
  // the done steps are always the ones right before the next.
  it("never offers live early, for every standing", () => {
    fc.assert(
      fc.property(standing, (s) => {
        const next = nextStep(s);
        if (next === "live") expect(s.tradable || s.live).toBe(true);
        if (!s.tradable && !s.live) expect(next).toBe(s.stage === "test" ? "test" : passed(s.stage) ? "paper" : "validate");
        // MN-LP-3: every stage past test says why its tests are closed.
        expect(lockedWords(s.stage) === null).toBe(s.stage === "test");
        const done = doneSteps(s);
        expect(done).toEqual(STEPS.slice(0, done.length));
        expect(done.includes(next)).toBe(s.live);
      }),
    );
  });
  it("says what is next", () => {
    const s = { stage: "paper" as const, tradable: false, onPaper: false, live: false };
    expect([nextWords({ ...s, stage: "test" }), nextWords(s), nextWords({ ...s, onPaper: true }), nextWords({ ...s, tradable: true }), nextWords({ ...s, live: true })]).toEqual(["Test and validate", "Start on paper", "On paper", "Take it live", "Trading live"]);
    expect([isStep("paper"), isStep("nope"), isStep(null)]).toEqual([true, false, false]);
  });
  it("time left and shares", () => {
    const h = 3_600_000;
    expect([timeLeft(0, 12 * h), timeLeft(8.5 * h, 12 * h), timeLeft(11.99 * h, 12 * h), timeLeft(13 * h, 12 * h)]).toEqual(["12 h left", "3 h 30 m left", "1 m left", "Time done"]);
    expect([share(1, 4), share(9, 4), share(-1, 4), share(1, 0)]).toEqual([25, 100, 0, 0]);
  });
});

const bps = fc.integer({ min: 100, max: 10_000 });
const limits = fc.record({ daily_loss_bps: bps, max_drawdown_bps: bps, profit_target_bps: bps, best_day_max_bps: fc.option(fc.integer({ min: 1_000, max: 10_000 })) });
const any = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
const rails: fc.Arbitrary<Guardrails> = fc.record({ daily_stop_bps: any, drawdown_stop_bps: any, risk_per_trade_bps: any, max_leverage_x100: any, max_trades_per_day: any, max_losses_in_row: any, daily_profit_cap_bps: fc.option(any) });

describe("guardrail controls", () => {
  // Invariant: whatever is asked, what the page sends is inside 90% of the account's own limits,
  // one trade never risks more than the day's stop, and a best-day rule always has its cap.
  it("always fit the account", () => {
    fc.assert(
      fc.property(rails, limits, (g, p) => {
        const f = fit(g, p);
        for (const c of controlsFor(p)) expect(f[c.key]).toBeLessThanOrEqual(c.max);
        expect(f.daily_stop_bps * 10_000).toBeLessThanOrEqual(p.daily_loss_bps * 9_000);
        expect(f.drawdown_stop_bps * 10_000).toBeLessThanOrEqual(p.max_drawdown_bps * 9_000);
        expect(f.risk_per_trade_bps).toBeLessThanOrEqual(f.daily_stop_bps);
        if (p.best_day_max_bps !== null) expect(f.daily_profit_cap_bps ?? Infinity).toBeLessThanOrEqual((p.profit_target_bps * p.best_day_max_bps) / 10_000);
        expect(same(fit(f, p), f)).toBe(true);
      }),
    );
  });
});

const test = (t: number | null): Sweep["tests"][number] => ({ symbol: "SOL", timeframe: "1h", x: 1, y: 2, own: false, verdict: "not_yet", net_pnl: "1.00", trades: 20, wins: 10, worst_drawdown_bps: 10, t, curve: [0] });
const part = (ts: readonly (number | null)[]): Sweep => ({ name: "x", program: { id: "a", name: "A" }, tests_run: ts.length, luck_bar: 0, beats_luck: true, note: "", markets: [], skipped: [], axes: [{ name: "stop", label: "Stop" }], tests: ts.map(test) });

describe("sweeps joined", () => {
  // Invariant: splitting the same tests into more sweeps never makes luck easier to beat.
  it("judge every test against the whole number run", () => {
    fc.assert(
      fc.property(fc.array(fc.array(fc.option(fc.double({ min: -9, max: 9, noNaN: true })), { maxLength: 9 }), { maxLength: 4 }), (groups) => {
        const whole = join([part(groups.flat())]);
        const split = join(groups.map(part));
        expect(split.bar).toBe(whole.bar);
        expect(split.beats).toBe(whole.beats);
        expect(split.best?.t ?? null).toBe(whole.best?.t ?? null);
        expect(split.beats).toBe(groups.flat().filter((t) => t !== null && t > luckBar(groups.flat().length)).length);
      }),
    );
  });
  it("by hand: nine tests need 2.1, thirty-six need 2.7", () => {
    expect([luckBar(1), luckBar(9).toFixed(1), luckBar(36).toFixed(1)]).toEqual([0, "2.1", "2.7"]);
  });
});

describe("hunt words", () => {
  it("read plainly", () => {
    const t = { ran_ms: 0, needs_ms: 1, trades: 0, needs_trades: 10, needs: ["time", "trades", "profit"], passed: false };
    expect([trialWords(t), trialWords({ ...t, needs: ["profit"] }), trialWords({ ...t, needs: [], passed: true })]).toEqual(["Needs more time, more trades and a profit", "Needs a profit", "Trial passed"]);
    expect([shortUsd(999), shortUsd(12_340), shortUsd(250_000), shortUsd(5e6), shortUsd(2e9)]).toEqual(["$999", "$12.3K", "$250K", "$5M", "$2B"]);
    expect([age(4), age(90), age(4_320), filterWords("dev"), filterWords("new_one")]).toEqual(["4 m", "2 h", "3 d", "Maker holds too much", "new_one"]);
  });
});
