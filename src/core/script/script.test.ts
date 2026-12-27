import fc from "fast-check";
import { runs } from "../../../test/runs.js";
import { describe, expect, it } from "vitest";
import type { Candle } from "../../model/venue.js";
import { EXAMPLES, LANGUAGE } from "../library.js";
import { CALLS, NAMES } from "./builtins.js";
import { MAX_SOURCE } from "./lexer.js";
import { readScript, type Passed, type Script } from "./script.js";
import { Tape, tapeOf } from "./tape.js";

const HOUR = 3_600_000;
const T0 = 20_000 * 86_400_000;
const bar = (open: number, high: number, low: number, close: number, i: number): Candle => {
  const p = (v: number): bigint => BigInt(Math.round(v * 1e8));
  return { time: T0 + i * HOUR, open: p(open), high: p(high), low: p(low), close: p(close) };
};
const closes = (v: readonly number[]): Candle[] => v.map((c, i) => bar(c, c, c, c, i));

const HEAD = 'name = "T"\nuniverse = ["SOL"]\ntimeframe = "1h"\n';
const file = (body: string, top = ""): string => `${HEAD}${top}\ndef on_bar():\n${body
  .split("\n")
  .map((l) => `    ${l}`)
  .join("\n")}\n`;
const read = (source: string, passed?: Passed): Script => {
  const r = readScript(source, passed);
  if (!r.ok) throw new Error(`${String(r.issue.line)}:${String(r.issue.column)} ${r.issue.message}`);
  return r.script;
};
const issue = (source: string, passed?: Passed): string => {
  const r = readScript(source, passed);
  return r.ok ? "accepted" : `${String(r.issue.line)}: ${r.issue.message}`;
};
/** Any expression's value at the last bar, read back through an order's score. */
const value = (expr: string, tape: readonly Candle[] = closes([100]), top = ""): number | string | null => {
  const act = read(file(`go_long(stop=1, score=${expr})`, top)).judge(tapeOf(tape), tape.length - 1, "SOL", null);
  return act.kind === "go" ? act.ask.score : act.kind === "none" ? act.why : act.kind;
};
/** Whether a test holds at the last bar. */
const holds = (test: string, tape: readonly Candle[] = closes([100])): boolean => {
  const s = read(file(`if ${test}:\n    go_long(stop=1)`));
  return s.judge(tapeOf(tape), tape.length - 1, "SOL", null).kind === "go";
};

