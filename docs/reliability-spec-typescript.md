# Reliability spec for TypeScript (tsgo)

Instructions for a coding agent working in this repository. Read the whole file before
changing code. MUST and MUST NOT are hard rules. SHOULD is the default; when you depart from
it, say why in your report.

Everything in this spec was run on 10 December 2026 with the versions in [Stack](#stack).
The results are in [Evidence](#evidence-from-the-verification-run). If a tool behaves
differently from what is written here, stop and report it. Do not work around it silently.

## 1. What "reliable" means here

- **Reliable**: the code does what its spec says, on every input and under every failure it
  will meet in use. The **spec** is a precise statement of what the program must do and must
  never do. If the task does not give you one, write it down first (see section 12).
- **Evidence**: a check counts only if it would have failed had the code been wrong. A test
  that passes whatever the code does is not evidence. Prove a new test can fail (section 10).
- **Search vs proof**: a test is a *search*. Finding a failure proves a bug; finding none
  proves nothing about cases it did not try. A *proof* covers every case within its
  assumptions. TypeScript's type checker is the only proof tool in this stack. Everything
  else here is a search, so never write "verified" or "proved" about a test result.
- **Oracle**: what tells a test the right answer. Four kinds, weakest to strongest:
  it doesn't crash; a hand-worked example; an invariant that must always hold; a reference
  model (a second, deliberately simple implementation written from the spec).

## 2. Where bugs hide, and which tool covers each place

| Gap | Question | Varies between runs | Tool in this stack |
| --- | --- | --- | --- |
| 1 | Is the spec right? | nothing a tool can see | a person who knows the domain; TLA+ for designs |
| 2 | Does the logic follow the spec? | inputs | tsgo, oxlint, zod, fast-check properties, `fc.commands` |
| 3 | Does it hold when async calls interleave? | the order awaited steps resolve | `fc.scheduler` |
| 4 | Does it survive crashes, disks, networks, clocks? | the environment | injected interfaces with fault-injecting fakes |

A tool cannot see a bug that depends on something the tool does not control. Choose the
tool by the gap, not by habit.

## Stack

| Purpose | Package | Verified version | Notes |
| --- | --- | --- | --- |
| Type checker (tsgo) | `typescript@7` | 7.0.2 | TypeScript 7 *is* tsgo. In the stable package the binary is named `tsc`. |
| Linter, type-aware | `oxlint` + `oxlint-tsgolint@7` | 1.97.0 / 7.0.2009 | Built on tsgo. Covers almost all typescript-eslint type-aware rules. |
| Tests | `vitest` | 5.1.2 | |
| Property, model and race testing | `fast-check` | 4.11.0 | |
| Runtime parsing | `zod` | 4.6.7 | |
| Mutation testing | `@stryker-mutator/core` + `@stryker-mutator/vitest-runner` | 10.1.1 | Needs the workaround in section 10. |

MUST NOT add `typescript-eslint`, `ts-jest`, `ts-morph`, or anything else that drives the
TypeScript compiler through its JavaScript API. `typescript-eslint` 8.75 requires
TypeScript `<6.1.0` and refuses to install next to TypeScript 7. If a tool truly needs the
old API, stop and report it instead of downgrading TypeScript.

## 3. Compiler settings

MUST use this `tsconfig.json` as the base. Do not turn any of these off to make an error go
away; fix the code.

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noPropertyAccessFromIndexSignature": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src", "test"]
}
```

`noUncheckedIndexedAccess` matters most: `arr[i]` has type `T | undefined`, so every index
read forces you to handle the missing case. That is TypeScript's version of not calling
`unwrap`.

What the type checker proves, and what it does not:
- It proves shapes, not values. `number` can hold the wrong number, a negative balance, or an
  integer too large to store exactly.
- Types are erased at runtime. Anything from outside the program (HTTP bodies, JSON, env vars,
  files, database rows, `localStorage`) is `unknown` until a runtime schema has checked it.
- `any`, `as` and `!` switch the checker off for that expression. The lint rules below refuse
  all three.

## 4. Lint rules

MUST use this `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["typescript", "eslint", "oxc"],
  "options": { "typeAware": true },
  "rules": {
    "typescript/no-non-null-assertion": "error",
    "typescript/no-explicit-any": "error",
    "typescript/no-floating-promises": "error",
    "typescript/no-misused-promises": "error",
    "typescript/switch-exhaustiveness-check": "error",
    "typescript/no-unsafe-type-assertion": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-return": "error",
    "house/no-bang": "error",
    "house/no-as": "error"
  },
  "jsPlugins": ["./lint/house-rules.js"]
}
```

oxlint has no `no-restricted-syntax`, so the refusals that need our own wording live in a
small local plugin, `lint/house-rules.js`:

```js
// House rules: refuse specific code with our own explanation.
// Loaded by oxlint as a JS plugin (ESLint-compatible rule format).
const rule = (selector, message) => ({
  meta: { type: "problem", schema: [] },
  create(context) {
    return { [selector](node) { context.report({ node, message }); } };
  },
});

