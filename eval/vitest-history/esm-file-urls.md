# File URL readers and a historical source assertion

Codeblast baseline 040dbbf. These are targeted local replays of unmodified
Git trees, selected after inspecting file reads. They cannot estimate
population recall. Use Node 24.24 and an external Vitest config with the
Node environment. Run the same file filters on the parent, on the child with
`--changed <parent>`, twice on the child without selection and again on the
restored parent. Use JSON reports and compare failed test identities. Verify
the merge base first. A shallow checkout without the connecting history
produced a misleading empty selection and was excluded.

## One independently confirmed omission

[Station issue 1807](https://github.com/kontourai/station/issues/1807)
describes a file assertion left behind when a hook moved. This is a stale
test, with no evidence of a broken hook. Use Vitest 4.1.12 and
`src-ui/src/__tests__/useOutboundQueueSnapshot.test.tsx` at f29d11af and
[6bb942c2](https://github.com/kontourai/station/commit/6bb942c21ce9e3a2714725c6719f2f22cb033e79).
The parent and restored parent passed all 5. Selection returned success
with no tests. Both direct runs failed the same assertion that checks the
conversation gate at the dock call site. The
[repair](https://github.com/kontourai/station/commit/3b1ef63e0386e9c04b332a86d950417af0124d61)
passed all 5.

For a nonempty selection, keep f29d11af as the base, advance to 28c12114
and include `scripts/__tests__/normalize-deploy-ledger-head.test.ts`.
The parent passed 19, selection passed 19, both controls passed 23 and
failed the same 1, and the repair passed 24. Both Codeblast versions
already proposed the failing reader under `--project src-ui` via
`join(__dirname, ...)`. Rerunning the intersection with the independent
scope reproduced the failure. Count these as one distinct omission, found
by both versions. The upstream [push workflow](https://github.com/kontourai/station/actions/runs/34258860713)
succeeded in 422 s from creation to last update. Its job selection differs
from this local replay.

## New static matches

Run `supplement . --base <parent> --head <child> --json` with the project
root unless indicated. Each row names a newly eligible reader. None of
these three comparisons yielded a failing control.

| Child | Independent scope | Outcomes |
| --- | --- | --- |
| [Station c27091b0](https://github.com/kontourai/station/commit/c27091b035e32311a241d7fa6f2da72f713cce9e) | packages/connect/src/__tests__/connectionFailureClassification.test.ts | Under `--project packages/connect` a converted URL points to src-desktop/src/lib.rs. Selection ran zero, direct passed 50 twice. |
| [Staticstereo a40902d8](https://github.com/shitchell/staticstereo/commit/a40902d8899205f4803c39d807b86cf09ba3b1d8) | src/shared/spawnEnv.test.ts | The directory comes from the module URL. Selection ran zero, direct passed 4 twice. |
| [Staticstereo 1047aa50](https://github.com/shitchell/staticstereo/commit/1047aa50052be17b5cd2dd9d50c16795463fc846) | site/derivation.test.ts, site/widgets.test.ts, src/core/anim/params.test.ts | The first file reads site/controlspec.ts via an outer URL constant inside a loop. Selection and both direct runs passed 68. |

Station used local workspace links for contracts and shared and an alias
to idb-keyval source at 17a69a1. Staticstereo used Vitest 4.1.11 without
the Svelte plugin for these pure tests. No repository-wide CI claim follows.

## Cost of complete overlap

Add site/controlspec.test.ts to the last scope. All 108 tests ran in both
the producer and direct control. Across four alternating local rounds the
producer plus planning and rerunning both eligible files took 13.014 s.
The same producer plus a local gzip round trip and
`supplement --compare-report ... --report-head ... --run` took 8.182 s.
Both candidates were covered. This saved 37.1% against duplicate work but
cost 62.1% more than the 5.047 s direct control. No hosted transfer,
queue, installation or checkout was timed. Keep the direct run for small
scopes. Next measure partial overlap on an expensive suite and check
whether a file moves behind a helper after refactoring.
