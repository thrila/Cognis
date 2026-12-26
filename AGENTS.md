# Reliability rules for this repository (TypeScript, tsgo)

Read this whole file before changing code, and follow it on every change. MUST and MUST NOT
are hard rules. SHOULD is the default; when you depart from it, say why in the log.

The tool versions and configs below were run and checked on 10 December 2026. If a tool
behaves differently from what is written here, stop and report it. Do not work around it
silently, and do not weaken a rule to get a build through.

## 0. How every change runs

1. **Spec first.** Before writing code for a feature, add or update its entry in `SPEC.md`
   (section 12): what it must do, what must never happen, what is out of scope. Ask the owner
   to confirm the "must never happen" list before building on it.
2. **Build it** within the rules in sections 3 to 11.
3. **Check it** against the definition of done (section 13).
4. **Log it** in `RELIABILITY-LOG.md` (section 14). A change without a log entry is not done.

If the repository is missing any config file named in this spec, create it from this spec
before writing feature code, and log that as its own change.

## 1. Words this spec uses

- **Reliable**: the code does what its spec says, on every input and under every failure it
  will meet in use. The **spec** is a precise statement of what the program must do and must
  never do.
- **Evidence**: a check counts only if it would have failed had the code been wrong. A test
  that passes whatever the code does is not evidence. Show that each new test can fail
  (section 10).
- **Search vs proof**: a test is a *search*. Finding a failure proves a bug; finding none
  proves nothing about cases it did not try. A *proof* covers every case within its
  assumptions. The type checker is the only proof tool in this stack. Everything else is a
  search, so never write "verified" or "proved" about a test result.
- **Oracle**: what tells a test the right answer. Four kinds, weakest to strongest: it doesn't
  crash; a hand-worked example; an invariant that must always hold; a reference model (a
  second, deliberately simple implementation written from the spec).

## 2. Where bugs hide, and which tool covers each place

| Gap | Question | What varies between runs | Tool in this stack |
| --- | --- | --- | --- |
| 1 | Is the spec right? | nothing a tool can see | the owner, confirming `SPEC.md`; TLA+ for concurrent designs |
| 2 | Does the logic follow the spec? | inputs | tsgo, oxlint, zod, fast-check properties, `fc.commands` |
| 3 | Does it hold when async calls interleave? | the order awaited steps resolve | `fc.scheduler` |
| 4 | Does it survive crashes, disks, networks, clocks? | the environment | injected interfaces with fault-injecting fakes |

A tool cannot see a bug that depends on something the tool does not control. Choose the tool
by the gap, not by habit.

## Stack

| Purpose | Package | Checked version | Notes |
| --- | --- | --- | --- |
| Type checker (tsgo) | `typescript@7` | 7.0.2 | TypeScript 7 *is* tsgo. In the stable package the binary is named `tsc`. |
| Linter, type-aware | `oxlint` + `oxlint-tsgolint@7` | 1.97.0 / 7.0.2009 | Built on tsgo. |
| Tests | `vitest` | 5.1.2 | |
| Property, model and race testing | `fast-check` | 4.11.0 | |
| Runtime parsing | `zod` | 4.6.7 | |
| Mutation testing | `@stryker-mutator/core` + `@stryker-mutator/vitest-runner` | 10.1.1 | Needs the setting in section 10. |

MUST NOT add `typescript-eslint`, `ts-jest`, `ts-morph`, or anything else that drives the
TypeScript compiler through its JavaScript API. They do not work with TypeScript 7
(`typescript-eslint` 8.75 requires TypeScript `<6.1.0`). If a tool truly needs the old API,
stop and report it instead of downgrading TypeScript.

## 3. Compiler settings

MUST use these compiler options. Do not turn any of them off to make an error go away; fix
the code. Extend `include`, `module` and `target` to fit the project.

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

`noUncheckedIndexedAccess` makes `arr[i]` and `record[key]` return `T | undefined`, so every
index read forces you to handle the missing case.

What the type checker proves, and what it does not:
- It proves shapes, not values. A `number` can hold the wrong number, a negative balance, or
  an integer too large to store exactly.