export default {
  meta: { name: "house" },
  rules: {
    "no-bang": rule("TSNonNullExpression",
      "`!` is a crash you have hidden. Narrow the type with a check, or return an error."),
    "no-as": {
      meta: { type: "problem", schema: [] },
      create(context) {
        return {
          TSAsExpression(node) {
            const t = node.typeAnnotation;
            const isConst = t && t.type === "TSTypeReference" && t.typeName && t.typeName.name === "const";
            if (!isConst) context.report({ node,
              message: "`as` is an unchecked claim about a value. Parse it with a schema (e.g. zod) instead. `as const` is allowed." });
          },
        };
      },
    },
  },
};
```

To ban something else with a reason, add a rule to this plugin. Do not weaken a rule to get a
build through. If a rule is wrong for one line, disable it on that line with a comment that
gives the reason, and list every such comment in your report.

Run lint as `oxlint --type-aware --deny-warnings`, so a warning fails the build exactly like an
error.

## 5. Parse at the boundary; brand domain values

MUST parse every value that enters from outside the program with a zod schema, using
`safeParse`, and handle the failure as a value. MUST NOT cast external data with `as`.

SHOULD give domain primitives a brand, so the compiler keeps them apart and the only way to
make one is through its schema:

```ts
import { z } from "zod";

export const Amount = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).brand<"Amount">();
export type Amount = z.infer<typeof Amount>;

export function pay(amount: Amount): number { return amount; }