describe("the language", () => {
  it("does arithmetic as Python does", () => {
    // Each worked out with Python 3.
    const table: [string, number][] = [
      ["1 + 2 * 3", 7],
      ["(1 + 2) * 3", 9],
      ["7 - 2 - 1", 4],
      ["2 ** 3 ** 2", 512],
      ["-2 ** 2", -4],
      ["2 ** -1", 0.5],
      ["-7 // 2", -4],
      ["7 // 2", 3],
      ["-7 % 3", 2],
      ["7 % -3", -2],
      ["7 / 2", 3.5],
      ["1_000 + .5 + 1e2", 1100.5],
      ["+3", 3],
      ["- - 3", 3],
      ["1 if 2 > 1 else 5", 1],
      ["1 if 2 < 1 else 5", 5],
      ["abs(-4) + min(1, 2) + max(1, 2)", 7],
      ["sqrt(9) + log(1)", 3],
      ["close + 1", 101],
      ["1 - close", -99],
      ["pct(2)", 2],
    ];
    for (const [text, want] of table) expect(value(text), text).toBe(want);
  });

  it("compares and joins tests as Python does", () => {
    for (const yes of ["1 < 2 < 3", "3 > 2 >= 2", "1 == 1", "1 != 2", "not 1 > 2", "1 > 2 or 2 > 1", "True and not False", "1 > 2 and 1 > 2 or True", "close == 100", 'symbol == "SOL"', 'symbol != "BTC"', "90 < close < 110", "not position.open", "position.side == 0"]) expect(holds(yes), yes).toBe(true);
    for (const no of ["1 < 2 < 2", "2 < 1", "1 > 2 and True", "not True", "close > 100", "close < 100", "close != 100", 'symbol == "BTC"', "110 < close < 90", "False or 1 > 2", "position.open"]) expect(holds(no), no).toBe(false);
  });

  it("reads the hand-worked value of every built-in line", () => {
    const c = closes([100, 110, 99, 120]);
    const near = (expr: string, want: number): void => expect(Number(value(expr, c)), expr).toBeCloseTo(want, 6);
    near("close", 120);
    near("close[1]", 99);
    near("close[1][1]", 110);
    near("sma(close, 3)", 109.666667);
    near("change(close, 2)", 9.090909);
    // Up 10 and 21, down 11: 31 of 42.
    near("rsi(close, 3)", 73.809524);
    near("highest(close, 3)", 120);
    near("highest(close, 2)[1]", 110);
    near("lowest(close, 2)", 99);
    near("lowest(close, 4)", 99);
    near("stdev(close, 2)", 10.5);
    near("zscore(close, 2)", 1);
    near("atr(2)", 16);
    near("slope(close, 3)", (5 / 109.666667) * 100);
    near("sma(close, 2) - sma(close, 3)", 109.5 - 109.666667);
    // One bar of EMA(1) is the close; EMA(1) over three bars forgets the rest.
    near("ema(close, 1)", 120);
    // 100 is the first bar of 2 x 3 - 1 it needs.
    const six = closes([1, 2, 3, 4, 5, 9]);
    const w = 2 / 3;
    const e = [3, 4, 5, 9].reduce((p, v) => p + w * (v - p), 1.5);
    expect(value("ema(close, 2)", six)).toBeCloseTo(e, 9);
    expect(value("rsi(close, 2)", closes([5, 5, 5]))).toBe(50);
    expect(value("zscore(close, 3)", closes([0.1, 0.1, 0.1]))).toBe(0);
    const shaped = [bar(1, 4, 1, 2, 0), bar(2, 9, 1, 5, 1)];
    expect([value("hl2", shaped), value("hlc3", shaped), value("open", shaped), value("high", shaped), value("low", shaped), value("atr(1)", shaped)]).toEqual([5, 5, 2, 9, 1, 8]);
    // Day 20,000 was a Friday: 4 counting from Monday, 5 from Sunday.
    expect([value("hour", c), value("weekday", c)]).toEqual([3, 4]);
    expect(new Date(T0).getUTCDay()).toBe(5);
  });

  it("sees a crossing on the bar it happens and not before or after", () => {
    const c = closes([1, 1, 3, 3, 1]);
    const at = (test: string): boolean[] => [1, 2, 3, 4].map((i) => read(file(`if ${test}:\n    go_long(stop=1)`)).judge(tapeOf(c), i, "SOL", null).kind === "go");
    expect(at("crossed_above(close, 2)")).toEqual([false, true, false, false]);
    expect(at("crossed_below(close, 2)")).toEqual([false, false, false, true]);
    // Touching counts as not yet across.
    expect(at("crossed_above(close, 1)")).toEqual([false, true, false, false]);
    expect(at("crossed_below(close, 3)")).toEqual([false, false, false, true]);
  });

  it("runs statements in order: branches, loops, functions and early returns", () => {
    const score = (body: string, top = "", tape = closes([1, 2, 3, 4])): unknown => {
      const act = read(file(body, top)).judge(tapeOf(tape), tape.length - 1, "SOL", null);
      return act.kind === "go" ? act.ask.score : act.kind;
    };
    expect(score("x = 0\nfor i in range(4):\n    x += close[i]\ngo_long(stop=1, score=x)")).toBe(10);
    expect(score("x = 0\nfor i in range(3, 0, -1):\n    x = x * 10 + i\ngo_long(stop=1, score=x)")).toBe(321);
    expect(score("x = 1\nif close > 9:\n    x = 2\nelif close > 3:\n    x = 3\nelse:\n    x = 4\ngo_long(stop=1, score=x)")).toBe(3);
    expect(score("if close > 3:\n    return\ngo_long(stop=1)")).toBe("none");
    expect(score("if close > 4:\n    return\ngo_long(stop=1, score=7)")).toBe(7);
    expect(score("go_long(stop=1, score=1)\ngo_flat()")).toBe("flat");
    expect(score("go_flat()\ngo_long(stop=1, score=2)")).toBe(2);
    expect(score("x = 10\nx -= 1\nx *= 4\nx /= 6\nx //= 4\nx **= 3\nx %= 2\ngo_long(stop=1, score=x)")).toBe(1);
    const helpers = "\ndef twice(a, b=1):\n    return a * b\n".replace("b=1", "b");
    expect(score("go_long(stop=1, score=twice(close, b=3))", helpers)).toBe(12);
    const pick = "\ndef pick(v):\n    if v > 3:\n        return v\n    return -v\n";
    expect(score("go_long(stop=1, score=pick(close) + pick(close[1]))", pick)).toBe(1);
    // A length passed to a function is still known before the file runs.
    expect(score("go_long(stop=1, score=mean(3))", "\ndef mean(n):\n    total = sma(close, n)\n    return total\n")).toBe(3);
    // A name set inside a function is its own.
    expect(score("x = 5\ny = f(1)\ngo_long(stop=1, score=x + y)", "\ndef f(a):\n    x = a + 1\n    x += 1\n    return x\n")).toBe(8);
    expect(score("enter(6)", "\ndef enter(s):\n    go_long(stop=1, score=s)\n")).toBe(6);
    expect(score("x = 3 if close > 3 else 4\ngo_long(stop=1, score=x)")).toBe(3);
    expect(score("ok = close > 3\nif ok and not position.open:\n    go_long(stop=1, score=1)")).toBe(1);
  });

  it("tells a file about the open trade, and skips a branch a switch turns off", () => {
    const act = (body: string, position: Parameters<Script["judge"]>[3]) => read(file(`${body}\nif close < 0:\n    go_long(stop=1)`)).judge(tapeOf(closes([1])), 0, "SOL", position).kind;
    const open = { side: "short", bars: 5, profit: 2.5 } as const;
    expect(act("if position.open and position.side == -1 and position.bars == 5 and position.profit == 2.5:\n    go_flat()", open)).toBe("flat");
    expect(act("if position.side == 1:\n    go_flat()", { ...open, side: "long" })).toBe("flat");
    expect(act("if position.open:\n    go_flat()", null)).toBe("none");
    const s = file("if fast:\n    line = sma(close, 2)\nelse:\n    line = sma(close, 4)\ngo_long(stop=1, score=line)", "fast = param(True)");
    const c = closes([1, 2, 3, 4]);
    const at = (fast: boolean) => read(s, { params: { fast } }).judge(tapeOf(c), 3, "SOL", null);
    expect([at(true), at(false)]).toMatchObject([{ ask: { score: 3.5 } }, { ask: { score: 2.5 } }]);
  });

  // Reference model: the same random sum worked out directly from the tree it was written from.
  it("works out any arithmetic to the same number as a direct evaluation", () => {
    type Sum = { text: string; value: number };
    const { sum } = fc.letrec<{ sum: Sum }>((tie) => ({
      sum: fc.oneof(
        { maxDepth: 5 },
        fc.double({ min: 0, max: 1e9, noNaN: true }).map((v) => ({ text: String(v), value: v })),
        fc.constant({ text: "close", value: 100 }),
        fc.constant({ text: "x", value: 7 }),
        fc.tuple(tie("sum"), fc.constantFrom("+", "-", "*", "/", "<"), tie("sum")).map(([a, op, b]) => ({
          text: op === "<" ? `(${a.text} if ${a.text} < ${b.text} else ${b.text})` : `(${a.text} ${op} ${b.text})`,
          value: op === "+" ? a.value + b.value : op === "-" ? a.value - b.value : op === "*" ? a.value * b.value : op === "/" ? a.value / b.value : a.value < b.value ? a.value : b.value,
        })),
      ),
    }));
    let worked = 0;
    fc.assert(
      fc.property(sum, (s) => {
        const r = readScript(file(`x = 6\nx += 1\ngo_long(stop=1, score=${s.text})`));
        // Too long to nest, or dividing two plain numbers by zero, is refused with a reason.
        if (!r.ok) {
          expect(r.issue.message).toMatch(/too long|too many others|divides by zero|nested/);
          return;
        }
        const act = r.script.judge(tapeOf(closes([100])), 0, "SOL", null);
        if (act.kind !== "go") return;
        worked += 1;
        expect(Object.is(act.ask.score, s.value) || act.ask.score === s.value).toBe(true);
      }),
      { numRuns: runs(1_500) },
    );
    expect(worked).toBeGreaterThan(runs(700) - 1);
  });
});

