import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { jpeg } from "../../test/jpeg.js";
import { sqliteDb, type TestDb } from "../../test/sqlite-db.js";
import type { SqlDb, SqlStatement } from "../dao/db.js";
import type { DeploymentFigure, HuntFigure } from "../core/portfolio.js";
import { fixedClock } from "../platform/clock.js";
import { ProfileRepository } from "../repository/profiles.js";
import { PeopleService } from "./people.js";
import type { PaperBook } from "./portfolio.js";
import { ProfileService } from "./profile.js";

// Public profiles against a reference written from SPEC.md: who is public, under which handle,
// with which picture. After every step a stranger sees exactly what the reference says.

const USERS = ["usr_aaaaaaaaaa", "usr_bbbbbbbbbb", "usr_cccccccccc"] as const;
const HANDLES = ["ada", "bob", "cyd"] as const;
const PICTURES = [jpeg({ width: 100 }), jpeg({ width: 200, meta: true })] as const;
const b64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
const EMPTY: PaperBook = { deployments: [], hunts: [], usd: [], sol: [] };
const T0 = 1_700_000_000_000;

interface One {
  handle: string | null;
  bio: string;
  open: boolean;
  width: number | null;
}
type Model = Map<string, One>;
interface Real {
  readonly db: TestDb;
  readonly svc: ProfileService;
  readonly people: PeopleService;
}
const open: TestDb[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});
async function world(): Promise<Real> {
  const db = sqliteDb();
  open.push(db);
  for (const u of USERS) await db.prepare("INSERT INTO users (id, created_at) VALUES (?, 0)").bind(u).run();
  const svc = new ProfileService({ repo: new ProfileRepository(db), clock: fixedClock(T0) });
  return { db, svc, people: new PeopleService({ profiles: svc, portfolio: { paper: () => Promise.resolve(EMPTY) } }) };
}
const widthOf = (b: Uint8Array | null): number | null => PICTURES.findIndex((_p, i) => b !== null && b64(b) === b64(jpeg({ width: (i + 1) * 100 }))) * 100 + 100 || null;

async function agree(m: Model, r: Real): Promise<void> {
  for (const handle of HANDLES) {
    const holder = [...m.values()].find((x) => x.handle === handle && x.open);
    const page = await r.people.page(handle);
    expect(page.ok ? { handle: page.value.handle, bio: page.value.bio, picture: page.value.picture_at !== null } : null).toEqual(holder === undefined ? null : { handle, bio: holder.bio, picture: holder.width !== null });
    expect(widthOf(await r.people.picture(handle))).toBe(holder?.width ?? null);
  }
  for (const [u, x] of m) expect(await r.svc.get(u)).toMatchObject({ handle: x.handle, bio: x.bio, visibility: x.open ? "public" : "private" });
}

type Op = { readonly user: string } & ({ readonly do: "save"; readonly handle?: string; readonly bio?: string } | { readonly do: "show"; readonly open: boolean } | { readonly do: "picture"; readonly n: 0 | 1 } | { readonly do: "drop" } | { readonly do: "bad" });
class Step implements fc.AsyncCommand<Model, Real> {
  constructor(readonly op: Op) {}
  check(): boolean {
    return true;
  }
  async run(m: Model, r: Real): Promise<void> {
    const { op } = this;
    const mine = m.get(op.user);
    if (mine === undefined) throw new Error("no such user");
    let want = true;
    let got: boolean;
    switch (op.do) {
      case "save":
        want = op.handle === undefined || ![...m].some(([u, x]) => u !== op.user && x.handle === op.handle);
        if (want) Object.assign(mine, op.handle === undefined ? {} : { handle: op.handle }, op.bio === undefined ? {} : { bio: op.bio });
        got = (await r.svc.update(op.user, { ...(op.handle === undefined ? {} : { handle: op.handle }), ...(op.bio === undefined ? {} : { bio: op.bio }) })).ok;
        break;
      case "show":
        want = !op.open || mine.handle !== null;
        if (want) mine.open = op.open;
        got = (await r.svc.setVisibility(op.user, op.open ? "public" : "private")).ok;
        break;
      case "picture":
        mine.width = (op.n + 1) * 100;
        got = (await r.svc.setPicture(op.user, b64(PICTURES[op.n]))).ok;
        break;
      case "drop":
        mine.width = null;
        await r.svc.removePicture(op.user);
        got = true;
        break;
      case "bad":
        want = false;
        got = (await r.svc.setPicture(op.user, b64(jpeg({ width: 600 })))).ok;
        break;
    }
    expect(got).toBe(want);
    await agree(m, r);
  }
  toString(): string {
    return JSON.stringify(this.op);
  }
}

const user = fc.constantFrom(...USERS);
const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ user, do: fc.constant("save" as const), handle: fc.constantFrom(...HANDLES), bio: fc.constantFrom("", "x", "y") }, { requiredKeys: ["user", "do"] }),
  fc.record({ user, do: fc.constant("show" as const), open: fc.boolean() }),
  fc.record({ user, do: fc.constant("picture" as const), n: fc.constantFrom(0 as const, 1 as const) }),
  fc.record({ user, do: fc.constantFrom("drop" as const, "bad" as const) }),
);

