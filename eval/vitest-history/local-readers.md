# Local file reader replay

Compare Codeblast 040dbbf333b0f1b4379bc22d048a7e2afc3ebff0 with the
local reader change. The unit is a commit and a preselected failing file.
The cases were found through a [public test repair](https://github.com/lizzielzl/hq-desktop-app/commit/02eb73bdc046dcdb7487573f1e830cfb4cfa64d6).
The checkout lacks an identified license. No upstream source is included.
Keep these scoped observations separate from project-wide history.

## Independent reference

Use isolated, credential-free Linux copies of lizzielzl/hq-desktop-app,
Node 24.24.0 and Vitest 4.1.11. The two unchanged suites import only
Node fs, Node path and Vitest. Run from apps/sync. Use a standalone
Vitest config with Node environment, globals enabled and include restricted
to __tests__/stories/**/*.test.ts. This avoids loading application plugins.
Neither the application build nor its full suite was validated.

For each SHA below, set base to the first parent. Prefix the filename with
__tests__/stories/. Use fresh JSON reports and capture process exits.

```sh
node node_modules/vitest/vitest.mjs run --config "$config" "$file" --bail=0 \
  --reporter=json --outputFile="$report"
```

Run at base, child twice, repair and restored base. Separately at the child
add `--changed "$base" --passWithNoTests` for the scoped selection.
Every changed run returned an empty successful report. An empty selection
would need different handling in a pipeline that rejects or falls back on
empty runs. Check normalized reports with parseReport and classify.

| Child | File | Parent failed | Child failed twice | Repaired failed | Verdict |
| --- | --- | ---: | ---: | ---: | --- |
| [06680aa](https://github.com/lizzielzl/hq-desktop-app/commit/06680aa93957a29506ddeb5c857266c366c68166) | menubar-helper.test.ts | 0 | 1 | 0 | missed |
| [e48daf9](https://github.com/lizzielzl/hq-desktop-app/commit/e48daf9373237d1dd8277d47d661fe256cb13f02) | menubar-helper.test.ts | 1 | 1 | 0 | inconclusive |
| [bdaf3d8](https://github.com/lizzielzl/hq-desktop-app/commit/bdaf3d8b2be79dece636c514d625b7de0e375520) | menubar-helper.test.ts | 1 | 2 | 0 | inconclusive |
| [e87411b](https://github.com/lizzielzl/hq-desktop-app/commit/e87411b3b5e9c7d9cef24cb555f6061752776016) | cli-update-notice.test.ts | 0 | 2 | 0 | missed |

All four child failures reproduced with identical failed test identities.
Exclude both red parents, even where another assertion started failing.
The remaining two cases involve outdated assertions after a configuration
change and a Rust code move. There is no evidence of an upstream CI escape.

## Recovery and costs

At each child, from the Git root run
`codeblast supplement . --project apps/sync --base HEAD^ --json`.
Intersect eligible paths with the independent scope, then run only that
intersection under the same standalone config. The original planner
included 0/2 missed files. The new one included 2/2 and both reproduced
the identical failures. Evidence includes tauri.conf.json at the test call
on line 78 and hq_cli_update.rs on line 21. The larger plan also contained
other files outside scope. This does not measure precision.

| Child | Native ms | Plan ms | Scoped rerun ms | Direct ms twice |
| --- | ---: | ---: | ---: | --- |
| 06680aa | 529 | 669 | 873 | 978, 837 |
| e87411b | 539 | 717 | 625 | 738, 1027 |

These single-file reruns cost more than direct execution. The full
supplement --with-changed --run command was checked separately on a
controlled fixture with one touched passing test and one unchanged
wrapper reader. Only the patched command caught the injected failure.

## Negative controls

In unjs/unstorage run test/driver-dependencies.test.ts with an isolated
file-only config on [a69b4d3](https://github.com/unjs/unstorage/commit/a69b4d39cf72c888b389e68712df71a1af56f59d)
and [130b529](https://github.com/unjs/unstorage/commit/130b529879c0009f2d11759a64c52d9459029193).
Both direct repeats passed 33 assertions per file. Selection ran zero
and 33 respectively. Neither adds a failure. Both planners selected
the file with --auto-dirs. Vitest 4 differs from the project's Vitest 5.
The [first hosted CI run](https://github.com/unjs/unstorage/actions/runs/38580051429)
succeeded in 112 s from creation to last update. It supplies no paired
reuse measurement.

In [unjs/unenv 8ddfec4](https://github.com/unjs/unenv/commit/8ddfec42c31d03058d8a65ddcff1df4bffba0bc7)
test/mock.test.ts was new. Its eight tests passed, so use this only
to measure full overlap. Map the file explicitly to src/runtime/mock/proxy.ts.
Alternate order over four rounds. Time a direct run, a changed producer,
a repeated supplement --run and a consumer with --compare-report and
--report-head. Include CLI startup and a local gzip round trip.

| Direct ms | Producer ms | Repeat ms | Consumer ms | Transfer µs |
| --- | --- | --- | --- | --- |
| 837 | 647 | 1148 | 148 | 961 |
| 816 | 556 | 1014 | 124 | 359 |
| 591 | 706 | 999 | 229 | 855 |
| 601 | 655 | 1180 | 134 | 459 |

Reuse took 3201.634 ms versus 6905 ms with duplicate execution, saving
53.63%. Direct execution alone took 2845 ms, so reuse was 12.54% slower.
Hosted queuing, setup and artifact transport are unmeasured. Retain
direct checks and validate additional projects with nonempty selections.