describe("what a file may not do", () => {
  it("says what is wrong, and on which line", () => {
    const table: [string, RegExp][] = [
      ["import os", /^1: .*imports nothing/],
      ["from os import path", /^1: .*imports nothing/],
      [`${HEAD}class A:\n    pass`, /^4: classes/],
      [file("while True:\n    pass"), /^6: `while`/],
      [file("x = lambda: 1"), /^6: .*`def`/],
      [file("open('x')"), /^6: there is no `open`/],
      [file("eval('1')"), /^6: there is no `eval` here/],
      [file("__import__('os')"), /^6: there is no `__import__`/],
      [file("close.real = 1"), /^6: /],
      [file("position.close()"), /^6: .*cannot|^6: .*not something/],
      [file("x = position.size"), /^6: a position has/],
      [file("x = foo.bar"), /^6: `foo.bar` is not used/],
      [file("x = {}"), /^6: `\{` is not used/],
      [file("go_long()"), /^6: go_long needs a stop/],
      [file("go_long(1)"), /^6: name what you give/],
      [file("go_long(stop=0.05)"), /^6: .*from 0\.1% to 20%/],
      [file("go_long(stop=20.1)"), /^6: .*from 0\.1% to 20%/],
      [file("go_short(stop=1, target=100)"), /^6: .*to 99%/],
      [file("go_long(stop=1, hold=1.5)"), /^6: .*whole number from 1 to 1000/],
      [file("go_long(stop=1, lots=5)"), /^6: .*not `lots`/],
      [file("go_flat(1)\ngo_long(stop=1)"), /^6: go_flat takes nothing/],
      [file("pass"), /never opens a trade/],
      [HEAD, /needs an on_bar/],
      [file("go_long(stop=1)").replace("on_bar()", "on_bar(x)"), /takes no arguments/],
      [file("go_long(stop=1)").replace('name = "T"\n', ""), /set `name`/],
      [file("go_long(stop=1)").replace('"1h"', '"2h"'), /^3: timeframe is one of 5m, 15m, 1h, 4h/],
      [file("go_long(stop=1)").replace('["SOL"]', "[]"), /^2: the universe is 1 to 6/],
      [file("go_long(stop=1)").replace('["SOL"]', '["sol"]'), /^2: the universe/],
      [file("go_long(stop=1)").replace('["SOL"]', '["A1","A2","A3","A4","A5","A6","A7"]'), /^2: the universe/],
      [file("go_long(stop=1)", "risk_per_trade = 3"), /^4: `risk_per_trade` is a number from 0\.05 to 2/],
      [file("go_long(stop=1)", "max_leverage = 1.234"), /^4: .*at most 2 decimals/],
      [file("go_long(stop=1)", "cooldown = 1.5"), /^4: .*whole number from 0 to 500/],
      [file("if close:\n    go_long(stop=1)"), /^6: .*compare it with something/],
      [file("x = close > 1 and 2"), /^6: expected a yes or no/],
      [file("x = sma(close, close)"), /^6: a length must be a number/],
      [file("n = 1\nn += 1\nx = sma(close, n)"), /^8: a length must be a number/],
      [file("x = sma(close, 0)"), /^6: .*from 1 to 300/],
      [file("x = sma(close, 301)"), /^6: .*from 1 to 300/],
      [file("x = sma(close, 2.5)"), /^6: .*whole number/],
      [file("x = rsi(close, 1)"), /^6: .*from 2 to 300/],
      [file("x = sma(close)"), /^6: sma takes a line and a length/],
      [file("x = sma(close, 5, 1)"), /^6: sma takes/],
      [file("x = sma(close, n=5)"), /^6: sma takes/],
      [file("x = close[-1]"), /^6: .*bars back/],
      [file("x = close[601]"), /^6: this looks back 601 bars; the most is 600/],
      [file("x = ema(close, 201)"), /^6: this looks back 602 bars/],
      [file("x = y"), /^6: `y` is not set anywhere/],
      [file("x = sma"), /^6: `sma` is a function/],
      [file("x = position"), /^6: use position\.open/],
      [file("if close > 1:\n    x = 1\ngo_long(stop=1, score=x)"), /^8: `x` may have no value here/],
      [file("x += 1"), /^6: `x` may have no value/],
      [file("close = 1"), /^6: `close` is built in/],
      [file("x = 1\nx = True"), /^7: `x` was a number above/],
      [file("x = close\nx = 1"), /^7: `x` was a line of values above/],
      [file("x = 1\nx = close"), /^7: `x` was a number above/],
      [file("x = close\nif close > 1:\n    x = open\ngo_long(stop=1, score=x)"), /^8: `x` is a line of values, so it cannot change/],
      [file("if close > 1:\n    x = open\nelse:\n    x = high\ngo_long(stop=1, score=x)"), /^6: `x` would be a different line/],
      [file("1 + 1"), /^6: this line works something out and then drops it/],
      [file("x = 1 / 0"), /^6: .*divides by zero/],
      [file("return 5"), /^6: on_bar gives nothing back/],
      [file("for i in range(5):\n    i = 1"), /^6: `i` is used for this loop/],
      [file("for i in close:\n    pass"), /^6: a `for` goes over/],
      [file("for i in range(1, 5, 0):\n    pass"), /^6: range cannot step by 0/],
      [file("for i in range(close):\n    pass"), /^6: range takes whole numbers/],
      [file("x = param(1, 0, 2)"), /^6: param\(\.\.\.\) is used at the top/],
      [file("x = [1]"), /^6: `x` cannot hold a list/],
      [file("x = None"), /^6: `x` cannot hold nothing/],
      [file('x = symbol == 5'), /^6: compare symbol with/],
      [file('x = symbol < "SOL"'), /^6: compare symbol with/],
      [file("f()", "\ndef f():\n    f()\n"), /`f` calls itself/],
      [file("x = f(1)", "\ndef f(a):\n    if a > close:\n        return 1\n"), /may end without giving a value/],
      [file("x = f(1)", "\ndef f(a):\n    if a > close:\n        return 1\n    return True\n"), /a number in one place and a yes or no in another/],
      [file("x = f()", "\ndef f(a):\n    return a\n"), /f needs a value for `a`/],
      [file("x = f(1, 2)", "\ndef f(a):\n    return a\n"), /f takes 1 values/],
      [file("x = f(1, a=2)", "\ndef f(a):\n    return a\n"), /f has no other `a`/],
      [file("x = f(1)", "\ndef f(a, a):\n    return a\n"), /`a` is there twice/],
      [file("go_long(stop=1)", "x = 1\nx = 2"), /^5: `x` is set twice/],
      [file("go_long(stop=1)", "x = 1\nx += 2"), /^5: /],
      [file("go_long(stop=1)", "go_flat()"), /^4: only settings/],
      [file("go_long(stop=1)", "x = position.side"), /^4: .*inside on_bar/],
      [`${HEAD}\ndef on_bar():\n\tgo_long(stop=1)`, /^6: indent with spaces/],
      [`${HEAD}\ndef on_bar():\ngo_long(stop=1)`, /^6: expected an indented block/],
      [`${HEAD}\ndef on_bar():\n    if close > 1:\n        pass\n      pass`, /^8: this line's indentation/],
      [`${HEAD}  x = 1`, /^4: this line is indented for no reason/],
      [`${HEAD}x = "abc`, /^4: this text has no closing quote/],
      [`${HEAD}x = (1 + `, /expected a value, but the line ends/],
      [`${HEAD}x = 1 2`, /^4: expected the line to end here, but there is `2`/],
      [`${HEAD}x = 1e999`, /^4: this number is too large/],
      [`${HEAD}else:\n    pass`, /^4: this `else` has no `if`/],
      [`${HEAD}if = 1`, /^4: /],
      [file("def f():\n    pass"), /^6: write functions at the top level/],
      ["#".repeat(MAX_SOURCE + 1), /too long: at most 20000 characters/],
      ["\n".repeat(500), /too long: at most 500 lines/],
    ];
    for (const [source, want] of table) expect(issue(source), source.slice(-90)).toMatch(want);
  });

  // MN-SF-2: whatever the text, there is an answer, and it comes quickly.
  it("MN-SF-2: answers any text at all, and every damaged version of a real file", () => {
    const sources = EXAMPLES.map((e) => e.source);
    const word = fc.constantFrom("if", "else", "elif", "for", "i", "in", "range", "(", ")", "[", "]", ":", "\n", "    ", "def", "on_bar", "return", "close", "sma", "=", "+=", "-", "**", "not", "and", "<", "1", "0.5", '"SOL"', ",", ".", "param", "go_long", "stop", "position", "True", "None", "x", "#", "\\\n", '"""', "e", "\t");
    fc.assert(fc.property(fc.oneof(fc.string({ maxLength: 200, unit: "binary" }), fc.array(word, { maxLength: 80, size: "max" }).map((w) => w.join(" "))), (text) => {
      expect(readScript(text)).toHaveProperty("ok");
    }), { numRuns: runs(3_000) });
    fc.assert(
      fc.property(fc.constantFrom(...sources), fc.array(fc.tuple(fc.nat({ max: 2_000 }), fc.nat({ max: 12 }), word), { minLength: 1, maxLength: 3 }), (source, cuts) => {
        const text = cuts.reduce((t, [at, drop, put]) => t.slice(0, at) + put + t.slice(at + drop), source);
        const r = readScript(text);
        if (!r.ok) {
          expect(r.issue.line).toBeGreaterThan(0);
          return;
        }
        expect(() => r.script.judge(tapeOf(closes([1])), 0, "SOL", null)).not.toThrow();
      }),
      { numRuns: runs(3_000) },
    );
  });
  it("MN-SF-2: refuses files made to run away", () => {
    const started = performance.now();
    const calls = Array.from({ length: 40 }, (_, i) => `def f${String(i)}(a):\n    return ${i === 0 ? "a" : `f${String(i - 1)}(a) + f${String(i - 1)}(a)`}\n`).join("\n");
    const doubled = Array.from({ length: 60 }, (_, i) => `x${String(i)} = ${i === 0 ? "close" : `x${String(i - 1)} * x${String(i - 1)}`}`).join("\n");
    const table: [string, RegExp][] = [
      [file("for i in range(1000000000):\n    pass\ngo_long(stop=1)"), /does too much/],
      [file("for i in range(200):\n    for j in range(200):\n        pass\ngo_long(stop=1)"), /does too much/],
      [file("go_long(stop=f39(close))", `\n${calls}`), /does too much|too long|too many others/],
      [file("go_long(stop=1, score=x59)", doubled), /too many others/],
      [file(`x = ${"1 + ".repeat(4_000)}1\ngo_long(stop=1)`), /too long or too deeply nested/],
      [file(`x = ${"(".repeat(500)}1${")".repeat(500)}\ngo_long(stop=1)`), /nested too deeply/],
      [file(`x = ${"-".repeat(500)}1\ngo_long(stop=1)`), /nested too deeply/],
      [file(`x = ${"not ".repeat(500)}True\ngo_long(stop=1)`), /nested too deeply/],
      [file(`x = close${"[1]".repeat(500)}\ngo_long(stop=1)`), /too long or too deeply|too many others/],
      [file(`x = ${"2 ** ".repeat(500)}1\ngo_long(stop=1)`), /nested too deeply/],
      [file(`${Array.from({ length: 200 }, (_, i) => `${i === 0 ? "" : "el"}if close > ${String(i)}:\n    pass`).join("\n")}\ngo_long(stop=1)`), /nested too deeply/],
      [file(`x = ${Array.from({ length: 30 }, (_, i) => `sma(close, ${String(300 - i)})`).join(" + ")}\ngo_long(stop=1)`), /too many (long indicators|others)/],
      [file("go_long(stop=1)", Array.from({ length: 21 }, (_, i) => `v${String(i)} = param(1, 0, 2)`).join("\n")), /at most 20 variables/],
    ];
    for (const [source, want] of table) expect(issue(source), source.slice(60, 160)).toMatch(want);
    // Each is refused by a count, not a clock; this only catches one that is not. Slow machines get room.
    expect(performance.now() - started).toBeLessThan(30_000);
  });

  it("MN-SF-5: gives no trade on a bar it cannot work out, or with a stop out of bounds", () => {
    const why = (body: string, tape = closes([5, 5])): unknown => {
      const act = read(file(body)).judge(tapeOf(tape), tape.length - 1, "SOL", null);
      return act.kind === "none" ? act.why : act.kind;
    };
    expect(why("go_long(stop=1, score=1 / (close - 5))")).toBe("Line 6 could not be worked out on this bar, so it was skipped.");
    expect(why("x = (close - 5) / (high - low)\nif not x > 1:\n    go_long(stop=1)")).toMatch(/^Line 7 could not/);
    expect(why("x = 0\nx += 1\nx = sqrt(x - close)\ngo_long(stop=1)")).toMatch(/^Line 8 could not/);
    // Not looked at, so not a problem.
    expect(why("if close > 5 and 1 / (close - 5) > 0:\n    go_flat()\ngo_long(stop=1)")).toBe("go");
    expect(why("go_long(stop=close * 5)")).toBe("Line 6 asked for a stop of 25.00%: it must be from 0.1% to 20%.");
    expect(why("go_long(stop=close - 5)")).toMatch(/stop of 0\.00%/);
    expect(why("go_short(stop=1, target=close * 20)")).toMatch(/target of 100\.00%: .* to 99%/);
    expect(why("go_long(stop=1, hold=close / 2)")).toMatch(/hold for 2\.5 bars/);
    fc.assert(
      fc.property(fc.double({ min: -50, max: 50 }), fc.double({ min: -50, max: 200 }), fc.constantFrom("long", "short"), (s, t, side) => {
        const act = read(file(`go_${side}(stop=x * close, target=y * close)`, `x = param(0, ${String(Math.min(-51, 0))}, 51, step=0.1)\ny = param(0, -51, 201, step=0.1)`), { params: Number.isNaN(s) || Number.isNaN(t) ? {} : { x: s, y: t } }).judge(tapeOf(closes([1])), 0, "SOL", null);
        if (act.kind === "go") expect(act.ask.stopBps >= 10 && act.ask.stopBps <= 2_000 && (act.ask.takeBps ?? 0) >= 10 && (act.ask.takeBps ?? 0) <= (side === "short" ? 9_900 : 10_000)).toBe(true);
        else expect(act.kind).toBe("none");
      }),
      { numRuns: runs(1_000) },
    );
  });

  it("asks for exactly the order that was written, rounded once to a basis point", () => {
    const ask = (body: string) => read(file(body)).judge(tapeOf(closes([100])), 0, "SOL", null);
    expect(ask("go_short(stop=1.234, target=3.456, hold=24, score=2)")).toEqual({ kind: "go", ask: { side: "short", stopBps: 123, takeBps: 346, holdBars: 24, trailBps: null, sizePct: 100, score: 2, because: [] } });
    expect(ask("go_long(stop=20)")).toEqual({ kind: "go", ask: { side: "long", stopBps: 2_000, takeBps: null, holdBars: null, trailBps: null, sizePct: 100, score: 0, because: [] } });
    expect(ask("go_long(stop=0.1, target=None)")).toMatchObject({ ask: { stopBps: 10, takeBps: null } });
    expect(ask("go_short(stop=1, target=99, hold=1000)")).toMatchObject({ ask: { takeBps: 9_900, holdBars: 1_000 } });
  });
});

const walk = fc.array(fc.tuple(fc.integer({ min: -300, max: 300 }), fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 200 })), { minLength: 1, maxLength: 60, size: "max" });
const tape = (moves: readonly (readonly [number, number, number])[], length: number): Candle[] => {
  let p = 100;
  return Array.from({ length }, (_, i) => {
    const [m, up, down] = moves[i % moves.length] ?? [0, 0, 0];
    const open = p;
    p = Math.max(1, p * (1 + m / 10_000));
    return bar(open, Math.max(open, p) * (1 + up / 10_000), Math.min(open, p) * (1 - down / 10_000), p, i);
  });
};

