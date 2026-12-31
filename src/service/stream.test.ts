import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { runs as times } from "../../test/runs.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import type { SqlDb } from "../dao/db.js";
import { StrategyLogRepository } from "../repository/strategy-log.js";
import { PAGE, StreamQuery, StreamService, WatchStrategiesInput, type StreamEvent } from "./stream.js";

// SPEC.md "Wider strategy language", streaming.

const [U, V] = ["usr_aaaaaaaaaa", "usr_bbbbbbbbbb"];
const RUNS = { a: "dep_aaaaaaaaaa", b: "hunt_aaaaaaaaaa", theirs: "dep_bbbbbbbbbb" } as const;
type RunKey = keyof typeof RUNS;

let db: TestDb;
const seed = async (on: TestDb): Promise<void> => {
  for (const u of [U, V]) await on.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  await on.prepare("PRAGMA foreign_keys = OFF").run();
  const dep = (id: string, user: string) =>
    on
      .prepare("INSERT INTO deployments (id, user_id, playbook_id, playbook_version, mode, program_json, policy_json, status, state_json, created_at) SELECT ?, ?, p.id, p.version, 'paper', '{}', '{}', 'active', ?, 0 FROM playbooks p WHERE p.user_id = ?")
      .bind(id, user, JSON.stringify({ seen: { at: 5, price: "10000000000", equity: "5000000000" } }), user);
  for (const [u, p] of [[U, "play_aaaaaaaaaa"], [V, "play_bbbbbbbbbb"]] as const) {
    await on.prepare("INSERT INTO playbooks (id, version, user_id, name, symbol, spec_json, created_by, created_at) VALUES (?, 1, ?, 'x', 'SOL', '{}', 't', 0)").bind(p, u).run();
    await on.prepare("UPDATE playbooks SET stage = 'validating' WHERE id = ?").bind(p).run();
    await on.prepare("UPDATE playbooks SET stage = 'paper', stage_program = 'squire' WHERE id = ?").bind(p).run();
  }
  await dep(RUNS.a, U).run();
  await dep(RUNS.theirs, V).run();
  await on.prepare("INSERT INTO hunts (id, user_id, name, spec_json, mode, status, state_json, next_at, created_at) VALUES (?, ?, 'h', '{}', 'paper', 'active', '{}', 0, 0)").bind(RUNS.b, U).run();
};
beforeEach(async () => {
  db = sqliteDb();
  await seed(db);
});
afterEach(() => db.close());

const add = async (on: SqlDb, run: string, name = "x"): Promise<number> => {
  await on.prepare("INSERT INTO strategy_log (run_id, at, kind, name, text, signals, vals, written_by) VALUES (?, 1, 'note', ?, 't', '[]', '{}', 'cognis')").bind(run, name).run();
  return z.object({ id: z.number() }).parse(await on.prepare("SELECT MAX(id) AS id FROM strategy_log").first()).id;
};
/** What pruning does: the oldest steps of one run go. */
const cut = (on: SqlDb, run: string, n: number) => on.prepare("DELETE FROM strategy_log WHERE id IN (SELECT id FROM strategy_log WHERE run_id = ? ORDER BY id LIMIT ?)").bind(run, n).run();
const streamOn = (on: SqlDb): StreamService => new StreamService(new StrategyLogRepository(on));
const collect = async (s: StreamService, q: object, sleep: () => Promise<unknown> = () => Promise.resolve(), user = U): Promise<StreamEvent[]> => {
  const out: StreamEvent[] = [];
  for await (const e of s.events(user, StreamQuery.parse(q), sleep)) out.push(e);
  return out;
};
const Step = z.object({ id: z.number(), run: z.string() });
const GapData = z.object({ run: z.string(), after: z.number(), up_to: z.number() });
const stepsIn = (all: readonly StreamEvent[]) => all.filter((e) => e.event === "step").map((e) => Step.parse(e.data));
const gapsIn = (all: readonly StreamEvent[]) => all.filter((e) => e.event === "gap").map((e) => GapData.parse(e.data));
const lastId = (all: readonly StreamEvent[]): number => all.reduce((n, e) => ("id" in e ? e.id : n), 0);