- Types are erased at runtime. Anything from outside the program (HTTP bodies, JSON, env vars,
  files, database rows, browser storage, third-party APIs) is `unknown` until a runtime schema
  has checked it.
- `any`, `as` and `!` switch the checker off for that expression. The lint rules refuse all
  three.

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

oxlint has no `no-restricted-syntax`, so refusals in our own words live in a local plugin,
`lint/house-rules.js`:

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

To ban something else with a reason, add a rule to this plugin and log it. If a rule is wrong
for one line, disable it on that line with a comment giving the reason, and list every such
comment in the log.

Run lint as `oxlint --type-aware --deny-warnings`, so a warning fails the build like an error.

## 5. Parse at the boundary; brand domain values

MUST parse every value that enters from outside the program with a zod schema, using
`safeParse`, and handle failure as a value. MUST NOT cast external data with `as`.

SHOULD give domain primitives (IDs, amounts, quantities, prices, timestamps) a brand, so the
compiler keeps them apart and the only way to make one is through its schema:

```ts
import { z } from "zod";

export const Quantity = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).brand<"Quantity">();
export type Quantity = z.infer<typeof Quantity>;

declare function reserve(q: Quantity): void;
reserve(5);                    // error TS2345: 'number' is not assignable to 'number & $brand<"Quantity">'
reserve(Quantity.parse(5));    // fine: holding a Quantity proves the check ran
```

The compiler proves the schema ran. It does not prove the schema's rule is right; tests do that.

## 6. Numbers

- MUST NOT store money or other exact quantities in floating point. Use integer minor units
  or `bigint`. If the domain truly needs fractional values (prices, rates), say in `SPEC.md`
  how they are represented and rounded, and where rounding is allowed.
- A `number` is exact only up to `Number.MAX_SAFE_INTEGER` (2^53 − 1); above that, odd results
  are silently rounded. MUST check `Number.isSafeInteger` on every integer result that could
  pass that limit, or use `bigint`.
- Totals used in checks SHOULD be computed in `bigint`, so the check itself cannot round.
- Property-test generators MUST cover the whole range a type allows (for example
  `fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER })`), not only small values. A narrow
  generator passing says nothing about large inputs.
- When several steps update the same collection, apply them to a copy one after another and
  commit at the end. MUST NOT compute several new values from the same old state and write
  them all: if two targets are the same element, the later write erases the earlier one.

## 7. Tests: properties and reference models (gap 2)

MUST write at least one fast-check property per module, with its invariant stated in a
comment. Example tests alone are not enough for logic with more than a handful of inputs.

MUST test stateful logic with a reference model and `fc.commands`. The reference is the
simplest correct version of the spec you can write, with no performance tricks, written from
`SPEC.md` rather than by reading the implementation. Pattern:

```ts
// One command per operation. After every step, the real system and the model must agree.
class OpCmd implements fc.Command<Model, Real> {
  constructor(readonly input: Input) {}
  check(_m: Readonly<Model>): boolean { return true; }      // preconditions, if any
  run(m: Model, r: Real): void {
    const want = referenceOp(m, this.input);   // simple, obviously correct
    const got = r.op(this.input);              // the real implementation
    expect(got).toEqual(want);                 // same result
    expect(r.snapshot()).toEqual(m.state);     // same state
  }
  toString(): string { return `op(${JSON.stringify(this.input)})`; }
}
const cmds = fc.commands([inputArb.map((i) => new OpCmd(i))], { maxCommands: 50 });
fc.assert(fc.property(cmds, (cs) => {
  fc.modelRun(() => ({ model: initialModel(), real: initialReal() }), cs);
}));
```

An invariant only sees what it checks. Code can keep a total correct while doing the wrong
thing inside it, and only a reference model notices.

When fast-check reports a failure, copy the shrunk counterexample into a plain example test so
it is checked on every run from then on, and record the seed in the log.

## 8. Async races (gap 3)

JavaScript runs on one thread, but every `await` is a point where another call can run. Read,
then `await`, then write based on what was read, is a race condition even with no threads.

- MUST NOT do check-then-act across an `await` on shared state unless the whole sequence is
  serialised (a per-resource lock or queue) or done as one atomic operation in the store
  (a transaction, compare-and-swap, or a single conditional update).