pay(5);                  // error TS2345: 'number' is not assignable to 'number & $brand<"Amount">'
pay(Amount.parse(5));    // fine: holding an Amount proves the check ran
```

The compiler proves the schema ran. It does not prove the schema's rule is right; tests do that.

## 6. Numbers and money

- MUST NOT store money in floating point. Store integer minor units (cents, kobo).
- A JavaScript `number` is exact only up to `Number.MAX_SAFE_INTEGER` (2^53 − 1). Above that,
  odd results are silently rounded. MUST check `Number.isSafeInteger` on every result that
  could pass that limit, or use `bigint`.
- Totals and other sums SHOULD be computed in `bigint`, so the check itself cannot round.
- Property-test generators for numeric inputs MUST cover the whole range the type allows
  (`fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER })`), not only small values. A narrow
  generator passing tells you nothing about large inputs; see Bug G in the evidence.
- When several steps update the same collection, apply them to a copy one after another and
  commit at the end. Do not compute several new values from the same old state and write them
  all; if two of the targets are the same element, the later write erases the earlier one.
  This aliasing mistake happened twice in the verification run, once in a port of
  already-fixed code.

## 7. Tests: properties and reference models (gap 2)

MUST write at least one fast-check property per module, with a stated invariant. Example tests
alone are not enough for logic with more than a handful of inputs.

MUST test stateful logic with a reference model and `fc.commands`. The reference is the
simplest correct version of the spec you can write, with no performance tricks, written from
the spec rather than by reading the implementation:

```ts
class TransferCmd implements fc.Command<Model, Real> {
  constructor(readonly f: number, readonly t: number, readonly a: number) {}
  check(): boolean { return true; }
  run(m: Model, r: Real): void {
    const want = referenceTransfer(m.bal, this.f, this.t, this.a);
    const got = r.fn(r.bal, this.f, this.t, this.a);
    expect(got).toEqual(want);     // same result
    expect(r.bal).toEqual(m.bal);  // same state, after every step
  }
  toString(): string { return `transfer(${this.f}, ${this.t}, ${this.a})`; }
}
const cmds = fc.commands([op.map(([f, t, a]) => new TransferCmd(f, t, a))], { maxCommands: 20 });
fc.assert(fc.property(cmds, (cs) => {
  fc.modelRun(() => ({ model: { bal: start() }, real: { bal: start(), fn } }), cs);
}));
```

Why the reference model is needed: an invariant only sees what it checks. In the verification
run, "total money never changes" passed on code that took a fee on refused transfers, because
the fee moved into another account and the total stayed the same.

When fast-check reports a failure, copy the shrunk counterexample into a plain example test so
it is checked on every run from then on. Report the seed it printed.

## 8. Async races (gap 3)

JavaScript runs on one thread, but every `await` is a point where another call can run. Any
read, then `await`, then write based on what was read is a race condition, even with no threads.

- MUST NOT do check-then-act across an `await` on shared state unless the whole sequence is
  serialised (a per-resource lock or queue) or done as one atomic operation in the store
  (a transaction, compare-and-swap, or a single conditional update).
- MUST test any code that runs concurrently with `fc.scheduler`, which decides the order in
  which awaited steps resolve and searches those orders:

```ts
await fc.assert(fc.asyncProperty(fc.scheduler(), async (s) => {
  const { store, data } = memStore(s, { A: 15, B: 0 });   // every read/write goes through s.schedule(...)
  const both = Promise.all([transferRacy(store, "A", "B", 10), transferRacy(store, "A", "B", 10)]);
  await s.waitFor(both);
  return (data["A"] ?? 0) + (data["B"] ?? 0) === 15;
}));
```

- A plain `Promise.all` test is not evidence. In the verification run it finished with the
  correct total and missed the race; the scheduler found it on its first run.

## 9. Environment and failure (gap 4)

- Core logic MUST NOT call `Date.now()`, `Math.random()`, `fetch`, the filesystem or a database
  client directly. Take a `Clock`, a `Random`, and a `Store` (or similar) as parameters or
  constructor arguments.
- Tests MUST provide fakes that can fail on command: a store that throws after N writes, a
  clock you set by hand, a network that drops or delays. Run each operation with a crash at
  every write point and check the invariant on what survived.
- A change that must be all-or-nothing MUST be one atomic write (a single record, a
  transaction, or a write-ahead log entry), never two writes in sequence. In the verification
  run, two sequential writes lost money at 1 of 3 crash points; one atomic write lost none.
- There is no TypeScript equivalent of Rust's deterministic simulators (turmoil, madsim) in
  this stack. The injected interfaces above, driven by fast-check, are the substitute. If
  every source of nondeterminism goes through them, a fast-check seed replays a failure exactly.

## 10. Mutation testing: check that the tests check something

MUST run StrykerJS on core modules before calling them done, and report the mutation score.
Stryker plants small bugs (flipped comparisons, deleted statements) and reruns the tests; a
mutant that survives is code your tests run but do not check.

Stryker's tsconfig rewriting calls the old TypeScript API, which TypeScript 7 does not ship.
Stryker fails with `ts.parseConfigFileTextToJson is not a function` unless you point it at a
tsconfig that does not exist (Vitest does not need the tsconfig to run tests):

```json
{
  "testRunner": "vitest",
  "vitest": { "related": false },
  "mutate": ["src/core/**/*.ts"],
  "tsconfigFile": "tsconfig.stryker-none.json",
  "reporters": ["clear-text", "html"],
  "coverageAnalysis": "perTest",
  "thresholds": { "high": 90, "low": 80, "break": 80 }
}
```

Do not add `@stryker-mutator/typescript-checker`; it uses the old API too.

Every new test MUST be shown to fail on a planted bug at least once, by a surviving-then-killed
mutant or by breaking the code by hand and watching the test go red.

## 11. Fuzzing

Use fast-check with a high `numRuns` for logic. For parsers of untrusted bytes, the usual
JavaScript fuzzer, Jazzer.js, is no longer maintained as open source by its authors; OSS-Fuzz
still uses it. MUST NOT add it without telling the user that risk. This spec has not tested it.

## 12. Designs and specs (gap 1)

- Before writing code for anything concurrent or distributed (queues, retries, leader election,
  multi-step payments), SHOULD write the design in TLA+ and check it with TLC. TLC checks the
  design, not the TypeScript; the reference model in section 7 is how you connect the two.
- When the task does not give a spec, MUST write one first: who uses it, what it must do, what
  must never happen, and what is out of scope. Ask the user to confirm the "must never happen"
  list before building on it. No tool in this stack can tell you a rule is the wrong rule.
- There is no mainstream proof tool for TypeScript (nothing like Kani or Verus). For a small,
  finite input space, SHOULD test every value exhaustively in a loop instead of sampling, and
  say in the report that it was exhaustive and over what range.

## 13. Supply chain

- MUST commit the lockfile and install with `npm ci` in CI.
- MUST run `npm audit --omit=dev --audit-level=high` in CI and fail on findings. Report
  development-only advisories, but do not let them block the build.
- MUST NOT add a dependency without stating why it is needed and checking its maintenance
  status (last release, open security advisories).

## 14. Definition of done

A change is done only when all of these hold. Put the evidence for each in your report.

1. `npm run check` passes: `tsc -p .` (tsgo), `oxlint --type-aware --deny-warnings`, `vitest run`.
2. Every external input on the changed path is parsed with zod; no `any`, `as` (except
   `as const`) or `!` added, and any lint-disable comment is listed with its reason.
3. Each changed module has a property with a stated invariant, with generators that cover the
   full range of every input type.
4. Stateful logic has a reference-model test with `fc.commands`.
5. Concurrent code has an `fc.scheduler` test, and every check-then-act across an `await` is
   serialised or atomic.
6. Code that writes durable state has a crash test at every write point.
7. Stryker's mutation score for the changed core modules is reported, and each new test has
   been shown to fail on a planted bug.
8. `npm audit --omit=dev --audit-level=high` passes.
9. The report lists what was not verified and why, in plain words. Never write "tested" for
   something that was only reasoned about.

`package.json` scripts:

```json
{
  "type": "module",
  "scripts": {
    "typecheck": "tsc -p .",
    "lint": "oxlint --type-aware --deny-warnings src test",
    "test": "vitest run",
    "mutate": "stryker run",
    "check": "npm run typecheck && npm run lint && npm run test"
  }
}
```

## Evidence from the verification run

A small bank ledger (account 0 collects a fee of 1 per transfer; rules: money is never created
or destroyed, no transfer to yourself, no transfer you cannot afford, a refused transfer
changes nothing) was written with planted bugs and run through this stack on 10 December 2026,
Node 22.23, on a 2-core Linux machine.

| Bug | What it is | What missed it | What caught it, with the actual output |
| --- | --- | --- | --- |
| A | balance goes negative, no check | an example test with enough money | a direct test of rule 3: from `[0, 5, 0]`, sending 10 leaves `-5` |
| B | transfer to yourself creates money | an example test | fast-check invariant, shrunk to `[1, 1, 1]` |
| C | refused transfer still takes the fee | the invariant test (passed) | `fc.commands` with a reference model, shrunk to `transfer(2, 1, 100)` |
| G | sum above 2^53 silently rounded | the invariant with small generators (10,000 runs passed) | full-range generators; a total of 9,007,199,254,741,087 became ...086 |
| G again | the fixed version reused stale values when the receiver was the fee account | the port from already-fixed Rust code | full-range generators, shrunk to `transfer(1, 0, 1)` |
| D | async check-then-act across `await` | plain `Promise.all` (finished with the correct total) | `fc.scheduler`, failed on run 1; with a lock, 500 schedules passed |
| E | crash between two writes | anything that never crashes | fault-injecting store: 1 of 3 crash points lost money; one atomic write lost none |

Other results:
- oxlint with type-aware rules flagged all seven planted problems in a test file: `!`, `any`,
  a non-exhaustive `switch`, an unsafe `as`, a floating promise, an unsafe return and unsafe
  member access. The house plugin refused `!` and `as` with the messages above and allowed
  `as const`.
- tsgo type-checked the project in 0.36 s.
- Stryker on the fixed transfer: with the reference-model test, 20 of 20 mutants killed; with
  only the "total never changes" invariant, 16 of 20 survived (score 20%).
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilities. The full audit showed moderate
  advisories in `minimatch` and `qs`, which reach the project only through development tools.

Not verified in this run: Jazzer.js, TLA+ for a TypeScript design (TLC itself was checked on a
Rust example), and anything on Windows or macOS.
