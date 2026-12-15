# ESM file and directory readers

Baseline Codeblast 040dbbf333b0f1b4379bc22d048a7e2afc3ebff0. Scope is
module-relative file reads and local directory enumeration. Keep the required
suite. A changed input can be irrelevant to the assertion.

## Tracked inputs

* At [Vite fef682d](https://github.com/vitejs/vite/commit/fef682d3f067d534a559faf6fd9baedda2e9f8f1)
  run `codeblast supplement . --project packages/plugin-legacy --base HEAD^ --json`.
  The plan goes from empty to src/__tests__/readme.spec.ts in that project.
  Its line 8 resolves ../../README.md from import.meta.dirname. The actual
  README hunk reformats a code example. No test was run in Vite.
* Feed [Shiki fixtures.test.ts](https://github.com/shikijs/shiki/blob/7f4ab3cbb3e97bea14967efe1a3472b5ba31459b/packages/colorized-brackets/test/fixtures.test.ts#L36)
  and its repo-relative path to inferDirectories with project
  packages/colorized-brackets. The empty root list becomes the adjacent
  fixtures directory with 19 tracked files. No execution or claim that all
  inputs affect behavior.
* The four direct reads at test/impact-cli.test.ts lines 111, 112, 118 and
  119 in the baseline now have paths and retain their bun:test runner tags.
  They are outside automatic Vitest execution.

## Natural control and costs

Use [ni 71e261f](https://github.com/made-in-common/ni/commit/71e261fd497c9e5f7bc925267ff249f5b9f9bc14)
and its first parent 2d8c88e9f0d302da75eda36e1a158141714a351e. In an
isolated Linux checkout with Node 24.24.0, Vitest 4.1.11 and
strip-json-comments 5.0.3, run `vitest run test/package-json.spec.ts --bail=0`
with JSON reporting. Compare the child with and without `--changed HEAD^`.
The parent and restored parent each passed 10 tests. Selection and two
independent direct child runs passed the same 12. No natural omission
denominator. This is a single-file scope with shared dependencies. The
[upstream Test run](https://github.com/made-in-common/ni/actions/runs/37894031093)
failed at Typecheck after 28 s from workflow creation to last update.
The local scope does not establish build health.

For a separate full-overlap cost control, explicitly map this test to
src/fs.ts. Alternate direct and producer order, using a fresh process for
each stage. Repeat uses the changed producer plus supplement --run.
Reuse keeps that producer, locally gzip-copies the JSON, then uses
--compare-report and --report-head with the same rules and base.

| Direct ms | Producer ms | Repeat step ms | Reuse step ms | Local transfer µs |
| --- | --- | --- | --- | --- |
| 649 | 659 | 1445 | 373 | 1074 |
| 710 | 774 | 1286 | 373 | 1959 |
| 669 | 643 | 1138 | 484 | 741 |
| 683 | 574 | 1092 | 408 | 497 |

Total wall time including CLI startup and local transport was 4292.271 ms
with reuse versus 7611 ms with duplicate execution (43.60% saved).
Direct execution alone took 2711 ms. Reuse lost all four comparisons
against direct (58.33% slower overall). No hosted transfer, queue or
installation costs are modeled. Prefer direct execution for small scopes.

## Controlled omission

In a disposable copy of the ni child restrict Vitest to tests/zz/*.test.ts.
Add a trivial passing control and a reader asserting that the trimmed UTF-8
contents of path.join(import.meta.dirname, "fixture.txt") equal "green".
Commit green, then change the fixture to red and touch only the control
test with a comment. Run both files explicitly for the parent, child twice
and restored parent. On the child also run both with --changed HEAD^.

The control passed alone under selection. Both direct runs failed the
reader and both parent runs passed. Explicit audit-selection agreed in
both versions. Automatic supplement --with-changed --run went from 0/1
to 1/1 detected, with matching failed assertion digest. This is one
injected case reproduced twice. The extra run raised local wall time
from 1341 to 1826 ms. Investigate a historical failing fixture change
with an unchanged reader next, retaining the independent control.
