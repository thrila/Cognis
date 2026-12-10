# Reliability log

One entry per change, newest first. The rules for this log are in `AGENTS.md`, section 14.
Copy the template for each entry. Escapes (bugs found after a change was marked done) get
their own entry, with **Type: escape**.

## Template

```
### YYYY-MM-DD — short title of the change
- **Type:** feature | fix | setup | escape
- **Spec:** SPEC.md section(s) touched; owner confirmed: yes / no / not needed
- **Gates and what each caught:**
  | Gate | Ran? | Caught | Details |
  | --- | --- | --- | --- |
  | tsc (tsgo) | yes/no | n | e.g. TS2532 at src/x.ts:12, unhandled undefined |
  | oxlint | | | |
  | zod parse at boundary | | | |
  | property tests (fast-check) | | | include seed and shrunk counterexample |
  | reference model (fc.commands) | | | |
  | race test (fc.scheduler) | | | |
  | crash / fault tests | | | |
  | Stryker | | | score, and surviving mutants worth noting |
  | npm audit | | | |
- **Shown to fail on a planted bug:** which tests, and how (mutant killed / broken by hand)
- **Rules bent or disabled:** rule, location, reason (or "none")
- **Not verified:** what, and why
- **Time:** total, and time lost to tooling
- **Proposed spec changes:** (or "none")
```

## For escapes

```
### YYYY-MM-DD — escape: what went wrong
- **Type:** escape
- **Found by:** later test / owner / in use
- **Introduced in:** the change entry above where it entered
- **Should have been caught by:** gate, and why it was not (missing test, narrow generator, ...)
- **Fix and new check:** the test that now covers it
```

## Entries

(none yet)
