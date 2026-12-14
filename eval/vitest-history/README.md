# First-parent Vitest history panel

Run `bun eval/vitest-history/check.ts` from the repository root. This reads local observations, reclassifies complete trials using the production classifier and checks the timing arithmetic. It executes no upstream tests. It cannot authenticate the original reports.

## Historical omissions

Run `python3 eval/vitest-history/field.py` to verify [the field ledger](field.json). This revisits known failures selected by upstream repairs. The controls were expanded independently of Codeblast output. The native selection ran across the project. Only repeatable failing files inside the specified control directories can enter the denominator. A failed test can reflect an outdated expectation or a product regression. Neither case establishes that upstream CI let the failure ship.

| Regression and subsequent repair | Independent control | Native changed | Supplement |
| --- | --- | --- | --- |
| [Adaptive Learner CSS split](https://github.com/astrapi69/adaptive-learner/commit/0ddc6a837e6e36df4845fde78cb521688508ea38) · [repair](https://github.com/astrapi69/adaptive-learner/commit/9e7ac21709de80a17d66a2b9c35b4042ea796ba5) | All 16 exercise renderer test files. The palette assertion still read the old stylesheet. | 8 passed | 4 files, 53 passed, 1 failed |
| [Permtracker status change](https://github.com/adam-j-ali/permtracker/commit/4ddeb4d66efc6fab8b407f6a8da05f4a91e3eb6c) · [repair](https://github.com/adam-j-ali/permtracker/commit/e8f3dccfa7640a5d2b68b77132ff1591423b9226) | All 9 test files directly under the Turso directory. The Python and TypeScript status sets diverged. | 275 passed | 3 files, 30 passed, 1 failed |

The first recursive Permtracker baseline had three failures in `__tests__/changes.test.ts` across 44 files. Retain that inconclusive trial separately. The nonrecursive retry excludes the entire nested directory. Neither retry nor any consumer rerun increases the denominator. Both independent failing runs agreed in each accepted scope. Both parent restorations and both upstream repairs passed. All consumer modes reproduced the same failure IDs without prior read snapshots, test hints or directory rules.

For separate negative controls, the last two source changes in the inspected unjs/knitwork history, [d32d711](https://github.com/unjs/knitwork/commit/d32d71147ca427105e2be36eb16c0d784a08e5c2) and [66d701b](https://github.com/unjs/knitwork/commit/66d701b8fe69afccf20a38e40217b700691a9239), passed all four Vitest files twice. Native selection matched both full runs. These add no omissions.

### Reproduction and costs

Use trusted, isolated, credential-free Linux checkouts, Node 24.24.0 and the project versions recorded in the ledger. Provision dependencies outside the checkout with install scripts disabled. Knitwork used Vitest 4.1.11. These are local harnesses with shared dependencies. Transitive dependency parity with upstream CI is unverified.

1. At the recorded parent, candidate twice, repair and restored parent, independently run `node node_modules/vitest/vitest.mjs run --bail=0 --reporter=json --outputFile="$out"` with each scope expanded to its tracked test files. Use one worker on Permtracker, two on Adaptive Learner and Knitwork. Use fresh output paths outside the checkout. Knitwork used its full suite and has no repair step.
2. For the candidate producer replace the scope with `--changed "$base" --passWithNoTests`. Record the checkout root, SHA and report digest. Normalize with `parseReport`. Compare only failures within the independent scope against the complete selected file list. Keep the original run required.
3. From the Git root run `supplement . --project "$project" --base "$base" --head "$head" --run --json`. For repeat add `--with-changed`. For reuse add `--compare-report "$out" --report-head "$head" --report-root "$producer_root"`. For current add `--reuse-checkout` in a disposable clean candidate checkout. A dependency symlink appeared untracked in an initial Adaptive Learner checkout and was rejected. The retry used an ignored dependency directory.

The first local comparison adds the same producer time once per arm and counts elapsed CLI time including Git, planning and Vitest. It excludes provisioning and queueing. These single observations include concurrent work. They compare against repeating native selection after a successful producer. The direct control covers different files. Do not infer savings against running it or extrapolate to hosted CI.

The first Permtracker checkout reuse was slower (10,326 vs 9,714 ms). To isolate the clone cost, run four more pairs per project with the same report, alternating which mode runs first, starting with a fresh clone. Each `checkout_pairs_ms` entry lists fresh and current CLI times in that order. Each run had to match the expected report receipt, remaining files and test result excluding elapsed time. The first paired Permtracker setup with individual package links produced no Vitest report and was excluded. Linking the original dependency directory resolved the setup failure.

Across these eight local pairs the current checkout was faster 8/8 times (67,950 → 43,263 ms total, 36.33% saved). Charging each side the original measured producer once per pair gives 280,938 → 256,251 ms (8.79% saved). These are modeled totals from two producers and sixteen consumers, not eight independent CI runs. Shallow history, shared installed packages and runner load can affect both timings. Next, compare disposable hosted jobs with actual supplemental files and independent installations.

## Independent snapshot controls

The [snapshot controls](snapshot-controls.json) form a separate sample. We looked back from upstream snapshot repairs, then checked both sides of the regression with the default Vitest suite. The other changes exercise planning on repositories with conventional snapshots. Keep this targeted sample separate from the consecutive window below.

| Change | Scope and result |
| --- | --- |
| [markdown-it-mdc](https://github.com/antfu/markdown-it-mdc/commit/af76cf609b10bdd77a4bebda57fc3b0b22a8888b) | A fixture failed after a URL edit. The changed run caught it. The [snapshot repair](https://github.com/antfu/markdown-it-mdc/commit/fb3c3d05ae9aab88c94e826e18f08803240d1ed9) passed. |
| [unplugin-vue-markdown](https://github.com/unplugin/unplugin-vue-markdown/commit/426fbe0f6627c0844f4fa5b9ee764b327bcbe95d) | The dependency migration changed snapshot formatting. The changed run caught both failing suites. The [updated snapshots](https://github.com/unplugin/unplugin-vue-markdown/commit/ce4f8ad45dd69cd4117c9483a71fb334bf9297df) passed. |
| mdit-vue | The constructor refactor and lint migration passed the full suite. |
| unplugin-icons | Only `test/idSvg.test.ts` was checked. The scoped changed run selected nothing and the independent control passed. |

All final full results reproduced. Neither regression establishes an upstream CI escape. There was no omitted failing file to recover. For the next sample, prioritize fixes to standalone data files with unchanged dependency manifests. Both regressions here also changed package.json.

Each index list references the row's normalized reports in order of baseline, full head, repeated full head, changed head, restored baseline and optional repaired revision. The verifier uses the production classifier. Initial failures remain in the ledger. The first unplugin-vue-markdown attempt ran Vitest 5.1.2 on both sides and failed even on the parent. Both mdit-vue attempts initially lacked the shared TypeScript config.

To replay trusted revisions in isolated, credential-free Linux checkouts, use Node 24.24.0, CI=true and separate dependencies installed with scripts disabled. For each step run `node node_modules/vitest/vitest.mjs run --reporter=json --outputFile="$out"` with fresh output outside the checkout. Add `--changed "$base" --passWithNoTests` only to the selected step. Apply any recorded scope to every step. Use `--maxWorkers=2 --bail=0` except for the older runner pair below. Use `parseReport` from [audit-result.ts](../../src/audit-result.ts) to normalize each result before comparing. These are harness versions without a guarantee of historical transitive dependency parity.

- markdown-it-mdc uses Vitest 4.1.11, Vite 8.4.2, markdown-it 14.1.1, @mdit-vue/plugin-component and plugin-frontmatter 3.0.2, markdown-it-task-checkbox 1.0.6, scule 1.3.0, prettier 3.9.10 and yaml 2.8.4.
- unplugin-vue-markdown uses Vitest 0.34.6 with `--threads=false` on the parent and restoration, then 1.2.2 with `--pool=forks --poolOptions.forks.singleFork` on head and repair. Match the corresponding Vite, Vue, markdown-it, @antfu/utils and @mdit-vue plugin versions in the two upstream lockfiles.
- mdit-vue uses Vitest 5.1.0, Vite 8.4.2, markdown-it 15.0.3, markdown-it-anchor 10.1.0, markdown-it-emoji 3.1.0, @vue/shared 3.5.45, gray-matter 4.0.3 and @meteorlxy/tsconfig 7.7.1.
- unplugin-icons uses the [selection harness](../selection/package-lock.json).

### Controlled shallow replays

[These synthetic commits](shallow-controls.json) exist only in disposable shallow clones. Starting at the recorded bases, change just `"hasID": true` to false in `test/__snapshots__/idSvg.test.ts.snap` for unplugin-icons and the first `hello vuepress` to `hello example` in `packages/plugin-sfc/tests/__snapshots__/sfc-plugin.spec.ts.snap` for mdit-vue. Use the same independent steps and scopes as above. The changed run already caught each failure. Neither counts as a natural miss.

Compare main at 56a562a (before) and the local fix (cb) using `supplement . --head "$synthetic" --base "$base" --auto-dirs --run --json` without a producer report. For reach, keep detached HEAD on the synthetic commit. For check, return to the base without any branch or tag pointing to the synthetic commit. Both builds agree in reach. In check, the original temporary clone failed before test execution. The fixed build reads the object from the local repository and reproduces the independent failure digest. The packaged selection smoke recreates this scenario without upstream dependencies.

### A dynamic fixture in unjs/mlly

[Recorded runs](mlly.json) cover one [natural lint edit](https://github.com/unjs/mlly/commit/20d8f95c93ae427ca024c7e7811ca85c6fe31f7a) and one controlled change from the same parent. Independent full runs passed on the natural change. Vitest selected nothing. This adds no natural failure denominator.

For the control only, replace `test/fixture/imports/mixed/index.js` with `module.exports = {};` and a newline. Keep that commit local, without a branch or tag, and return to the parent. Both independent full runs failed in `test/syntax.test.ts`. Native changed selection omitted that file. The static plan was empty for the natural fixture edit. An unfiltered base capture observed the fixture read through a helper at line 140. Replaying the reads caught the controlled failure. Count one recovered file out of one controlled omission. The single-file probe checks the same edit and adds no sample. The test name contains an absolute path, so compare failure IDs only within the same checkout and file sets across checkouts.

Use a disposable shallow checkout with both upstream commits, Node 24.24.0, Vitest 2.1.9, pathe 1.1.2, acorn 8.15.0, pkg-types 1.3.1 and ufo 1.5.4. Link [import-meta-resolve 4.1.0](https://github.com/wooorm/import-meta-resolve/tree/c0478902c641bebbb680017276f6e8427c252c01) separately into the dependency directory. The npm lock digest excludes that link. Limit Vitest forks and threads to one minimum and two maximum. Follow the independent steps above with `--minWorkers=1 --maxWorkers=2 --bail=0`. The initial harness expected a JSON report for an empty selection. The retry accepts only the exact successful empty notice for this Vitest version.

Run `capture . --run --out ../reads.json` on the clean parent. For each head, compare `audit-selection . --base "$base" --head "$head"` with `supplement . --base "$base" --head "$head" --reads ../reads.json --with-changed --run`. Also try `audit-selection . --base "$base" --probe test/fixture/imports/mixed/index.js --from "$synthetic"`. Before the fix, the commit audit stopped at checkout. The verifier reclassifies the stored observations without running upstream code.

Each timing pair records local wall milliseconds for a full Vitest run and changed selection plus supplement at the natural head. Alternate order, starting with full. Include fresh CLI processes, analysis, temporary checkouts and test execution. All four supplemental runs were slower. Full took 7,836 ms total, compared with 9,214 ms for the combined command and 11,635 ms including one unfiltered capture. A single host with concurrent work, warm dependencies and no queue cannot establish hosted savings. This measures runtime reads. No producer report was reused. Next compare the cost of adding capture to a required full run and measure larger suites with helper-based reads.

## Reuse costs

Run `python3 eval/vitest-history/costs.py` to check [the timing ledger](reuse-costs.json). All durations are milliseconds. A saving uses the sum of reference times as its denominator. For overhead versus direct execution, divide reuse time by direct time and subtract one.

The homepage numbers come from [PR 94](https://github.com/alloevil/codeblast/pull/94). The local rows contain scope, iteration, direct, producer, repeat consumer and reuse consumer. Add the same producer once to each consumer. Hosted rows contain the Actions run ID followed by repeat/reuse pairs for the test-phase sum, job sum and parallel span. Span runs from the earliest runner log to the last in an arm and excludes the initial queue. No hosted arm had eligible supplemental files.

The separate local follow-up compares the pinned builds in the ledger. With Node 24.24.0 on Linux, run each CLI as a fresh process with `supplement . --base "$base" --head "$head" --auto-dirs --json`. Alternate which build runs first. Each plan row contains reference and candidate wall times. Compare all JSON fields except `timing_ms`. All plans agreed. The largest gains were on changes without any matched readers. The unplugin-macros case is planning only. Timings include local machine contention and exclude provisioning and queueing.

For UnoCSS, each execution row contains direct, producer, candidate repeat, candidate reuse and reference reuse. Use Vitest 5.1.2 with the file scopes in `remaining`. Follow the partial producer commands in PR 94 with the producer and consumer at the same Git root. Vary order by rotating direct, repeat, reuse and reference reuse one position per iteration. Include CLI startup, scan, temporary checkout and test execution. The same passing producer report covers just the first file. Require both files to pass in the independent direct run and check the consumer's file list and combined pass count. The deliberately partial producer simulates a shard. It supplies no evidence of missed failures.

An initial UnoCSS pilot stopped when the direct runner wrote its JSON to a file instead of stdout. The completed pairs all specify explicit report files. Direct execution remained cheaper when the exact files were known. Next measure partial coverage on hosted runners with a shared producer before making any latency claim.

## Sampling and controls

The sample is fixed at the tips in [observations.json](observations.json). For each repository we took the first ten results of `git log --first-parent -10 --format=%H TIP -- src test` and compared each with its first parent. These are ten small libraries from two ecosystems. The sample includes prior pilot repositories, merged changes and test edits. It is neither a random sample nor a sample of ten new production monorepos. No Codeblast recommendation, failure or Vitest selection was required for admission.

At [a6848c1](https://github.com/alloevil/codeblast/commit/a6848c130e5dce3df01ebe5f469fae1b7443f58c) we ran the following in isolated Linux checkouts without credentials. Only replay trusted code. Install harness dependencies outside the checkout with install scripts disabled. Give the target its own node_modules link and retain both commits in its Git history.

```sh
node "$cli" audit-selection "$repo" --base "$parent" --head "$head" --timeout 45 --json
```

Every complete trial uses a fresh checkout per step. The order is parent full, head with Vitest --changed, head full twice and parent full again. The independent full runs supply the file denominator, including files neither selector recommended. No probes or edited expectations enter this panel. The scope is the default Vitest suite with the installed dependencies. Upstream build, lint, typecheck, CI matrices and platform coverage are outside this scope. Files with skipped assertions do not establish assertion-level coverage.

The JSON contains the Git pair, ordered attempts and normalized reports. Each run key is the first 16 hex characters of SHA-256 over compact JSON. Identical runs share a key to save space. Each attempt stores those keys in step order. Missing steps reflect aborted setup or a failing baseline. Profile lock hashes refer to installed node_modules/.package-lock.json, not an assertion of historical lockfile parity.

## Results

| Repository | Initial conclusive | Conclusive after retries |
| --- | ---: | ---: |
| unjs/defu | 9 | 9 |
| unjs/scule | 10 | 10 |
| antfu/utils | 9 | 9 |
| unjs/pathe | 1 | 9 |
| unjs/cookie-es | 10 | 10 |
| unjs/perfect-debounce | 7 | 7 |
| unjs/destr | 4 | 10 |
| antfu/strip-literal | 6 | 6 |
| unjs/ohash | 0 | 10 |
| unjs/ufo | 10 | 10 |

Initial runs yielded 66 conclusive pairs out of 100. All 69 pairs that reached the second full head run reproduced the first full result, including a failure that also occurred on the restored parent. Three complete trials were inconclusive and 31 aborted at baseline. The expanded count uses the first conclusive attempt per pair in recorded order, including changed environments. The 60 retries never increase the sample size. Keep the initial result separate. For example, the pathe retry of b52fcac failed on restore despite a passing initial trial.

Of 90 conclusive pairs after retries, 89 had no failing file. In [destr a33a2e1](https://github.com/unjs/destr/commit/a33a2e1910d73fe0eec6248eb415b202aaf267c2), new Node 20 error expectations failed on Node 18. The changed run also failed in that file with the same failure digest. This is a runtime-specific control, not an upstream defect claim. Changed selection included 285 of 374 file occurrences. None of the 89 unselected occurrences was a confirmed failing file. Natural omission recovery is undefined. There was no supplemental recovery trial to count.

Ten pairs remained inconclusive. Four changed the test file inventory, three perfect-debounce cases failed baseline or restoration and three older strip-literal cases retained failing baselines. Prioritize pre-merge changes with independent red jobs and non-imported inputs in the next cohort. Report that failure-enriched set separately from this history window.

## Reproduction notes

The initial harness used Node 24.24.0 and Vitest 4.1.11. Start from eval/vitest-panel at the pinned Codeblast commit and add js-tokens 10.0.0, in-range 3.0.0, time-span 5.1.0, p-limit 7.1.1 and throttle-debounce 5.0.0. The following diagnostic profiles were applied to all ten pairs in their respective repositories. They change the environment and cannot justify a universal success rate.

- pathe added zeptomatch 2.1.0 for older revisions.
- destr used Vitest 3.2.6. The first retry had no local hostname mapping and produced no JSON. Repeating with localhost mapped to loopback exposed older Node error text expectations. We retained both attempts and retried on Node 18.20.8.
- strip-literal added acorn 8.15.0. Older snapshots remained incompatible. No snapshots were updated.
- ohash imports its own compiled crypto export. The initial source-only baselines failed. In each fresh checkout before each Vitest invocation, run the command below with esbuild 0.28.2. Only the ignored output is built. The same five Vitest steps and production parseReport and classify functions were used by a separate harness. Run Vitest via Node with JSON output, no filters except --changed on the selected step.

```sh
node_modules/.bin/esbuild src/crypto/node/index.ts --format=esm --platform=node --outfile=dist/crypto/node/index.mjs
```

## Hosted timing, separate from the history panel

[GitHub Actions run 49175829540](https://github.com/alloevil/codeblast/actions/runs/49175829540) ran alerts, mdc and hookable in parallel. [panel.json](panel.json) records each job ID, first and last runner log timestamps and selected PANEL fields. The verifier truncates each timestamp to milliseconds. The phase includes the tool when used. The job sum includes setup. The span runs from the first job log to the last across each strategy. None includes time waiting for a runner. The span is a proxy for the three parallel tasks, not separate workflow latency.

| Strategy | Phase sum (ms) | Job sum (ms) | Parallel span (ms) |
| --- | ---: | ---: | ---: |
| Full | 1798 | 26585 | 15956 |
| Repeat | 4971 | 36236 | 14193 |
| Reuse | 2794 | 36420 | 15556 |

Compared with repeat, reuse saved 43.79% of the phase sum but cost 0.51% more total job time and 9.60% more elapsed span. No sample had eligible supplemental files. This single matrix only measures avoiding a duplicate changed run. Full has different coverage. Runner variation, including a slow full job, makes the span unsuitable as a general speed estimate. Next compare repeated pairs sharing the same partially covering producer report.

### Outside the original window

[Follow-up reports](followup.json) include the most recent source edits at the inspected [nanotar tip](https://github.com/unjs/nanotar/tree/c70386b), covering native TypeScript imports and typed array declarations. The [pathe UNC fix](https://github.com/unjs/pathe/commit/b52fcacc59717a1e4a8783d4bbfae7fa81b4db07) is a recheck of a prior inconsistent restore. It adds no new case. The parent restored successfully this time. The inactive pathe count includes pending and todo assertions. Neither project supplied an omitted failure.

To reproduce these Vitest-only observations, use the Node and Vitest versions from the Knitwork control above with GNU tar available. In an isolated disposable checkout run the parent suite, candidate suite twice, candidate changed selection and restored parent suite in that order. Use the same commands as the historical omissions section with no file filters and two workers. Verify the normalized records with `bun eval/vitest-history/check.ts`. This does not check upstream type or packaging jobs.

### Vitest Action producer controls

[Normalized reports](producer.json) keep the independent test runs separate from CI setup timings. Use the parent full, candidate full twice, candidate changed and restored parent sequence above. Use tracked revisions in isolated workspaces, install without lifecycle scripts and set CI=true. The stage field identifies the Node runtime that prepared and projected a passing report locally. It does not indicate a hosted artifact transfer.

- For date-fns use Node 24.24.0 and Vitest and @vitest/browser-playwright 5.1.2 with TZ=UTC. Link the repository's dev, tz and utc workspaces. From pkgs/core run the main project with the absolute paths matching src/endOf*/test.ts. Vitest substring matching also included eachWeekendOfMonth and eachWeekendOfYear. Keep the entire returned inventory as the scope. The first unlinked dev config caused a baseline transform error before assertions. A dependency directory symlink was also untracked in the initial setup. Use an installed directory instead. This trial excludes Temporal, browser and unrelated suites.
- For errx take the last two source changes at the inspected [tip](https://github.com/unjs/errx/tree/66d82418dcb31a296158b572cca72392cd4c4f6e). Use the default Vitest suite with the same Node and Vitest as date-fns. Only the latest change exercised report staging.
- For uncrypto the same modern runtime failed on the parent because the polyfill writes a getter-only global. The recorded retry uses Node 18.20.8 and Vitest 0.32.0 with `--threads=false` instead of worker and bail flags on both revisions. This is a historical Vitest control only. Do not run the Action with that older Node version.

These controls have no failing file omitted by native selection. Passing files outside the changed set do not count as missed failures. Recompute classification with `bun eval/vitest-history/check.ts`.

### Vitest Action consumer controls

Recompute [the consumer trials](consumer.json) with `bun eval/vitest-history/check.ts`. These targeted historical changes are outside the original panel. Use the default complete Vitest suites of [unctx](https://github.com/unjs/unctx) and [uqr](https://github.com/unjs/uqr) in disposable offline checkouts with CI=true. Use Node 24.24.0, Vitest 4.1.11 and for unctx also jiti 2.7.0, magic-string 1.2.1, oxc-parser 0.146.0 and unplugin 3.3.0. These are common test dependencies across revisions, not upstream lockfile replays. Install with lifecycle scripts disabled. Run parent, head twice, head with `--changed <parent> --passWithNoTests` and restored parent, using `vitest run --bail=0 --maxWorkers=2 --reporter=json --outputFile=<outside-checkout>`. Normalize each report with parseReport and the observed exit code. All natural heads passed. There is no natural miss denominator here.

For the separate controlled mutation start at [the SVG change](https://github.com/unjs/uqr/commit/1b15e012d88e651a8a257a23ad7d51ceb8268879). Restore only test/output/out1.svg from its parent and append one newline to test/hooks.test.ts. Commit locally and run the same controls. The changed job passes the hooks test while both full runs fail the SVG assertion. The supplemental failure digest must agree with the independent runs.

Cost samples are local elapsed milliseconds with alternating order, starting with the baseline. Dependencies are preinstalled and the npm cache is warm. The pairs compare direct full runs against local Action steps including prepare and changed Vitest, then stage and private install, then comparison, supplemental execution and cleanup. Use source local, run mode, auto-dirs and the default fresh checkout. The CLI series separately records [changed producer, supplement with --with-changed, supplement with --compare-report and --report-head]. Use the Node source entry point with --run --auto-dirs --json and the parent as base. Include the same producer cost on both sides. CLI timings include process startup and checkout but exclude Action staging and installation. Both series repeat one mutation and contribute no additional cases. Hosted workflow timings belong to the PR.

### Imported directory roots

Recheck [the normalized trials](imported-roots.json) with `bun eval/vitest-history/check.ts`. Use Node 24.24.0 on Linux, CI=true, clean disposable checkouts, no credentials, offline execution and dependencies provisioned with lifecycle scripts disabled. Run the independent scope on the parent, candidate twice and restored parent. For native selection replace the file arguments with `--changed <parent> --passWithNoTests`. Use the JSON reporter, separate output files outside the repository, --bail=0 and --maxWorkers=2. Normalize with parseReport.

- [tamingTheElements](https://github.com/hchan/tamingTheElements/commit/f4fe2651761bec940006ceed81b87c41209370bb) moved a Markdown file. The [later repair](https://github.com/hchan/tamingTheElements/commit/f360da86a4496106649c4459372e160322d6a49b) repointed stale links. This is a repair-selected regression. With Vitest and @vitest/browser-playwright 5.1.2, idb 8.0.4 and valibot 1.5.0, run the repo project on tests/repo/ideas-links.test.ts and tests/repo/hard-target-avoidance.test.ts, including on the repair. The first environment lacked valibot and failed during collection. After provisioning it, native selection across the repo project passed but omitted the failing link check.
- For this case plan with `node dist/bin.js supplement <repo> --base <parent> --head <candidate> --auto-dirs --compare-report <native-json> --report-head <candidate> --json`. The prior plan at 5cfa3a4 used --auto-dirs without subtraction. Native coverage had no intersection with either plan. The measured harness ran only remaining paths inside the independent scope with the same Vitest options. Other candidates include operational scripts outside the reviewed scope. The counts do not establish their outcomes. These are scoped planner results, not a full --run or a claim about the entire repository.
- Local samples use elapsed milliseconds and an existing checkout. After a shared producer, alternate direct scope, repeat selection plus planning and scoped supplement, and reuse plus planning and scoped supplement, reversing order on alternate rounds. Include the producer in both selection strategies. Every scoped supplement had the same failure digest. Installation, checkout and artifact transfer are excluded.
- [refs](https://github.com/verifiably/refs/commit/f26562b736b7faffedb5ce4f78de8737738c989a) is a separate natural passing control. Use the complete ts suite, --minWorkers=1, Vitest 2.1.9 and the npm locks at refs 274c5c5 and [nodes](https://github.com/verifiably/nodes/tree/527a271721995f55b2311ac4957c09f4f1f3204e). Link .siblings/nodes, build nodes/ts with its tsconfig.build.json and copy registry/ into ts/data/ on each checkout. Exclude the sibling link locally before moving between revisions. An initial baseline was restarted because that link appeared untracked. The shared loadFixture function remains outside the static constant pattern. No natural failure was observed here.

### Imported fixture readers

Recompute [the trial classifications and elapsed totals](fixture-readers.json) with `bun eval/vitest-history/check.ts`. Use offline disposable workspaces, CI=true and Node 24.24.0. Keep JSON reports outside the checkout and use the observed exit codes with parseReport.

- For [tinyspy](https://github.com/tinylibs/tinyspy), use the logged historical commits and parents. Rebuild each revision with esbuild 0.25.12 using `src/index.ts --bundle --format=esm --platform=node --target=es2018 --outfile=dist/index.js`. Verify the package resolves to the local bundle. Run all three test files with Vitest 3.1.1, happy-dom 14.11.0, --no-isolate, --bail=0 and one worker. Run parent, head twice, head with --changed against parent and --passWithNoTests, and restored parent. This exercises runtime tests without the upstream packaging and declaration build.
- For the separate [refs](https://github.com/verifiably/refs) mutation use the imported roots setup above. On 56a4d10 restore only fixtures/parse.json from f26562b and append a newline to ts/tests/boundary.test.ts. Commit locally. Keep the parent registry in ts/data/. Independently run all nine test files before, during and after the mutation. The previous b29074a plan with the passing changed report was empty.
- Time the original changed producer. Alternate full, repeated producer plus consumer, and consumer with the original report, reversing order each round. Run `node dist/bin.js supplement <repo> --project ts --base <parent> --auto-dirs --run --compare-report <json> --report-head <sha> --reuse-checkout --json` in a trusted disposable environment. Check each failure digest against the full run. Sum the producer once per strategy per round. Milliseconds include process startup, Git, planning, validation and tests. Exclude installation, preparation of shared registry data and hosted transfers.
- Omit --reuse-checkout for the negative control. Its isolated clone lacks ignored ts/data/ and cannot collect the test. That failure does not reproduce the assertion failure and receives no credit. Keep normal upstream checks required.

### Failure identity controls

Replay [failure-evidence.json](failure-evidence.json) with `bun eval/vitest-history/check.ts`. Use Node 24.24.0, Vitest 2.1.9, the npm locks and sibling setup in the refs control above. In clean disposable workspaces run the parent, head twice, head with `--changed <parent> --passWithNoTests`, then parent. From ts/ use `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 --bail=0 --reporter=json --outputFile=<absolute-path>`. Normalize using the project directory and observed exit.

- [nodes](https://github.com/verifiably/nodes/commit/c2a010bbc3b7c8362b694f33f0981a99e5e53608) uses only the frontmatter, ids and node test files listed in the ledger on every invocation. The scope excludes operational tests. No failure reproduced.
- [refs](https://github.com/verifiably/refs/commit/ab230a64848165c05601f95a23417b38fe7032d0) uses the full TypeScript suite. Refresh ts/data/ from registry/ on every checkout. The test inventory changed. Neither natural case supplies a missed failure.
- Repeat the previous parse transplant and alternating cost protocol. Compare each supplemental run as the selected arm against the original independent full runs. This diagnoses failure identity separately from native selection. The prepared runs matched the same failed tests. The fresh clone failed in the same file without failed tests. Do not pool this replay with the earlier transplant. Timings are local wall time including the producer and CLI, excluding provisioning and hosted transfers. The supplemental path runs fewer tests than the full suite. Keep full checks.
- Next, seek an upstream regression with stable test inventory and an independent fix. Matching test names alone cannot distinguish different exceptions inside a single test.

### Repository-relative inputs for a workspace test

[Offline evidence](repo-roots.json) includes a targeted natural omission and passing controls. Run `bun eval/vitest-history/check.ts` to replay the classifier, the directory matcher and the local cost totals. Keep this repair-selected sample separate from the consecutive history panel.

- [es-toolkit change](https://github.com/toss/es-toolkit/commit/6b053cf54796b40b0d18525738c6d3e72857e3fa) changed curry implementation code. A benchmark builds an import string for esbuild. Vitest changed selection ran no files in the specified scope and automatic planning returned `no-match`. Both scoped runs failed the same inline bundle-size assertion. The [repair](https://github.com/toss/es-toolkit/commit/f54c00804ee0dbf4c2565bbc50d139edf0f1084f) changed the expected size. Its immediate parent still failed. This is a local reproduction of a selection omission. Upstream has a dedicated bundle-size workflow.
- [es-toolkit negate change](https://github.com/toss/es-toolkit/commit/f85cb30c3a3b249b39afcb5343a15a1f3151f87a) used the same scope and frozen rule. The independent control passed. The broad directory still triggered an extra passing curry benchmark. Keep this cost separate from detections.
- [tinybench change](https://github.com/tinylibs/tinybench/commit/7666eb56f717e62a21e93678e7c1aa45e4da1255) added tests for synchronous setup and teardown. The independent scope passed. It adds no failing file to the denominator.

In disposable offline checkouts with CI=true and Node 24.24.0, run the parent, head twice, changed head and restored parent. Use `node node_modules/vitest/vitest.mjs run <filters> --maxWorkers=2 --bail=0 --reporter=json --outputFile=<absolute-file>` with `--changed <parent> --passWithNoTests` only for selection. Fix the filters across all runs. Install pinned packages with scripts disabled before isolation.

- From es-toolkit's benchmarks directory use Vitest 4.1.10, esbuild 0.28.0, lodash-es 4.18.1 and `bundle-size/{clone,cloneDeep,curry}.spec.ts` expanded into separate arguments. Expose Vitest to the root config and link the workspace as `node_modules/es-toolkit` at the repository root. An initial run lacked root Vitest resolution. A link inside benchmarks made discovery count each suite twice. Discard both setups. Check unique paths and repeat the same scope at the repair and its parent.
- From tinybench's root use Vitest 5.1.2 and `test/setup-and-teardown-sync.test.ts test/run-sync-hook-rejection.test.ts`.

At the es-toolkit head run `supplement <repo> --project benchmarks --base <parent> --head <head> --auto-dirs --compare-report <changed-json> --report-head <head> --json --run --reuse-checkout` without a rule and again with `--rules <file>`. Write the ledger's rules array as compact JSON followed by a newline. The reviewed mapping was chosen after seeing the failure and recovers its digest. Automatic selection alone still misses it.

Each local timing row starts with a fresh changed run (`producer`). Alternate the order of direct scoped testing (`full`), rerunning changed plus consuming its report (`repeat`) and consuming the first report (`reuse`). Charge the producer to both consumer strategies. Timings include command startup, report I/O, planning and tests on prepared checkouts. Direct testing was faster in aggregate. Hosted scheduling, artifact transfer and installation are unmeasured. Next, evaluate rules fixed before examining held-out failures.

### Reader planning and a stale file snapshot

Replay [reader-planning.json](reader-planning.json) with `bun eval/vitest-history/check.ts`. This panel uses Node 24.24.0, Linux and Vitest 5.1.2 from eval/selection. It tests runtime suites under a common runner. It does not establish compatibility with every upstream lock or measure their complete CI.

- For [knitwork](https://github.com/unjs/knitwork) and [confbox](https://github.com/unjs/confbox) run the default Vitest suite from each recorded parent, head twice, changed head and restored parent. Use `node node_modules/vitest/vitest.mjs run --maxWorkers=2 --bail=0 --reporter=json --outputFile=<absolute-path>` with `--changed <parent> --passWithNoTests` added only for selection. For confbox use detect-indent 7.0.2, ini 7.0.0, js-yaml 5.5.0, json5 2.2.3, smol-toml 1.9.1 and strip-json-comments 5.0.3. The changed runs selected every file. No natural missed-file denominator.
- For the separate [rou3](https://github.com/h3js/rou3/commit/0f437bc267b1098caa0e097ebf74c48cc73d76aa) control install oxfmt 0.68.0. From the linked commit restore only test/.snapshot/compiled-all.mjs from cccc995cbd2a56a163b16de9c162f16306c18678 and append a newline to test/compiler.test.ts. Commit locally. Repeat the protocol above with test/compiler.test.ts and test/find-all.test.ts as positional filters throughout. Pass the successful changed JSON to `supplement` with the mutation head, parent, `--run --reuse-checkout --json` in a disposable checkout. Compare failed test identities. This is an artificial stale snapshot.
- Time the built CLI from b5c3031 and this change in alternating order. Run `node dist/bin.js supplement <repo> --base <base> --head <head> --auto-dirs --compare-report <json> --report-head <head> --run --json`. The costs keys radix and knit identify rou3 and knitwork. Use the unmodified rou3 head and the [previous changed report scope](https://github.com/alloevil/codeblast/pull/107) for radix. The recorded pairs include process startup, Git, validation and planning. Compare entire receipts excluding timing_ms. Reuse the same report across each comparison. Neither arm launches tests, so the CLI times alone do not measure CI savings. Retain slow samples and report medians.

### Escaped fixture names

Recheck [escaped-fixtures.json](escaped-fixtures.json) with `bun eval/vitest-history/check.ts`. Use the reader planning protocol above with the same common runtime and the following positional filters throughout. These are scoped runtime checks. Neither natural project supplied a failing test in the prepared environment.

- [hookable](https://github.com/unjs/hookable/commit/66a8adf0e5da259f92346b39830a3a8e8f98c55b) uses test/hookable.test.ts and test/debuger.test.ts. This is a different revision from the hosted timing panel.
- [magicast](https://github.com/unjs/magicast) uses test/{array,imports,format,object}.test.ts. Install @babel/parser and @babel/types 7.29.8, prettier 3.9.6 and source-map-js 1.2.1. Both initial parents failed collection without the upstream source-map alias for source-map-js. Restore the alias from pnpm-lock.yaml before retrying both sides. Exclude those setup failures from discovery metrics.
- The separate [refs](https://github.com/verifiably/refs/commit/56a4d104891a60df9a12fc713b0aef876a69b13d) control starts at the linked revision. Use the earlier sibling setup, refresh ts/data/ from registry/ and run the entire ts suite with Vitest 2.1.9 and --minWorkers=1 --maxWorkers=2. Commit a spelling-only change in ts/tests/verdicts.test.ts from `"registry.verdicts.json"` to `"registry\x2everdicts.json"` as the local base. For the local head, flip only the first `["", false]` in fixtures/registry.verdicts.json to true and append a newline to ts/tests/boundary.test.ts. Both hashes are local. Run the same parent, head twice, changed, restored protocol as above.
- In a disposable prepared checkout at the local head compare 2ac8409 and this change with `supplement <repo> --project ts --auto-dirs --base <local-base> --compare-report <changed-json> --report-head <local-head> --run --reuse-checkout --json`. Check the failure identity against the independent full runs. Count the edited oracle once as a controlled mutation.

### Exact repository inputs

Run `bun eval/vitest-history/check.ts` to replay [the input rules and normalized reports](exact-inputs.json). This targeted comparison asks whether naming individual files avoids unrelated bundle tests. The rules are manual. No new automatic discovery or general speedup is claimed.

- Reuse the es-toolkit checkout protocol above. [Curry](https://github.com/toss/es-toolkit/commit/6b053cf54796b40b0d18525738c6d3e72857e3fa) and [negate](https://github.com/toss/es-toolkit/commit/f85cb30c3a3b249b39afcb5343a15a1f3151f87a) were already known when the mapping was written. Do not add them to historical totals again. Keep the mapping fixed for [before/after](https://github.com/toss/es-toolkit/commit/c6e9b7c5f44d6584a15b693169772e709b123bfa) and [throttle](https://github.com/toss/es-toolkit/commit/d9ff20c17ee4e9d66f9bc95a6062f871a59e0d19). The latter changed other benchmarks outside the clone, cloneDeep and curry scope. Neither additional scoped control failed. Both rules rediscovered the known failed assertion. Only the directory rule ran curry for all the passing controls.
- For [pkg-types](https://github.com/unjs/pkg-types), install Vitest 5.0.5, confbox 0.3.1, exsolve 1.1.3, pathe 2.0.3 and expect-type 1.4.0 with scripts disabled. Run the default suite from the root. Both initial parents had JSONC and Deno workspace failures. Preserve them as inconclusive. For separate post hoc trials, add `-t '^resolveLockfile '` for [upm](https://github.com/unjs/pkg-types/commit/4d21020dbee5b31cede9745f2ee7590bad781055) or `-t '^[.]git/config '` for [gitconfig](https://github.com/unjs/pkg-types/commit/884ce9a0693876eba26eab125613e6b1f69fe8b6) at every step. Skips are outside the filtered scope. These passing trials cannot measure miss recovery.

Use Node 24.24.0, CI=true, trusted offline checkouts, and the parent, head twice, changed head and restored parent sequence above. Record the full Git diff with `git diff --name-only --no-renames`. For each es-toolkit head serialize each rules array as compact JSON with a final LF. Use the same supplement command as the repository-relative comparison with the appropriate rules file. Keep the producer and consumer on the same disposable checkout.

Each timing batch alternates the following order and its reverse after producing a fresh changed report. Direct runs the full scope, broad consumes that report with the directory rule, repeat regenerates the report before consuming it with the exact rule, and exact uses the original report with the exact rule. Add producer time once to each consumer strategy. Include process startup, report I/O and planning. Exclude provisioning, hosted scheduling and artifact transfer. The first batch overlapped local smoke tests (`concurrentTiming`). Use the separate `timing` batch for comparison. The exact rule saved time across this panel but cost more than direct scoped testing on the failure itself. Keep full checks for unmapped inputs and validate new paths before relying on a fixed list.

## Source tests next to package verification

[jsonrepair](https://github.com/josdejong/jsonrepair/tree/f213160ce73e2b5488c022df9e54347e1acc2c83) runs `test:it` against `src` and `build:validate` against `test-lib`. [Scoped controls](scoped-controls.json) retain the original inconclusive default baseline at the parent of the last case. Both package files failed in the unbuilt tree. Do not attribute those failures to the patch.

Reproduce only in a disposable, offline, credential-free environment with trusted dependencies. Use the recorded Node and Vitest versions. The shared install was Vitest with scripts disabled, without a package build. For each recorded parent and child, use the same installation on both sides.

* Pass the tracked source test files from `git ls-files 'src/*test.ts'` as repeated `--test` arguments to `audit-selection . --base "$base" --head "$head" --json`. The audit wall includes disposable checkouts. The files are stable across these revisions.
* Independently run `node node_modules/vitest/vitest.mjs run src --bail=0 --reporter=json --outputFile="$outside"` on the base, the head with `--changed "$base"`, the head twice without selection, then the base again. Use distinct output files. The directory control is independent of Codeblast's file filters. Compare each `parseReport` result with the corresponding audit phase. The independent digest covers the normalized runs in this order as a compact JSON array. Timings exclude checkout for these direct invocations. The offline check verifies agreement, not raw report provenance.
* All source controls passed. The observed failing-file denominator is empty. The missed fixture read in `eval/selection-smoke.mjs` is a separate controlled change. Neither that fixture nor the package setup failures count as historical omissions.

For cost pairs, use a clean detached checkout of each head. Produce the changed report above. Compare repeating that producer and consuming its new report with consuming the existing report. Both consumers run `codeblast supplement . --base "$base" --head "$head" --rules "$rules" --report-head "$head" --compare-report "$report" --run --reuse-checkout --json`. The explicit rule `[{"test":"src/index.test.ts","repoRoots":["src"]}]` measures overlap by design. Every receipt was covered with no execution. Check direct, repeat and reuse in that order, then reverse the order after a fresh producer. The direct comparator is the entire source job.

Sum producer plus repeat against producer plus reuse, including startup, report I/O and Codeblast wall time. The verifier prints totals in milliseconds for the initial batch overlapping local smoke work and the separate rerun. Reuse saved time against a redundant run but cost more than running the source job directly in both batches. These local timings exclude installation, CI queueing and artifact transfer. They do not estimate hosted CI savings. Next, look for a stable source inventory with a naturally failing child and a separate packaging job.

## Selection timing against independent controls

[std-env observations](timing-budget.json) cover the latest consecutive source changes through [the Copilot alias revision](https://github.com/unjs/std-env/commit/bafddbc5eddeb8cba5f5f56d0a96384ad596cc9b). Use only the tracked agents and index tests. The bundle test builds distribution files and lies outside this scope, as do coverage and lint. Use the recorded Node and Vitest versions with a shared offline dependency install in a disposable environment with no credentials.

* At each recorded pair independently run `node node_modules/vitest/vitest.mjs run test/agents test/index --bail=0 --reporter=json --outputFile="$outside"` at the parent, the head with `--changed "$base"`, the head twice without selection and the restored parent. Compare the normalized reports with the audit as in the jsonrepair protocol above. All controls passed. There are no historical failing files to measure detection against.
* In a clean detached head checkout use the same cost protocol as jsonrepair. Declare `[{"test":"test/agents.test.ts","repoFiles":["src/agents.ts"]},{"test":"test/index.test.ts","repoFiles":["src/index.ts"]}]`. Each consumer had the matching test in overlap and ran nothing. Measure wall time from process start through exit, including report I/O. Compare the normalized direct and producer outputs with the respective full and selected controls. Each pair shares the producer. Add it to repeat and reuse, never to direct.
* Run `audit-selection . --base "$base" --head "$head" --test test/agents.test.ts --test test/index.test.ts --timing --overhead-ms "$first_consumer_ms" --json`. The supplied cost is the first pair's reuse consumer alone. The independent second pair checks the sign of the estimate. The ranges were negative and the second pairs all favored direct execution. Their exact differences need not fall within the range. The audit process wall is stored separately as `wall`.
* The offline verifier recomputes totals and checks digests. This small local sample deliberately measures overlap. It excludes installation, queues and remote transport. Repeating changed tests cost more than reuse, but direct source controls were cheaper throughout. Next, test a costlier suite with partial overlap and add transfer and supplemental execution costs before drawing conclusions.

## Partial reuse in a named Vitest project

[Remeda](https://github.com/remeda/remeda/tree/b7d47c0acee6a7ae55f1e2312d275e50a0612e73/packages/remeda) separates runtime tests, type checks, property tests and package sizing. [The ledger](named-project.json) records natural parent/child ranges. Run `bun test test/named-project.test.ts` to reconcile controls, file sets, CLI phase costs and wall totals offline. The verifier cannot authenticate the original reports.

* Use disposable clean checkouts, no credentials, blocked external networking and the recorded Node version. Provision Vitest 5.0.5 and vite-tsconfig-paths 6.1.1 at the repository root with installation scripts disabled. Vite warned about the unrelated docs tsconfig during discovery. From `packages/remeda`, compare `vitest list --filesOnly --changed "$base" --json` with and without `--project runtime` at b7d47c0. The extra type and property files are static candidates only.
* For each range use `node ../../node_modules/vitest/vitest.mjs run --project runtime --bail=0 --reporter=json --outputFile="$outside"` at the parent, at the child with `--changed "$base"`, twice at the child without selection, then at the restored parent. Match every non-selected inventory to `git ls-files 'packages/remeda/src/*test.ts'` from the root. Normalize with `parseReport`. The inventory digest covers the compact JSON array of sorted package-relative paths. The one todo in each full run is excluded from passing counts. No control failed, so there is no natural omission denominator.
* Use the ledger's rules array as an external JSON file. The declared object-utility group deliberately creates partial overlap when prop changes. These are workload choices, not discovered dependency edges or missed failures. Run the changed producer as above, then time `supplement . --base "$base" --head "$head" --project packages/remeda --vitest-project runtime --rules "$rules" --run --json` from the root. For repeat append `--with-changed`. For reuse append `--compare-report "$copy" --report-head "$head" --report-project runtime`. Use fresh checkouts by default. Alternate repeat, reuse, direct and the reverse order after a fresh producer. Direct runs the entire runtime project. Verify selected and direct normalized results and compare supplemental files and passing counts with the corresponding control subset.
* Sum the shared producer plus each CLI wall, including startup, cloning and supplemental Vitest. Only reuse pays for a local report copy (`copy_us` in microseconds). Compare each against direct without adding a producer to direct. The four pairs favored reuse over repeating selection but favored direct over both. The totals exclude dependency setup, queueing and remote transfer. The cost series predates the extra check for conflicting optional project labels. The runner emitted no such labels. Do not extrapolate to hosted CI.
* Follow up on suites with expensive independent tests. Here a small changed inventory still took nearly as long as the full runtime project. Investigate startup and dependency discovery separately before selecting a default.