describe("a decision", () => {
  // MN-SF-3: the same whatever comes later and however much came before.
  // Everything the language can read from prices, in one number.
  const EVERYTHING = file("go_long(stop=1, score=sma(close, 7) + ema(hl2, 9) + rsi(close, 8) + stdev(close, 11) + zscore(hlc3, 12) + highest(high, 6)[3] + lowest(low, 5) + change(close, 4) + slope(sma(close, 3), 10) + atr(13) + hour)");
  it("MN-SF-3: depends only on its bar and the stated number before it", () => {
    let acted = 0;
    fc.assert(
      fc.property(fc.constantFrom(EVERYTHING, ...EXAMPLES.map((x) => x.source)), walk, fc.nat({ max: 80 }), fc.nat({ max: 80 }), (source, moves, before, after) => {
        const s = read(source);
        const all = tape(moves, before + s.need + 1 + after);
        const i = before + s.need;
        const judged = s.judge(tapeOf(all), i, "SOL", null);
        const cut = all.slice(before, i + 1);
        expect(cut).toHaveLength(s.need + 1);
        expect(s.judge(tapeOf(cut), s.need, "SOL", null)).toEqual(judged);
        if (judged.kind === "go") acted += 1;
      }),
      { numRuns: runs(400) },
    );
    expect(acted).toBeGreaterThan(runs(20) - 1);
  });
  it("waits until it has every bar it reads", () => {
    const s = read(file("go_long(stop=1, score=sma(close, 3)[2])"));
    expect(s.need).toBe(4);
    const c = closes([1, 2, 3, 4, 5]);
    expect([s.judge(tapeOf(c), 3, "SOL", null), s.judge(tapeOf(c), 4, "SOL", null)]).toMatchObject([{ kind: "none", why: "Waiting for 5 closed bars." }, { ask: { score: 2 } }]);
    expect(read(file("x = ema(close, 10)\nif crossed_above(x, atr(40)):\n    go_long(stop=1)")).need).toBe(41);
  });
  it("keeps no more than its share of lines for a market", () => {
    const t = new Tape(closes([1, 2]));
    const first = t.line("a", () => (i) => i);
    expect(t.line("a", () => () => 9)).toBe(first);
    for (let k = 0; k < 120; k += 1) t.line(`k${String(k)}`, () => () => k);
    expect(t.line("a", () => (i) => i * 2)).toEqual(Float64Array.from([0, 2]));
    expect(t.line("k119", () => () => 0)).toEqual(Float64Array.from([119, 119]));
  });
});