type Op = { readonly kind: "add"; readonly run: RunKey; readonly n: number } | { readonly kind: "cut"; readonly run: RunKey; readonly n: number };
const anyRun = fc.constantFrom<RunKey>("a", "b", "theirs");
const anyOp: fc.Arbitrary<Op> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("add" as const), run: anyRun, n: fc.integer({ min: 1, max: 130 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("cut" as const), run: anyRun, n: fc.integer({ min: 1, max: 40 }) }) },
);

describe("following strategies", () => {
  // MN-WL-6. Reference model: the list of every step written, by run. Writes and cuts land between any
  // two of the reader's own queries, and it hangs up and comes back with only the last id it saw.
  // Invariant: each of this user's steps after the start is delivered once and in order, or lies in a
  // gap named for its run; nobody else's step or run is ever mentioned.
  it("MN-WL-6: says everything once, or names what is gone", async () => {
    const seen = { gaps: 0, steps: 0 };
    await fc.assert(
      fc.asyncProperty(fc.array(anyOp, { minLength: 1, maxLength: 25 }), fc.integer({ min: 0, max: 8 }), async (ops, before) => {
        const own = sqliteDb();
        await seed(own);
        const written: { id: number; run: string }[] = [];
        const left = [...ops];
        const next = async (): Promise<void> => {
          const op = left.shift();
          if (op === undefined) return;
          if (op.kind === "cut") await cut(own, RUNS[op.run], op.n);
          else for (let i = 0; i < op.n; i += 1) written.push({ id: await add(own, RUNS[op.run]), run: RUNS[op.run] });
        };
        for (let i = 0; i < before; i += 1) await next();
        const busy: SqlDb = {
          batch: (s) => own.batch(s),
          prepare: (sql) => {
            const wrap = (s: ReturnType<SqlDb["prepare"]>): ReturnType<SqlDb["prepare"]> => ({ ...s, bind: (...v) => wrap(s.bind(...v)), first: () => s.first(), run: () => s.run(), all: async () => (await next(), s.all()) });
            return wrap(own.prepare(sql));
          },
        };
        const all: StreamEvent[] = [];
        let after = 0;
        for (let k = 0; k < 40 && (left.length > 0 || k < 2); k += 1) {
          const part = await collect(streamOn(busy), { after, max_s: 4 });
          after = lastId(part);
          all.push(...part);
        }
        all.push(...(await collect(streamOn(own), { after, max_s: 0 })));
        const [steps, gaps] = [stepsIn(all), gapsIn(all)];
        seen.gaps += gaps.length;
        seen.steps += steps.length;
        const mine = written.filter((w) => w.run !== RUNS.theirs);
        const got = new Set(steps.map((s) => s.id));
        expect(steps.map((s) => s.id)).toEqual([...got].sort((x, y) => x - y));
        for (const s of steps) expect(mine).toContainEqual({ id: s.id, run: s.run });
        for (const w of mine) if (!got.has(w.id)) expect(gaps.some((g) => g.run === w.run && g.after < w.id && w.id <= g.up_to), `step ${String(w.id)}`).toBe(true);
        expect(JSON.stringify(all)).not.toContain(RUNS.theirs);
        own.close();
      }),
      { numRuns: times(60) },
    );
    expect(Math.min(seen.gaps, seen.steps)).toBeGreaterThan(0);
  }, 60_000);

  it("starts from now unless told where, and says where that is", async () => {
    await add(db, RUNS.a);
    const last = await add(db, RUNS.theirs);
    const none = await collect(streamOn(db), { max_s: 0 });
    expect(none[0]).toEqual({ event: "from", id: last, data: { cursor: last } });
    expect(stepsIn(none)).toEqual([]);
    expect(stepsIn(await collect(streamOn(db), { after: 0, max_s: 0 }))).toHaveLength(1);
    let first = true;
    const during = await collect(streamOn(db), { max_s: 8 }, async () => (first ? ((first = false), add(db, RUNS.b)) : undefined));
    expect(stepsIn(during)).toEqual([{ id: last + 1, run: RUNS.b }]);
  });
  it("gives a price when it changes and says when a run ends", async () => {
    const at = (n: number) => db.prepare("UPDATE deployments SET state_json = json_set(state_json, '$.seen.at', ?) WHERE id = ?").bind(n, RUNS.a).run();
    const plan = [() => Promise.resolve(), () => at(9), () => db.prepare("UPDATE deployments SET status = 'stopped' WHERE id = ?").bind(RUNS.a).run()];
    const all = await collect(streamOn(db), { run: RUNS.a, max_s: 16 }, () => (plan.shift() ?? (() => Promise.resolve()))());
    const price = { run: RUNS.a, status: "active", price: "100.00", equity: "5000.00" };
    expect(all.slice(1)).toEqual([{ event: "price", data: { ...price, at: 5 } }, { event: "price", data: { ...price, at: 9 } }, { event: "ended", data: { run: RUNS.a } }]);
  });

  const watch = async (i: object, sleep: () => Promise<unknown> = () => Promise.resolve(), user = U) => {
    const r = await streamOn(db).watch(user, WatchStrategiesInput.parse(i), sleep);
    if (!r.ok) return r.error.code;
    return z.object({ gaps: z.array(GapData), steps: z.array(Step), now: z.array(z.looseObject({ run: z.string() })), cursor: z.number(), more: z.boolean() }).parse(r.value);
  };
  it("MN-WL-6: answers one call at a time just as completely", async () => {
    for (let i = 0; i < PAGE + 5; i += 1) await add(db, RUNS.a);
    const one = await watch({ after: 0 });
    if (typeof one === "string") throw new Error(one);
    expect([one.steps.length, one.more, one.now.map((n) => n.run)]).toEqual([PAGE, true, [RUNS.a, RUNS.b]]);
    const two = await watch({ after: one.cursor });
    expect(two).toMatchObject({ more: false, cursor: PAGE + 5, gaps: [] });
    await cut(db, RUNS.a, 50);
    expect(await watch({ after: 10 })).toMatchObject({ gaps: [{ run: RUNS.a, after: 10, up_to: 50 }] });
    expect(await watch({ after: 50 })).toMatchObject({ gaps: [] });
    expect(await watch({ run: RUNS.b, after: 0 })).toMatchObject({ gaps: [], steps: [] });
  });
  it("names a gap once, however long it is looked at, and again if it grows", async () => {
    for (let i = 0; i < 3; i += 1) await add(db, RUNS.a);
    await cut(db, RUNS.a, 3);
    let looks = 0;
    const all = await collect(streamOn(db), { after: 0, max_s: 20 }, () => ((looks += 1), Promise.resolve()));
    expect(gapsIn(all)).toMatchObject([{ run: RUNS.a, after: 0, up_to: 3 }]);
    // Five looks have four waits between them: none after the last.
    expect(looks).toBe(4);
    const plan = [async () => { await add(db, RUNS.a); await cut(db, RUNS.a, 4); }];
    const grew = await collect(streamOn(db), { after: 0, max_s: 12 }, () => (plan.shift() ?? (() => Promise.resolve()))());
    expect(gapsIn(grew).map((g) => g.up_to)).toEqual([3, 4]);
  });
  it("waits for something to happen, and no longer than asked", async () => {
    let slept = 0;
    expect(await watch({ wait_s: 20 }, () => ((slept += 1), Promise.resolve()))).toMatchObject({ steps: [] });
    expect(slept).toBe(5);
    expect(await watch({ wait_s: 20 }, () => add(db, RUNS.a))).toMatchObject({ steps: [{ run: RUNS.a }] });
    expect(WatchStrategiesInput.safeParse({ wait_s: 21 }).success).toBe(false);
  });
  it("MN-WL-6: shows nobody another's run", async () => {
    await add(db, RUNS.a);
    expect(await watch({ run: RUNS.a, after: 0 }, undefined, V)).toBe("not_found");
    expect((await streamOn(db).allowed(V, RUNS.a)).ok).toBe(false);
    // Even past that check, what it reads is only this user's.
    expect(JSON.stringify(await collect(streamOn(db), { run: RUNS.a, after: 0, max_s: 0 }, undefined, V))).not.toContain(RUNS.a);
    expect(JSON.stringify(await watch({ after: 0 }, undefined, V))).not.toContain(RUNS.a);
  });
});