describe("public profiles", () => {
  it("model — a stranger sees exactly who is public (MN-PR-1, MN-PR-7, MN-PR-8)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.commands([opArb.map((o) => new Step(o))], { maxCommands: 25 }), async (cmds) => {
        const model: Model = new Map(USERS.map((u) => [u, { handle: null, bio: "", open: false, width: null }]));
        await fc.asyncModelRun(async () => ({ model, real: await world() }), cmds);
      }),
      { numRuns: 60 },
    );
  }, 60_000);

  /** Every statement waits its turn with the scheduler, so calls can cross at each one. */
  const scheduled = (db: SqlDb, s: fc.Scheduler): SqlDb => {
    const wrap = (inner: SqlStatement): SqlStatement => ({
      bind: (...v) => wrap(inner.bind(...v)),
      first: () => s.schedule(Promise.resolve(), "first").then(() => inner.first()),
      all: () => s.schedule(Promise.resolve(), "all").then(() => inner.all()),
      run: () => s.schedule(Promise.resolve(), "run").then(() => inner.run()),
    });
    return { prepare: (q) => wrap(db.prepare(q)), batch: (x) => db.batch(x) };
  };

  it("race — a save that crosses going private never makes it public again (MN-PR-7)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (s) => {
        const r = await world();
        await r.svc.update(USERS[0], { handle: "ada" });
        await r.svc.setVisibility(USERS[0], "public");
        const racing = new ProfileService({ repo: new ProfileRepository(scheduled(r.db, s)), clock: fixedClock(T0) });
        await s.waitFor(Promise.all([racing.update(USERS[0], { bio: "new" }), racing.setVisibility(USERS[0], "private"), racing.update(USERS[0], { display_name: "Ada" })]));
        expect(await r.svc.get(USERS[0])).toMatchObject({ visibility: "private", bio: "new", display_name: "Ada" });
        expect((await r.people.page("ada")).ok).toBe(false);
      }),
      { numRuns: 60 },
    );
  }, 60_000);

  it("race — two accounts asking for one handle: one gets it", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), async (s) => {
        const r = await world();
        const racing = new ProfileService({ repo: new ProfileRepository(scheduled(r.db, s)), clock: fixedClock(T0) });
        const got = await s.waitFor(Promise.all([racing.update(USERS[0], { handle: "ada" }), racing.update(USERS[1], { handle: "ada" })]));
        expect(got.filter((x) => x.ok)).toHaveLength(1);
      }),
      { numRuns: 40 },
    );
  }, 60_000);

  it("crash — a picture and its profile row are written together or not at all", async () => {
    for (const after of [0, 1]) {
      const r = await world();
      r.db.failNextBatchAfter(after);
      await expect(r.svc.setPicture(USERS[0], b64(PICTURES[0]))).rejects.toThrow("injected crash");
      expect(await r.svc.get(USERS[0])).toMatchObject({ picture_at: null, updated_at: null });
      expect(await r.svc.picture(USERS[0])).toBeNull();
    }
  });

  it("a database error that is not a taken handle is thrown, not called taken", async () => {
    const r = await world();
    await expect(r.svc.update("usr_missing000", { handle: "ada" })).rejects.toThrow();
  });
});

describe("the public page", () => {
  // MN-PR-4, MN-PR-5: each private value is a word of its own, looked for in the whole reply.
  it("carries nothing but the allowed fields", async () => {
    const r = await world();
    await r.svc.update(USERS[0], { handle: "ada", display_name: "Ada", timezone: "Asia/Tokyo", risk_posture: "aggressive", default_program: "secret-program" });
    await r.svc.setVisibility(USERS[0], "public");
    const d: DeploymentFigure = { id: "dep_secret", name: "Breakout", mode: "paper", status: "stopping", createdAt: T0, symbol: "SECRETSYM", market: "SOL", own: true, starting: 100_000_000n, equity: 90_000_000n };
    const h: HuntFigure = { id: "hunt_secret", name: "Fresh", mode: "paper", status: "stopped", createdAt: T0, starting: 1_000_000_000n, equity: 1_500_000_000n };
    const asked: string[] = [];
    const people = new PeopleService({ profiles: r.svc, portfolio: { paper: (u) => (asked.push(u), Promise.resolve({ deployments: [d], hunts: [h], usd: [{ at: T0, pnl: -10_000_000n }], sol: [{ at: T0, pnl: 500_000_000n }] })) } });
    const page = await people.page("ADA");
    expect(page).toEqual({
      ok: true,
      value: {
        handle: "ada", display_name: "Ada", bio: "", picture_at: null, since: "2023-11",
        usd: { count: 1, running: 1, starting: "100.00", pnl: "-10.00", runs: [{ name: "Breakout", market: "SOL", status: "running", started_at: T0, pnl: "-10.00", starting: "100.00" }], curve: [[T0, "-10.00"]] },
        sol: { count: 1, running: 0, starting: "1.00", pnl: "0.50", runs: [{ name: "Fresh", market: "Pump.fun", status: "stopped", started_at: T0, pnl: "0.50", starting: "1.00" }], curve: [[T0, "0.50"]] },
        note: "Simulated paper runs. A good past says nothing certain about what comes next.",
      },
    });
    expect(asked).toEqual([USERS[0]]);
    expect((await people.page("../ada")).ok).toBe(false);
    expect(await people.picture("not a handle")).toBeNull();
    // A private profile's runs are not even read.
    await r.svc.setVisibility(USERS[0], "private");
    expect((await people.page("ada")).ok).toBe(false);
    expect(asked).toHaveLength(1);
  });
});