describe("variables and settings", () => {
  const S = file("go_long(stop=1, score=n)", 'n = param(14, min=2, max=50, step=2, label="RSI length")\nx = param(1.5, 0.5, 3)\non = param(True)');
  it("are listed with their bounds, and take what is passed", () => {
    expect(read(S).params).toEqual([
      { name: "n", label: "RSI length", value: 14, initial: 14, range: { min: 2, max: 50, step: 2 } },
      { name: "x", label: "x", value: 1.5, initial: 1.5, range: { min: 0.5, max: 3, step: 0.1 } },
      { name: "on", label: "on", value: true, initial: true, range: null },
    ]);
    const s = read(S, { params: { n: 20, on: false }, universe: ["ETH", "BTC", "ETH"] });
    expect(s.params.map((p) => p.value)).toEqual([20, 1.5, false]);
    expect(s.params.map((p) => p.initial)).toEqual([14, 1.5, true]);
    expect(s.universe).toEqual(["ETH", "BTC"]);
    expect(s.judge(tapeOf(closes([1])), 0, "ETH", null)).toMatchObject({ ask: { score: 20 } });
  });
  it("MN-SF-4: never hold a value outside their bounds, of the wrong kind, or under an unknown name", () => {
    expect(issue(S, { params: { n: 51 } })).toMatch(/^4: `n` is 51: it must be from 2 to 50/);
    expect(issue(S, { params: { n: 1 } })).toMatch(/must be from 2/);
    expect(issue(S, { params: { n: 14.5 } })).toMatch(/whole number/);
    expect(issue(S, { params: { n: true } })).toMatch(/`n` must be a number/);
    expect(issue(S, { params: { n: "20" } })).toMatch(/`n` must be a number/);
    expect(issue(S, { params: { on: 1 } })).toMatch(/`on` is True or False/);
    expect(issue(S, { params: { m: 1 } })).toMatch(/no variable called `m`/);
    fc.assert(
      fc.property(fc.double(), (x) => {
        const r = readScript(S, { params: { x } });
        expect(r.ok).toBe(x >= 0.5 && x <= 3);
        if (r.ok) expect(r.script.params[1]?.value).toBe(x);
      }),
      { numRuns: runs(1_000) },
    );
  });
  it("refuse bounds that make no sense", () => {
    const top = (p: string): string => issue(file("go_long(stop=1)", `n = ${p}`));
    expect(top("param(1)")).toMatch(/needs a default and its bounds/);
    expect(top("param(1, 2, 3)")).toMatch(/outside its own bounds/);
    expect(top("param(4, 2, 3)")).toMatch(/outside its own bounds/);
    expect(top("param(2, 2, 2)")).toMatch(/min must be below max/);
    expect(top("param(2, 1, 3, step=0)")).toMatch(/step must be above 0/);
    expect(top("param(2, 1, 3, step=3)")).toMatch(/no wider than/);
    expect(top("param(2, 1, 3, 1, 1)")).toMatch(/param takes a default/);
    expect(top("param(2, 1, max=3, min=0)")).toMatch(/`min` is given twice/);
    expect(top("param(2, 1, 3, kind=1)")).toMatch(/not `kind`/);
    expect(top("param(2, 1, 3, label=1)")).toMatch(/a label is text/);
    expect(top("param(2, 1, close)")).toMatch(/max must be a number/);
    expect(top("param(True, min=1)")).toMatch(/no min, max or step/);
  });
  it("have defaults, and are read from the top of the file", () => {
    expect(read(`"""What it\n does."""\n${file("go_short(stop=1)\ngo_long(stop=1)")}`)).toMatchObject({ name: "T", about: "What it does.", universe: ["SOL"], timeframe: "1h", riskPct: 0.5, leverage: 3, cooldown: 1, sides: ["long", "short"] });
    expect(read(file("go_short(stop=1)", "risk_per_trade = 0.25\nmax_leverage = 5\ncooldown = 0"))).toMatchObject({ about: "", riskPct: 0.25, leverage: 5, cooldown: 0, sides: ["short"] });
  });
});