- MUST test code that can run concurrently with `fc.scheduler`, which controls the order in
  which awaited steps resolve and searches those orders. Route every async dependency through
  `s.schedule(...)` in the test:

```ts
await fc.assert(fc.asyncProperty(fc.scheduler(), async (s) => {
  const deps = fakeDeps(s);                     // every read/write returns s.schedule(promise)
  const both = Promise.all([operation(deps, a), operation(deps, b)]);
  await s.waitFor(both);
  return invariantHolds(deps.state);
}));
```

- A plain `Promise.all` test is not evidence for race freedom. It runs one order, usually a
  safe one.

## 9. Environment and failure (gap 4)

- Core logic MUST NOT call `Date.now()`, `Math.random()`, `fetch`, timers, the filesystem,
  a database client or any third-party SDK directly. Take a `Clock`, a `Random`, and narrow
  interfaces for storage and external services as parameters or constructor arguments.
- Tests MUST provide fakes that can fail on command: storage that throws after N writes, a
  clock you set by hand, a network that drops, delays, duplicates or reorders. Run each
  operation with a crash at every write point and check the invariants on what survived.
- A change that must be all-or-nothing MUST be one atomic write (a single record, a
  transaction, or a write-ahead log entry), never several writes in sequence.
- When every source of nondeterminism goes through these interfaces, a fast-check seed
  replays a failure exactly. There is no deterministic simulator for TypeScript in this stack
  (nothing like Rust's turmoil); these fakes are the substitute.

## 10. Mutation testing: check that the tests check something

MUST run StrykerJS on changed core modules before calling them done, and log the score.
Stryker plants small bugs (flipped comparisons, deleted statements) and reruns the tests; a
mutant that survives is code your tests run but do not check.

Stryker's tsconfig rewriting calls the old TypeScript API, which TypeScript 7 does not ship.
It fails with `ts.parseConfigFileTextToJson is not a function` unless `tsconfigFile` points
to a file that does not exist (Vitest does not need the tsconfig to run tests):

```json
{
  "testRunner": "vitest",
  "vitest": { "related": false },
  "mutate": ["src/**/*.ts", "!src/**/*.test.ts"],
  "tsconfigFile": "tsconfig.stryker-none.json",
  "reporters": ["clear-text", "html"],
  "coverageAnalysis": "perTest",
  "thresholds": { "high": 90, "low": 80, "break": 80 }
}
```

MUST NOT add `@stryker-mutator/typescript-checker`; it uses the old API too.

Every new test MUST be shown to fail on a planted bug at least once: a mutant it kills, or the
code broken by hand and the test seen going red. Log which.

## 11. Fuzzing, designs, proofs and dependencies

- **Fuzzing.** Use fast-check with a high `numRuns`. The usual JavaScript fuzzer, Jazzer.js, is
  no longer maintained as open source; MUST NOT add it without telling the owner.
- **Designs.** Before writing anything concurrent or distributed (queues, retries, schedulers,
  multi-step workflows, anything with more than one writer), SHOULD write the design in TLA+
  and check it with TLC. TLC checks the design, not the TypeScript; the reference model in
  section 7 connects the two.
- **Proofs.** There is no mainstream proof tool for TypeScript. For a small finite input
  space, SHOULD test every value exhaustively in a loop instead of sampling, and log that it
  was exhaustive and over what range.
- **Dependencies.** MUST commit the lockfile and install with `npm ci` in CI. MUST run
  `npm audit --omit=dev --audit-level=high` and fail on findings; log development-only
  advisories without blocking on them. MUST NOT add a dependency without stating why and
  checking its maintenance status (last release, open advisories).

## 12. `SPEC.md`

The project's spec lives in `SPEC.md`, one section per feature, each with:
- **Must:** what it does, as checkable statements
- **Must never:** the invariants. Each one becomes a property or a reference-model check, and
  the test names it
- **Out of scope:** what it deliberately does not do
- **Confirmed by owner:** date, or "not yet"

No tool can tell you a rule is the wrong rule. When the owner changes a rule, update
`SPEC.md` first, then the reference model, then the code.

## 13. Definition of done

A change is done only when all of these hold:

1. `npm run check` passes: `tsc -p .` (tsgo), `oxlint --type-aware --deny-warnings`, `vitest run`.
2. Every external input on the changed path is parsed with zod; no `any`, `as` (except
   `as const`) or `!` added; every lint-disable comment is logged with its reason.
3. Each changed module has a property with a stated invariant, with generators covering the
   full range of every input type.
4. Stateful logic has a reference-model test with `fc.commands`.
5. Concurrent code has an `fc.scheduler` test, and every check-then-act across an `await` is
   serialised or atomic.
6. Code that writes durable state has a crash test at every write point.
7. The Stryker score for changed core modules is logged, and each new test has been shown to
   fail on a planted bug.
8. `npm audit --omit=dev --audit-level=high` passes.
9. The log entry is written, including what was not verified.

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

## 14. `RELIABILITY-LOG.md`: how we measure this spec

The point of the log is to find out which rules earn their cost. Add one entry per change,
newest first, using the format at the top of the log. Be exact and honest:
- Record every problem a gate caught, with the gate's name, even trivial ones. "Caught
  nothing" is a valid and useful entry.
- Record bugs found *after* a change was marked done (by a later test, the owner, or in use)
  as a separate entry, and name the gate that should have caught it. These escapes are the
  most important data in the log.
- Record time honestly, including time spent fighting a tool.
- Record every rule you bent or found wrong, and why. Do not change this spec yourself;
  propose the change in the log for the owner to decide.
- Never write "tested", "verified" or "proved" for something that was only reasoned about.

## Why these rules exist

Each rule above comes from a bug that got past the rule before it, reproduced on purpose on
10 December 2026 with this exact stack:
- A transfer to yourself created money, and only a property test found it; example tests passed.
- A refused operation still took a fee. The "total never changes" invariant passed, because
  the fee moved instead of vanishing; only a reference model with `fc.commands` caught it.
- With only that invariant, 16 of 20 mutants survived Stryker. With the reference model, all
  20 were killed.
- An integer sum above 2^53 lost a unit to rounding. 10,000 property runs with small numbers
  passed; full-range generators found it at once.
- A "fixed" version reused a value read before an update when two targets were the same
  element, and lost money. A port of already-correct code introduced it, and full-range
  generators found it.
- An async check-then-act across `await` created money. A plain `Promise.all` test passed;
  `fc.scheduler` failed it on the first run, and a lock fixed it.
- Two sequential writes lost money when the process crashed between them; one atomic write
  never did.
- oxlint's type-aware rules caught `!`, `any`, an unsafe `as`, a floating promise, a
  non-exhaustive `switch`, an unsafe return and unsafe member access in one file.

## 15. Screenshots and CPU use

Set by the owner on 26 December 2026. These are hard rules for every agent, whatever tool runs it.

1. **Screenshots MUST be taken with [Blood Browser](https://github.com/context-dot-dev/blood-browser)**
   wherever it runs: Apple silicon Macs, and Linux with glibc 2.28 or newer.

   ```sh
   npx -y @context-dot-dev/blood-browser@0.1.1 screenshot http://localhost:8787/app -o page.png
   ```

   Keep the version pinned. Read the release notes before raising it.
2. **It has no build for Intel Macs** (checked at 0.1.1). There, and where a page needs something it
   cannot do (WebGL, video, a signed-in session), use one browser that is already open: the built-in
   browser of the app you run in, or a single headless Chrome. Say in the log which one you used.
   MUST NOT install Docker or build it from source just to follow rule 1.
3. **Open only this project's pages in it**, and never on a machine-wide profile. Its authors say it
   has had no security audit.
4. **Keep CPU use low**, so that reviews go faster and the machine stays usable:
   - One browser and one tab at a time. Close what you opened.
   - One heavy job at a time: a build, the full test suite, mutation testing or a video render.
   - Run long jobs with `nice -n 19`, and Stryker with `concurrency` at half the cores or fewer.
   - While working, run the tests of the files you changed. Run everything once, before merging.
   - Prefer reading the page's text to taking a picture of it. Take a picture to judge how it looks.
   - Low CPU use is never a reason to skip a check in section 13.
