# Git discovery and Vitest runtime controls

Local Linux measurements, 2026-12-15. Node 24.24.0 and Bun 1.4.5. Baseline [040dbbf](https://github.com/alloevil/codeblast/commit/040dbbf333b0f1b4379bc22d048a7e2afc3ebff0).
Use a disposable offline checkout without credentials. Build each version with bun run build.
For static checks use the packaged Node CLI and a pinned clean Git tree. Target code never runs during discovery.

## Committed source scan

Time fresh processes with audit-selection --base SHA --discover --plan --limit 30 --json.
Alternate baseline and candidate order, assert identical stdout including source lines.
Each cell contains wall milliseconds in invocation-pair order. Percentages compare sums.
Separately run inspect-ci --base SHA --limit 500 --json with GIT_TRACE2_EVENT pointing
to a temporary file and count cat-file start events. Compare the entire parsed result.
The latter counts include all matches without truncation.

| Repository | Baseline | Candidate | Time saved | cat-file calls | Static candidates |
| --- | --- | --- | --- | --- | --- |
| [Radashi](https://github.com/radashi-org/radashi/tree/42fb13fd63a49bf1c4d01d8b595007c6a1cd2f7c) | 1622,1671,1600,1801 | 241,120,345,166 | 86.97% | 159 to 3 | 0 |
| [Remeda](https://github.com/remeda/remeda/tree/800d4e823054b7ee999bc8b7c061f65b6be5805a) | 1531,1659,1745,1963 | 191,148,153,211 | 89.81% | 181 to 3 | 0 |
| [Vitest](https://github.com/vitest-dev/vitest/tree/672f9e2184021b3628531d49e47b2209159a1cf8) | 5274,4481 | 848,817 | 82.93% | 1196 to 19 | 52 |
| Codeblast | 875,732,611,702 | 757,719,602,1053 | -7.23% | 28 to 1 | 1 |

The Codeblast run lost 7.23% in total despite winning three pairs. The fourth candidate took 1053 ms against 702 ms. Retain this negative observation when assessing short scans. Static candidates do not establish a missed test. The measured operation stops at
the requested limit. Workflows, test execution and installation are outside this timing.
The packaged smoke checks whether unrelated Unicode samples cause compiler loading.
See test/discovery-batch.test.ts for early stop before an oversized blob, ordering,
duplicate paths and escaped identifiers. A rejected batch retries in file order.

## Historical controls

Radashi [42fb13f](https://github.com/radashi-org/radashi/commit/42fb13fd63a49bf1c4d01d8b595007c6a1cd2f7c)
was reverted by [444032f](https://github.com/radashi-org/radashi/commit/444032fd7b6b60975ba361ec53850da4bf84a4ed).
Also test [e981b1e](https://github.com/radashi-org/radashi/commit/e981b1eac033a9346df02b45fb7fb962bac28cf7).
Compare each with its first parent. Run node node_modules/vitest/vitest.mjs run with
the six tests/object/*.test.ts files named assign, clone, cloneDeep, crush, keys and set.
Pass --bail=0 --reporter=json --outputFile=PATH outside the repository. Use parent,
child with --changed PARENT, child twice without selection and restored parent.
Compare sorted relative path, fullName and status tuples. Use Vitest 2.1.9 with
VITEST_MIN_FORKS=1 and VITEST_MAX_FORKS=2. Cross-check with Vitest 4.1.11 and
--typecheck.enabled=false for runtime-only comparison, VITEST_MAX_WORKERS=2.
Preloaded dependencies differ from a lockfile install. No upstream type or coverage claims.

Both pairs reproduced on both runners. Parent counts 61 and 60, child counts 67 and 61.
Changed ran the entire scoped inventory. No repeatable failing omission or discovery-rate denominator.
A separate disposable fixture at 42fb13f added two tests under tests/zz and scoped
Vitest to that directory. One test read a green input via an escaped readFileSync
identifier. Change the input to red and touch the other test. Changed passed, both
controls failed the reader, and both builds identified and recovered that same failure.
Count one controlled recovery only. No improvement in recall claimed.

## Complete overlap cost

At 42fb13f explicitly map src/object/assign.ts to all six paths using repoFiles
(synthetic fan-out). Run the 2.1.9 command above directly and with --changed.
After a successful changed run, measure supplement --base PARENT --rules FILE --run
--json with and without --compare-report COPY --report-head SHA. Charge local gzip
write and restore to reuse. Alternate direct/changed/reuse/repeat with changed/repeat/reuse/direct.

| Direct ms | Changed ms | Repeat ms | Reuse ms | Transfer µs |
| --- | --- | --- | --- | --- |
| 3390 | 2808 | 3469 | 191 | 1377 |
| 2842 | 2935 | 3439 | 239 | 830 |
| 2880 | 2430 | 3106 | 242 | 1184 |
| 4380 | 2578 | 4684 | 247 | 958 |

Totals were 25449 ms for changed plus repeat and 11674.349 ms with reuse (54.13% saved).
Direct took 13492 ms (13.47% saved overall, one round 11.71% slower). Reuse added
923.349 ms to changed alone. All assertions already ran in changed. The apparent
advantage over direct may be noise. This measures a separate consumer path unaffected
by the discovery optimization. Local CLI startup and checkout included. No remote
transfer, queue or dependency install. Follow up with partial overlap and large
repositories where a very early first hit makes speculative reads more expensive.