describe("what comes with it", () => {
  it("has examples that are all read, with variables to change", () => {
    for (const e of EXAMPLES) {
      const s = read(e.source);
      expect(s.about.length, e.id).toBeGreaterThan(20);
      expect(s.params.filter((p) => p.range !== null).length, e.id).toBeGreaterThanOrEqual(2);
      expect(s.need, e.id).toBeLessThan(400);
    }
    expect(new Set(EXAMPLES.map((e) => e.id)).size).toBe(EXAMPLES.length);
  });
  it("has a guide that names everything built in, and nothing that is not", () => {
    for (const name of [...CALLS.keys(), ...NAMES.keys()]) expect(LANGUAGE, name).toMatch(new RegExp(`\\b${name}\\b`));
    const called = [...LANGUAGE.matchAll(/\b([a-z_]+)\(/g)].map((m) => m[1] ?? "");
    for (const name of called) expect([...CALLS.keys(), "param", "range", "on_bar"], name).toContain(name);
  });
});

describe("signals, plots and the newer lines", () => {
  const swings = fc.array(fc.integer({ min: 5_000, max: 20_000 }), { minLength: 40, maxLength: 90 }).map((v) => v.map((c, i) => bar((v[i - 1] ?? c) / 100, Math.max(c, v[i - 1] ?? c) / 100 + 0.5, Math.min(c, v[i - 1] ?? c) / 100 - 0.5, c / 100, i)));

  it("reads the hand-worked value of each new line", () => {
    const up = [bar(10, 12, 9, 11, 0), bar(11, 14, 10, 13, 1), bar(13, 15, 12, 12, 2)];
    // Lowest low 10, highest high 15 over two bars: (12 - 10) / 5.
    expect(value("stoch(2)", up)).toBe(40);
    // Highs rose 2 then 1, lows rose: every push was up.
    expect(value("adx(2)", [bar(9, 10, 8, 9, 0), bar(10, 12, 9, 11, 1), bar(11, 14, 10, 13, 2), bar(13, 15, 12, 12, 3)])).toBe(100);
    expect(value("stoch(3)", closes([5, 5, 5]))).toBe(50);
    expect(value("adx(2)", closes([5, 5, 5, 5]))).toBe(0);
    // An outside bar: down 3 beats up 1, so only the fall counts, against a rise of 1 the bar before.
    expect(value("adx(2)", [bar(9, 10, 8, 9, 0), bar(9, 10, 8, 9, 1), bar(9, 11, 8.5, 10, 2), bar(10, 12, 5.5, 6, 3)])).toBe((100 + 50) / 2);
    // A tie is not below.
    expect(value("rank(close, 4)", closes([5, 5, 2, 8, 5]))).toBe(25);
    // Two of the four before it are lower.
    expect(value("rank(close, 4)", closes([1, 9, 2, 8, 5]))).toBe(50);
    // Mean 3, deviation the square root of 2.
    expect(value("upper_band(close, 5, 2)", closes([1, 2, 3, 4, 5]))).toBeCloseTo(3 + 2 * Math.SQRT2, 10);
    expect(value("lower_band(close, 5, 1)", closes([1, 2, 3, 4, 5]))).toBeCloseTo(3 - Math.SQRT2, 10);
    const long = closes(Array.from({ length: 80 }, (_, i) => 100 + i * (i % 3)));
    expect(value("macd(close, 5, 12) - (ema(close, 5) - ema(close, 12))", long)).toBe(0);
  });
  // Invariant: with the names and plots taken out, a file asks for exactly the same on every bar (MN-SF-9).
  it("MN-SF-9: a name or a plot changes no trade", () => {
    const body = (named: boolean): string => {
      const s = (name: string, test: string): string => (named ? `signal("${name}", ${test})` : `(${test})`);
      return `up = ${s("up", "close > sma(close, 8)")}\nif position.open:\n    if not up:\n        go_flat()\n    return\nif up and ${s("strong", "stoch(6) > 60")} or ${s("odd", "rank(close, 5) < 10")}:\n    go_long(stop=1, score=close)`;
    };
    const [with_, without] = [read(file(body(true), "plot(sma(close, 20), label=\"Slow\")\nplot(close)\n")), read(file(body(false)))];
    expect(with_.need).toBe(without.need);
    fc.assert(
      fc.property(swings, fc.boolean(), (bars, held) => {
        const tape = tapeOf(bars);
        for (let i = 0; i < bars.length; i += 1) {
          const [a, b] = [with_, without].map((s) => s.judge(tape, i, "SOL", held ? { side: "long", bars: 1, profit: 0 } : null));
          expect(a?.kind === "go" ? { ...a, ask: { ...a.ask, because: [] } } : a).toEqual(b);
        }
      }),
      { numRuns: runs(60) },
    );
  });
  // Invariant: what is looked at is what would be decided: the same bars, sides and reasons.
  it("shows a file as it would act when flat", () => {
    const s = read(file('if signal("jump", close > close[1]) and signal("high", close > sma(close, 5)):\n    go_long(stop=1)\nelif close < close[1]:\n    go_short(stop=1)', 'mid = sma(close, 5)\nplot(mid)\nplot(ema(close, 9), label="Slow one")\n'));
    fc.assert(
      fc.property(swings, fc.nat({ max: 30 }), (bars, from) => {
        const tape = tapeOf(bars);
        const seen = s.look(tape, from, bars.length - 1, "SOL");
        const want = bars.flatMap((_, i) => {
          const act = i < from ? null : s.judge(tape, i, "SOL", null);
          return act?.kind === "go" ? [{ i, side: act.ask.side, because: act.ask.because }] : [];
        });
        expect(seen.asks).toEqual(want);
        expect(seen.plots.map((p) => [p.label, p.values.length])).toEqual([["mid", bars.length - from], ["Slow one", bars.length - from]]);
        // A line shows nothing before it has the bars it needs: 26 earlier ones for ema(9).
        expect(seen.plots[1]?.values.findIndex((v) => v !== null)).toBe(Math.max(0, 26 - from));
        expect(seen.signals.map((x) => x.name)).toEqual(["jump", "high"]);
      }),
      { numRuns: runs(60) },
    );
  });
  it("gives every reason that was true, none left over from another bar, and skips a bar it cannot work out", () => {
    const s = read(file('a = signal("up", close > close[1])\nb = signal("big", close > 100)\nif a or b:\n    go_long(stop=1, score=1 / (close - 7))'));
    const tape = tapeOf(closes([1, 200, 150, 160, 50, 60, 7]));
    const because = [1, 2, 3, 4, 5].map((i) => {
      const act = s.judge(tape, i, "SOL", null);
      return act.kind === "go" ? act.ask.because : [];
    });
    expect(because).toEqual([["up", "big"], ["big"], ["up", "big"], [], ["up"]]);
    // On the last bar 1 / 0 has no value, though "up" fails there anyway; on 7 after 1 it would not.
    const odd = s.look(tapeOf(closes([1, 7, 9])), 0, 2, "SOL");
    expect(odd.asks.map((x) => x.i)).toEqual([2]);
    expect(odd.signals[0]?.on).toEqual([2]);
  });
  it("says what is wrong with them", () => {
    const top = (t: string): string => issue(file("go_long(stop=1)", t));
    const inside = (t: string): string => issue(file(`${t}\ngo_long(stop=1)`));
    expect([inside('signal("", close > 1)'), inside('signal(close > 1, "x")'), inside('signal("x", close)')].map((m) => m.slice(0, 40))).toEqual(["6: a signal starts with its name, 1 to 4", "6: a signal starts with its name, 1 to 4", "6: expected a yes or no here, but this i"]);
    expect(inside("plot(close)")).toContain("plot goes at the top of the file");
    expect(top("plot()")).toContain("plot takes one line and a label");
    expect(top("plot(close, colour=\"red\")")).toContain("plot takes one line and a label");
    expect(top(Array.from({ length: 9 }, () => "plot(close)").join("\n"))).toContain("at most 8 plots");
    expect(inside(Array.from({ length: 13 }, (_, i) => `signal("s${String(i)}", close > 1)`).join("\n"))).toContain("at most 12 signals");
    expect(inside("x = macd(close, 26, 12)")).toContain("the shorter length first");
    expect(inside("x = upper_band(close, 20, 0)")).toContain("above 0, at most 10");
    expect(issue(file("go_long(stop=1, size=1.01)"))).toContain("it must be from 0.1 to 1");
    expect(issue(file("go_long(stop=1, size=0.05)"))).toContain("it must be from 0.1 to 1");
    expect(issue(file("go_long(stop=1, trail=0.05)"))).toContain("a trail of 0.05%");
    // Worked out on the bar, the same bounds hold and there is no trade.
    expect(read(file("go_long(stop=1, size=close)")).judge(tapeOf(closes([100])), 0, "SOL", null)).toMatchObject({ kind: "none" });
  });
  it("lets a file saved before them keep its own use of their names", () => {
    const s = read(file("signal = rank(close)\nif signal > 1:\n    go_long(stop=1, score=signal)", "macd = ema(close, 3)\ndef rank(x):\n    return x * 2\n"));
    expect(s.judge(tapeOf(closes(Array.from({ length: 12 }, () => 100))), 11, "SOL", null)).toMatchObject({ kind: "go", ask: { score: 200 } });
  });
});
