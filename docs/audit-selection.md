# Can your incremental run miss a failing test?

Use the preview CLI on a trusted Git checkout with Vitest installed at its root. Keep the full suite enabled. Start with the fixture to see what evidence a counterexample needs.

```sh
codeblast audit-selection --demo --case runtime-file
codeblast audit-selection --discover --limit 3 --json > audit.json
codeblast audit-selection --probe test/fixtures/example.txt
codeblast audit-selection --probe src/parser.ts --from HEAD~1
codeblast audit-selection --base "$(git merge-base origin/main HEAD)" --head HEAD --runner vitest --strategy changed --json
```

Pass the repository root immediately after the subcommand when running from another directory. For a source checkout of codeblast, run `bun install --frozen-lockfile && bun run build`, then `npm ci --prefix eval/selection --ignore-scripts` and `node dist/bin.js audit-selection eval/selection --demo --case runtime-file`. A reported miss deliberately exits with status 1.

## Choose an experiment

* **Demo** uses a small temporary Git repository and the target's installed Vitest. The cases cover imports, file reads, globs and controls. Run `--help` to list them.
* **Discover** reads tracked JS/TS test files at the base commit. It looks for literal arguments to `toMatchFileSnapshot` relative to the test file, and `readFileSync` or `readFile` relative to the project root. It also recognizes the conventional external snapshot path described below. Each unique regular file becomes a separate deletion experiment with a source line. These are hints. Aliases, computed names, helpers, nonstandard test paths and custom resolution can defeat discovery. Start with a small limit.
* **Probe** deletes a single tracked regular file, or replaces it with the version at `--from`. Set `--base` to choose the starting commit. A probe is a simulated regression. Check whether the change makes sense in your project.
* **Commits** compares an ancestor with its descendant. Only committed content is included. The same dependencies must work at both commits.
* **Optional plan** adds `--selection plan.json` to a probe or commit audit. Supply a JSON array of repo-relative test paths. For commits, the complete `check-change --json` output for the exact same range is also accepted if free of warnings and blind spots. This compares file membership against full-run failures. Only Vitest's changed strategy actually runs as the selector.

Each attempt uses fresh local checkouts in order. Run the base suite, run Vitest with `--changed <base>` on the edit, run the full edited suite twice, then run the base suite again. The last run is a fresh control. Failure digests include file and failed test names where available. Collection failures have only file identity. Repeated results reduce flakiness without establishing causality.

### Audit an explicit file scope

When the project separates source tests from checks against a built package, use the source job's inventory at both revisions.

```sh
codeblast audit-selection . --base origin/main --head HEAD \
  --test src/parser.test.ts --test src/format.test.ts --json
```

This opt-in applies to commit audits only. Supply literal Git paths with forward slashes, each a regular file in both commits. A supplied selection must stay within this list. Vitest receives the same file filters and `--bail=0` on every invocation. The changed run may select a subset, including none if the runner provides valid empty evidence. Every other run must report exactly the requested files. Unexpected files, missing controls and files without active tests make the audit inconclusive. Vitest may execute additional substring matches before the report is checked.

The JSON field `test_scope` lists the sorted, unique paths. In this mode `runs.full` and every verdict refer only to those files. Individual tests may still be skipped by project configuration. Keep the packaging job and normal suite enabled. Omit `--test` for the default project-wide audit.

### Audit a named Vitest project

`codeblast audit-selection . --base origin/main --vitest-project runtime --timing --json` runs the parent, changed selection, both head controls and restored parent with the same Vitest `--project` filter and bail disabled. Use this on trusted checkouts when a single file runs in multiple projects. For commit audits only, supply one simple name and optionally repeat `--test` to restrict the files further. The working directory stays at the repository root.

The JSON field `vitest_project` records the requested name. Vitest can omit project labels in JSON. A conflicting file label or duplicate file makes the audit inconclusive. Keep the runner configuration and dependencies compatible across revisions. Review changes to the named project's definition separately. A clean result applies only to this scope. Keep all other projects and required CI checks enabled.

### Measure selection headroom

On a trusted commit range, check whether a changed run leaves enough time to pay for reuse. Keep regular CI enabled. Timing adds no test invocations to the audit.

```sh
codeblast audit-selection . --base origin/main --head HEAD --timing --json
# EXTRA_MS is the separately measured incremental wall time in whole milliseconds.
codeblast audit-selection . --base origin/main --head HEAD --timing --overhead-ms "$EXTRA_MS"
```

After all phases complete, `results[].timing_ms.runner` measures each Vitest process from launch to close, including startup and report output. `audit` includes the sequence of disposable checkouts, executions, report parsing and trial cleanup. Initial CLI setup and final report rendering fall outside that interval. An aborted trial has no timing object. Clocks never participate in failure comparison.

For a clean trial with active selected tests, subtract the selected runner time and any supplied `overhead` from each of `full` and `repeat`. The smaller and larger differences appear as `headroom.min` and `headroom.max`. If both are negative, direct execution was cheaper under these assumptions. A range spanning zero is ambiguous. A positive range alone cannot establish safety or predict future savings.

Without `--overhead-ms`, the range is the remaining budget before extra costs. When supplying overhead, include extra work on the critical path such as artifact transfer, Codeblast startup and any supplementary tests. Exclude the selected producer already measured and shared steps. Do not charge the entire diagnostic audit to a normal job. Compare like scopes, including `--test` boundaries. This compares selection with direct execution. Avoiding a duplicate producer is a different comparison.

When headroom is available, `results[].timing_ms.comparison.overhead_limit_exclusive` is the faster head control minus selected runner time in milliseconds. Total extra cost must be strictly below this signed limit to beat both controls. A nonpositive limit rules out a win against both. The limit stays fixed when you supply overhead. Do not subtract it twice.

`comparison.outcome` is `direct-faster` when both controls cost less, even before supplying overhead if selection already loses. Otherwise omitted overhead gives `overhead-needed`. With explicit overhead (including zero), a strict win against both gives `selection-faster`, and any tie or split gives `mixed-or-tied`. This describes the observed sample only. Keep required checks and the correctness verdict independent of timing.

## Interpret the report

Live audits compare full test names and statuses within each file, including skipped tests and duplicate titles. Order can vary. The restored run must match the baseline, both full runs must agree, and each selected file must match its full counterpart. A mismatch makes the trial inconclusive and suppresses timing headroom. Tests may change between revisions. Generated titles that vary across runs can prevent a comparison. These checks use the original Vitest reports in memory and cannot be reconstructed from saved summary counts.

When Vitest supplies suite names and the individual test title, the audit
also compares those parts separately. A group called `api read` and nested
groups called `api` and `read` can otherwise produce the same full name.
Reports missing these fields on both sides only allow the less precise
full-name comparison. Identical titles cannot prove identical test bodies.

For each failed file, `failure_evidence` gives its project-relative `file` and the number of failed Vitest test entries (`failed_tests`). When positive, `digest` hashes the sorted file and full test name identities. Titles and error messages stay out of the receipt. Equal names cannot establish identical causes. A test can also fail outside an expectation.

If a scoped file fails before any active test, inspect the collection hint in `reason`. For module resolution errors, verify installed dependencies, aliases and generated imports in the disposable checkout. A local build can pass while a fresh checkout lacks ignored build outputs. The audit does not automatically run your build. Keep the result inconclusive until you can reproduce both revisions with matching prerequisites. A skipped file without a suite error still reports no active tests.

A file failure with no failed test entries makes the audit inconclusive, even when another file has failed tests. Check imports, setup and teardown. For selected files the failed test identities must agree with the full run. Older archived rows lack this per-file detail. When both reports predate the field, only file membership and, for equal failing sets, the aggregate digest can be compared.

| Verdict | Meaning | Next action |
|---|---|---|
| missed | Changed run exited successfully and omitted a consistently failing file | Re-run with the named probe, then widen selection |
| partial | Changed run failed but omitted another failing file | Inspect the missing files |
| detected | All observed failing files were selected and failed | Retain the case as a control |
| no-failure | Full suite showed no failure | Find a stronger probe |
| inconclusive | Broken baseline, changing test file inventory, timeout, invalid output or disagreement | Fix setup or stabilize tests and retry |

JSON contains the Node and Vitest versions, resolved refs, strategy, mode, available dependency fingerprints, planned count, verdict counts, results and exit code. Per-case results give the edited files, discovery reference when available, runs, reason, omitted files and optional manifest omissions. The lockfile fingerprint describes the invoking target checkout. It does not prove dependency parity. Setup failures may return only schema version, exit and error. Compare planned count against returned results after an interruption.

Exit 0 means no omission observed. Exit 1 means an omission in the selection or supplied plan. Exit 2 takes precedence for invalid or inconclusive runs. Inspect every result. Never use a clean audit to justify skipping full checks.

## Boundaries and rollout

Tests and project configuration execute with your permissions, environment, network and shared writable dependencies. Temporary clones isolate tracked edits only. Use a disposable runner without credentials and with trusted code at every ref. Never run on untrusted pull requests with privileged tokens. Review paths and errors before sharing reports. There is no automatic posting.

The initial target is a single-root Vitest project on Linux with Git and Node. Generated local build output, nested dependency installs, submodules and custom package-manager launchers are not reproduced. Duplicate test paths across Vitest projects are rejected. Per-command timeout is adjustable via `--timeout` in seconds. Bound the whole job separately.

Begin with a manual or scheduled non-blocking experiment. Reproduce a miss in the project's own pinned environment. Try an explicit fallback to a full run when the implicated assets change. Repeat the same probe after any runner or policy change. A project using a custom CI selector needs a separate check of that actual command.

## Turn a finding into a regression check

For a file snapshot that escaped selection, try the following Vitest configuration in a temporary branch. Preserve any existing project patterns too.

```ts
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, '**/__snapshots__/**'],
  },
})
```

Commit the config locally, re-run the same deletion probe on the new HEAD and check that the selected run now fails in the same file as the full runs. A matching path triggers a broader run. Use the narrowest pattern that covers the affected assets. Roll back if the change creates excessive work. Codeblast never edits configuration automatically.

## Optional scheduled experiment

This template assumes an npm project with a lockfile containing the preview CLI and Vitest. Pin a reviewed build in your project first. The workflow only reports and is intended for a trusted default branch. Review report contents before retaining logs. Set a job timeout according to the cost of a full suite.

```yaml
name: selection-audit
on:
  workflow_dispatch:
  schedule:
    - cron: '17 5 * * 1'
permissions:
  contents: read
jobs:
  audit:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1
        with:
          node-version: 24
      - run: npm ci --ignore-scripts
      - name: Report selection gaps
        continue-on-error: true
        run: |
          code=0
          ./node_modules/.bin/codeblast audit-selection --discover --limit 3 --json > "$RUNNER_TEMP/audit.json" || code=$?
          node -e 'const r=require(process.argv[1]);console.log(r.summary || r.error, r.results?.map(x=>[x.files,x.verdict,x.omitted]))' "$RUNNER_TEMP/audit.json"
          exit "$code"
```

If there are no discoverable assets, replace discovery with a tracked `--probe` file. A stopped or timed-out job needs follow-up.

## Read-only triage before installing a project

```sh
codeblast audit-selection . --discover --plan --limit 3 --json
```

For ESM tests, discovery and supplement planning can follow a relative
`new URL("./fixture.txt", import.meta.url)` stored in a local constant.
A reader can pass the URL to `readFileSync` or `readFile`, or convert it
with `fileURLToPath`. A common directory anchor is
`const here = dirname(fileURLToPath(import.meta.url))` followed by
`readFileSync(join(here, "fixture.txt"))`. Resolution starts at the test
file even when the project runs from a different directory. These are
syntactic hints. Check helper bindings before relying on a match. Computed
URL segments, encoded paths, query strings and fragments are outside this
pattern.

The plan reads committed Git blobs. It never invokes Vitest. The CLI itself must be installed. Inspect the returned base revision, candidate source paths and lines. A successful plan with no candidates only means discovery had no matches. Direct file reads using literal paths with `new URL(..., import.meta.url)`, `join(__dirname, ...)` and `resolve(__dirname, ...)` are also considered. For ESM tests, the same join and resolve calls accept `import.meta.dirname` directly or through a local const. The scanner resolves literal segments relative to the test module. Automatic directory discovery also recognizes this root in local directory scans. The scanner also recognizes literal calls to a top-level const arrow such as `const read = p => readFileSync(resolve(process.cwd(), p), "utf8")` with named imports from Node fs and path. Evidence points to the helper call. Confirm the working directory and check dynamic arguments separately. The scanner also follows simple local const chains built with join or resolve, including process.cwd() rooted at the selected project. Confirm that the suite uses the expected working directory. Dynamic segments, recursive directory traversal and runtime aliases require independent verification. Confirm paths against the job's working directory, filters, shard settings and fallback rules. Some CI jobs explicitly run extra checks that already cover these files.

For Vitest `2.1.9`, an empty changed run can exit successfully without writing a JSON report. Only for that exact version and the selected phase, Codeblast recognizes the exact standalone stdout notice `No test files found, exiting with code 0` with successful exit. The run carries `evidence: "vitest-empty-notice"`. Missing reports otherwise remain inconclusive. Verify the runner output independently before reporting an upstream issue.

## Inspect GitHub Actions

```sh
codeblast inspect-ci . --base HEAD --limit 30 --html review.html --json > review.json
```

This command reads committed GitHub Actions YAML and test source blobs. It never executes workflow commands. Install Codeblast itself first. No target dependencies are needed. The HTML report is offline and refuses to replace an existing file. Keep internal paths and job names private when sharing. A parse failure sets a nonzero exit and lists unreadable workflows when a partial report is available. Check the candidate limit before drawing conclusions.

Follow the step line and inspect the branch conditions. A second Vitest run in the same step might be a fallback only on failure. A clean empty selection may skip that fallback. For a test reading a file outside its step directory, reproduce the change in a disposable checkout. Compare the selected tests with an explicit run of the affected file. Then check every relevant required job on the same change, including checks with separate scripts. A failing independent job can prevent the regression even if the selector omitted the test.

Scope includes recognizable Vitest commands in GitHub Actions steps and reusable workflow inputs, selected-list invocations and a TEST_AFFECTED_ARGS environment hint. Check scripts are inferred from common package-manager run commands. Job and step conditions, path filtering, error handling and sharding are hints. Shell expansions, reusable workflows, composite actions, test inclusion rules, dynamic directories and branch protection are not fully resolved. File discovery uses repository-relative literal paths unless the syntax explicitly makes them test-relative. Results are always unverified. Inspect the actual project before recommending a policy change.

In `inspect-ci --json`, `other_runner` gives the module and source line of a recognized alternate test import. Check suite membership before treating a cross-directory pair as a Vitest probe.

## Supplement a changed run

A frontend test can read a backend model directly through the filesystem. An import graph can miss that relationship. From the Git root, choose the test working directory explicitly. Omit the project flag for root-level tests.

```sh
base=$(git merge-base origin/main HEAD)
codeblast supplement . --base "$base" --project frontend --json
codeblast supplement . --base "$base" --project frontend --run --with-changed --json
codeblast supplement . --history 90 --project frontend --json
```

For `toMatchSnapshot`, `matchSnapshot` and `toThrowErrorMatchingSnapshot`, the default plan checks the adjacent `__snapshots__/<suite filename>.snap` in each Git revision. A label selects an entry inside the file. The first matching call supplies the evidence line. Inline snapshots do not imply a file. Custom snapshot resolvers, wrappers and computed matcher names can escape this heuristic. Same-named methods can add unrelated candidates. Compare with the actual Vitest report before running extra tests.

The default plan reads committed Git blobs only. Every surviving reader of a changed tracked regular file can appear in the result. The scanner checks both revisions to cover deletions and path moves. Head locations take priority over identical old references. Test-relative file snapshots, supported literal filesystem paths and simple test-relative URL and dirname forms are recognized. Literal join and resolve paths rooted at process.cwd() use the project directory. Simple local const chains are supported. Dynamic segments, external helpers, import aliases, globs and generated inputs are outside this scope. A direct read can be unrelated to the particular part of a file that changed.

* `paths` lists repository-relative readers, `evidence` records asset, source, line, kind and revision. The union also feeds `check-change` via `file_read_evidence` with root working directory. Graph warnings are retained.
* `eligible` requires a supported test or spec filename with a Vitest import and no recognized competing runner in the current reader. Review `manual` paths independently.
* The extra Vitest invocation passes `--bail=0` so a failure in one reader does not stop the remaining checks. This can lengthen failing runs. The timeout and failure exit codes still apply. Native changed runs, recording and doctor replays retain the project bail setting.
* `--run` alone supplements an existing CI job without inspecting that job. It runs all eligible files, possibly duplicating tests. With `--with-changed`, first run the local Vitest changed command against an ancestor and record the files with a passed assertion or a failure. A nonfailing active file with skipped assertions appears in `selected.partial` when present. These project-relative paths do not count toward `overlap`. Eligible partial readers run again even with `--narrow`. A failed file already fails the command and is not retried. Check `run.skipped` for skips that persist. Only `remaining` eligible files are requested next. Runner paths in `selected` and `run` are project-relative. Substring matches can run additional files. This is file-level activity, not assertion coverage.
* Exit 0 covers plans, empty matches and successful runs. Exit 1 indicates a test failure. Exit 2 takes priority for manual, missing or inactive files during execution, short history, invalid input or runner errors. A prior failure remains a failure even if the extra tests pass. Inspect both runs. Keep required CI jobs enabled.
* History reads successive first-parent pairs and compares snapshots at the time of each change. Results show potential workload. They do not establish actual misses or developer adoption.

Only execute trusted revisions on disposable Linux runners with no credentials. Fresh local clones share installed root and project dependencies and inherit the environment. No custom CI wrapper, sharding, workspace setup or builds are reproduced. Timeouts apply to each Vitest invocation. The selector does not change the original working tree, but tests run with local permissions and can affect external state.

### Named Vitest projects

A package can configure runtime, type and property tests as distinct Vitest projects. On trusted code, use the name from the job and the directory from the checkout.

```sh
codeblast supplement . --base origin/main --project packages/lib \
  --vitest-project runtime --run --with-changed --json
```

`--project` sets the working directory. `--vitest-project` forwards Vitest's own `--project` option to both the changed run and the extra run. The JSON field `vitest_project` records the requested name. Use a single unambiguous name with ASCII letters, digits, underscores, dots, slashes, hyphens or `@`, starting with a letter, digit, underscore or `@`. Avoid names differing only in case. Globs, exclusions and repeated flags are rejected. This option is for supplement execution only. Static plans still inspect the directory. Readers outside the named job can remain missing, which keeps the run incomplete. Keep other jobs enabled.

For report reuse, record the name alongside the producer commit. Pass both values from the trusted job, including for disjoint file shards.

```sh
codeblast supplement . --base origin/main --project packages/lib \
  --vitest-project runtime --run --compare-report result.json \
  --report-head "$PRODUCER_SHA" --report-project "$PRODUCER_PROJECT" --json
```

The declared name must match exactly. Conflicting per-file `projectName` labels are rejected. Vitest can omit these labels, so this declaration relies on the caller to establish provenance. Do not mix reports from different configurations. Omitting both name flags preserves the default behavior.

## Review scope and cost

If CI already calls Vitest list, reuse the output from the same checkout. In a trusted project you can capture it as follows.

```sh
base=$(git merge-base origin/main HEAD)
node node_modules/vitest/vitest.mjs list --changed "$base" --filesOnly --json > /tmp/selected.json
codeblast supplement . --base "$base" --compare-list /tmp/selected.json --json
```

With `--compare-list`, tracked sibling files within the repository appear in `listed_outside_project`. They are excluded from `compared_files` and overlap. This applies only to list comparison. Execution reports still require in-project paths.

The list must be a JSON array of objects with a file property. Relative paths are project-relative. The caller is responsible for the revision, directory, shard coverage and project configuration. A list shows scheduling intent. It cannot confirm execution. Codeblast rejects this option with execution and history flags. Vitest list itself loads the project's configuration. Never run it on untrusted inputs with secrets.

The report distinguishes `listed`, `reported`, `executed` and `none` in `comparison`. Check `compared_files` and `overlap` before sizing the additional work. `timing_ms` measures analysis, selected run, supplemental run and total inside the command. The run phases include checkout setup and report processing. Timing omits process startup and can vary with host load.

By default, the entire file counts as a dependency. `projections` adds advisory comparisons with source lines, blob IDs and an unchanged flag. The opt-in `--narrow` experiment defers only extra files with a recognized unchanged slice. It never changes the native selection. Inspect `deferred`, `remaining`, `executed` and each run independently. If everything was deferred without execution, status is `deferred`. Exit success for this state does not mean tests passed.

The matcher handles specific syntax only. It recognizes a synchronous Node filesystem UTF-8 read with an immediate scalar JSON property chain, a fixed pair of literal split delimiters selecting a text section, or a restricted class-block regular expression applied to Python source. The class matcher is textual. No repository expressions are evaluated to compute a slice. Changed test sources, ambiguous boundaries, unsupported values, multiple recognized reads and missing blobs keep the file-level candidate. Indirect reads, mocks, lexical shadowing and side effects may escape the analysis. Always validate the broad run first and keep full-suite controls. Narrowing remains experimental and should stay off for required jobs.

## Directory rules

For a custom Vitest include pattern such as `__tests__/*.js`, a reviewed rule can target a tracked suite without the usual test or spec suffix.

```json
[{ "test": "__tests__/records.js", "repoFiles": ["fixtures/records.csv"] }]
```

Codeblast reads the target from the candidate Git tree. It looks for a direct `test` or `it` call with an inline callback, including `.each(...)(...)`. A named Vitest import may use an alias. For globals, keep a single project-local `vitest.config.*` with an object default export or a `defineConfig` object and literal `test.globals: true`. Codeblast does not execute the config during planning. Computed settings, wrappers and competing runners may prevent recognition. A declaration is only static evidence. Confirm the runner actually includes the file. This exception applies to explicit mappings only and leaves manual entries unchanged.

Some checks walk a directory recursively and read files discovered at runtime.
Pass a reviewed JSON file explicitly. The path to the JSON file is relative to the invoking shell.
Tests and `roots` are relative to the selected project. Use `repoRoots` for input directories relative to the repository root.

```json
[{
  "test": "tests/design.test.ts",
  "roots": ["src/components", "src/pages"],
  "extensions": [".ts", ".tsx"],
  "excludeNameContains": [".test."]
}]
```

```sh
codeblast supplement . --base origin/main --project frontend --rules rules.json --json
```

A benchmark can bundle a sibling package dynamically. For example, with
`--project benchmarks`, the following rule schedules
`benchmarks/bundle-size/curry.spec.ts` when implementation files change under
`src/function/` at the repository root.

```json
[{
  "test": "bundle-size/curry.spec.ts",
  "repoRoots": ["src/function"],
  "extensions": [".ts"],
  "excludeNameContains": [".spec."]
}]
```

If only specific files matter, use `repoFiles` to avoid scheduling a test for
every sibling change. For example, the following rule links a packaging test
to the root manifest and a shared schema.

```json
[{
  "test": "tests/package.test.ts",
  "repoFiles": ["package.json", "shared/schema.json"]
}]
```

Supply at least one of `roots`, `repoRoots` or `repoFiles`. Each supplied list
must be nonempty. The lists are additive. File paths are literal, case-sensitive
and relative to the Git root. A deleted path can still trigger its test.
Directory filters apply only to the two directory lists and require at least
one of them. An explicit file match always qualifies. Adding files alongside
an existing directory does not narrow it. Replace the directory only if the
file list covers all relevant inputs, including any indirect dependencies.
Only tracked changes are compared. Inputs never change the test working
directory or permit a test outside the project. This mapping is manual.
Keep independent controls for inputs the rule does not cover.

Use literal subdirectories, without glob syntax or trailing slashes. Both filters are optional.
Extension checks use case-sensitive suffixes and exclusions match substrings of the basename.
Additions, edits, deletions and either side of a move can match. Use a tracked Vitest test or spec
at the new revision. Explicit rules also accept names like `src/test/stream_test.ts`
when your Vitest configuration includes them. For this custom suffix the committed
file must have a named runtime import of `test` or `it` from `vitest` and no recognized
competing runner import. This does not change automatic discovery.
Check that each requested file has active tests before relying on the result.
Review rules when tests or source folders move. A missing test fails planning.
A misspelled source folder can silently match nothing because deleted directories are allowed.

The report sets scope to direct-and-declared. It records the rule file hash and the matching rule
positions (starting at one), changed paths and tests under directory.matches. Rules add candidates.
A matching rule overrides experimental narrowing. Already selected files still count as overlap.
Manual entries remain manual. History mode does not accept rules. Keep full checks and only run
trusted code. The caller supplies these mappings and must verify that they reflect the scanner.

## Discover directory readers

```sh
codeblast supplement . --base origin/main --project frontend --auto-dirs --json
```

Use this opt-in flag on a single diff. No directory rule file is required.
The planner uses the TypeScript parser and lexical bindings on committed test files.
It follows selected Node filesystem imports, literal paths, local constants,
loop values and calls to local walkers. For Node directory reads it can also
follow the first parameter of inline `flatMap`, `map` and `forEach` callbacks on
literal arrays and their local const aliases. For example, a test that invokes
`roots.flatMap(dir => walk(dir))` can pick up new files under those roots.
Literal array spreads, fixed numeric positions and omitted arguments with
local defaults are supported in simple cases. Dynamic arrays, unknown indexes,
mutations and positions after spreads may remain unresolved or incomplete.
For directory listings, a relative named import can supply the root. The planner
follows a direct exported constant such as
`export const root = resolve(import.meta.dirname, "..")` in a tracked helper.
Use named imports of `resolve` or `join` from Node path and literal segments.
Aliases work. An extensionless helper must have a unique .ts or .js match.
Re-exports, custom module resolution and computed paths may remain unresolved.
The planner does not execute project code.

For an imported fixture reader, the planner follows a literal filename through
a relative named import to a directly exported function. For example, a test
calling `loadFixture("parse.json")` can use this helper in `ts/tests/fixtures.ts`.

```ts
import { readFileSync } from "node:fs";
export function loadFixture(name: string) {
  return JSON.parse(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8"));
}
```

In `inferred.evidence`, the outer line points to the call in the test.
`fixture.helper` and `fixture.line` identify the read. `fixture.file` is the
exact repository-relative input, here `fixtures/parse.json`. The planner
prefers a tracked .js file and can use a .ts source when .js is absent.
It checks the first argument and a single trailing interpolation in a URL
relative to the helper. The parser decodes literal escapes before comparing
the filename. For example, `loadFixture("parse\x2ejson")` matches the same input.
Subpaths in the argument, computed names, nested
wrappers and generated files may remain unresolved. This is a static hint.
Keep independent tests and provide any generated data required by the suite.

Read inferred.evidence for test, revision, scan line, possible roots,
changed paths under those roots and runner eligibility. An unchanged test is scanned again at base if a consulted helper candidate changed. For directory calls, empty roots indicate an unresolved scan. Glob entries use patterns instead of roots.
`inferred.forced` lists matching test paths before subtracting native coverage.

To audit extra work, start with `inferred.only_remaining`. It lists remaining test files matched solely by inferred scans, including glob and snapshot matches. It excludes direct readers, explicit rules and all matched runtime reads, even if the scan found a test first. It also excludes manual, deferred and already covered files.

In `inferred.by_file`, `tests` counts distinct tests from that list per changed path. `exclusive` counts the subset whose only matching changed path is this file. Rows are sorted by exclusive count, then test count, then path. A test may appear under multiple inputs, so do not sum the test counts. Join the test and file paths to `inferred.evidence` for revisions and lines. The Vitest action summary shows just the size of the list. Check `run.files` for actual execution. Overlap and fan-out alone cannot establish redundancy or elapsed time.

The tool retains directory matches unless an experimental walker filter explicitly excludes them. You can combine this
with --compare-list, or use --run --with-changed on trusted code.
Review manual entries separately. Use the correct working directory for each
workspace. The report-only action and history mode do not enable inference.

For literal import.meta.glob expressions the planner resolves paths from the
suite or project root, including supported negative entries in arrays. For
Node fs.globSync, fs.glob and fs/promises.glob, it uses the project directory
or a resolvable cwd option. Supported forms include simple wildcards, recursive
stars and bounded literal brace alternatives. Inspect patterns.include,
patterns.exclude and patterns.partial. Unsupported syntax and custom module
resolution may lose candidates. Suites importing @effect/vitest can be eligible.

For named `globby` and `globbySync` imports from `globby`, the planner also
follows positive patterns passed to a local helper and a simple package-relative
`cwd`. These hints always have `patterns.partial` set. Negative patterns never
remove candidates. Directory expansion, hidden files, ignore lists and custom
options can differ from the runner. Keep separate checks for those cases.

With `--auto-dirs`, an input glob can also identify a changed output snapshot. The following test derives its snapshot path from each input key.

```ts
const files = import.meta.glob('./input/*.md', { eager: true, query: '?raw', import: 'default' })
Object.entries(files).forEach(([key, value]) => {
  it(key, async () => {
    await expect(render(value)).toMatchFileSnapshot(key.replace('input', 'output').replace('.md', '.html'))
  })
})
```

A change to `output/example.html` can select the suite if `input/example.md` exists in either tree. Look for `snapshot.glob_line`, the matcher `line`, literal `snapshot.replacements` and matching `pairs` in `inferred.evidence`. This is a possible dependency. The analysis binds the destructured key, tracks direct or constant-bound Vite globs with a single test-relative directory pattern and applies short chains of literal string replacements in order. It skips regex replacements and custom glob bases. Use a read snapshot or explicit rules for other layouts and retain normal CI.

A test may keep a separate output directory for each parser. The scanner also recognizes a glob key used in both a path resolution and a basename call.

```ts
import { basename, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"

const dir = fileURLToPath(new URL(".", import.meta.url))
const parsers = { strict: parseStrict, loose: parseLoose }
const inputs = import.meta.glob("./cases/input/*", { query: "?raw", import: "default" })
Object.entries(parsers).forEach(([mode, parse]) => {
  for (const [key, read] of Object.entries(inputs)) {
    it(mode + key, async () => {
      await expect(parse(await read())).toMatchFileSnapshot(
        resolve(dir, key, "../..", "output", mode, basename(key))
      )
    })
  }
})
```

Here `snapshot.basename_dirs` lists `cases/output/strict` and `cases/output/loose` relative to the test directory. A changed `cases/output/strict/a.txt` needs a corresponding tracked `cases/input/a.txt` in either revision. The variant argument can be omitted for a fixed output folder. The scanner follows destructured keys in `Object.entries` callbacks and constant loop bindings, with imported Node path or pathe helpers. It skips unknown variant names, object spreads and paths above the test directory. A runtime filter can still exclude an input or variant. Check the pairs and keep existing checks.

The default directory analysis treats every descendant as a possible dependency.
With --auto-dirs --narrow a limited set of file collection branches can exclude
paths by literal suffix, a fixed TypeScript suffix check or a literal substring
exclusion. Review filter_candidates even on a broad run. A scan with no
remaining paths contributes no match. Other scans, direct reads and explicit
rules can still require the test. Never rely on this heuristic for required
checks. The analyzer does not model general runtime filters, branch conditions, symlinks or shallow-only traversal.
Expect extra candidates. Dynamic names, imported helpers, CommonJS requires,
globs and project-root scans may be missed. The expression evaluator bounds
depth, evaluation work and alternative values. Even nonempty roots may be
partial. Keep full checks. For a tighter, reviewed mapping, omit --auto-dirs
and pass --rules instead. With both flags their candidates are combined.

## Observed reads

Use this for computed paths such as locale files assembled from language codes. Pick test files you trust, then capture them at the exact base. Repeat `--test` for additional files relative to the project. Use installed dependencies compatible with that revision. The checkout is temporary but shares dependencies and inherits the environment. Use a disposable worker without credentials. The read hook is instrumentation and provides no isolation.

```sh
base=$(git rev-parse origin/main)
codeblast supplement . --base "$base" --project frontend --test src/catalog.test.ts \
  --record-reads reads.json --run --json
codeblast supplement . --base "$base" --project frontend --head HEAD \
  --reads reads.json --auto-dirs --json
```

The destination must be new. Recording requires a successful run of exactly the named files without skips and at least one attributable read. The result includes `recorded_edges`, `without_reads` and `run`. Keep the snapshot private. It contains commit, project, Vitest version, repository-relative paths, methods and stack line numbers. It omits file contents and full stacks. Lines can reflect transformed code. Never accept an untrusted snapshot. The base and project are checked but the producer and dependency environment are not authenticated.

By default, only successful Node file reads through sync, callback and promise readFile APIs with an identifiable test frame and tracked path are observed. Streams, file descriptors, missing files, native code, deep stacks and paths hidden behind asynchronous boundaries may be missed. Imported modules and helpers can also produce incidental reads. A hit means the test read a file at base. It says nothing about which part mattered.

In a plan, `observed.evidence` contains test, base line, method and changed path. `matched` counts distinct readers as a list. `added` lists candidates beyond the other enabled analyses before comparison with Vitest. Previously unseen tests with changed source go to manual review. Deleted tests appear in `retired`. `new_files` flags new tracked project files with no possible base history. Keep directory discovery and ordinary CI for those. Observed matches prevent experimental slice deferral. Missing observations never remove tests. Use `--compare-list` for a dry comparison or `--run --with-changed` on trusted code to establish execution. A list alone cannot confirm execution.

### Observe directory listings through helpers

When a named test discovers files through a helper, add `--record-dirs` to
`supplement --record-reads`. Use a fresh file in a disposable environment.

```sh
codeblast supplement . --base origin/main --test test/search.test.ts --record-reads listings.json --record-dirs --run --json
codeblast supplement . --base origin/main --reads listings.json --auto-dirs --json
```

This opts into a `codeblast-reads-v2` baseline. The normal recording path,
capture command and Vitest reporter still write file-only `codeblast-reads-v1`
snapshots. Both versions can be used with `supplement --reads` and
`doctor --reads` on this build. Older builds reject the new format.

A successful Node `readdirSync`, `readdir` or `promises.readdir` can be
attributed to a named test on the stack. A listing edge stores the directory
in `file`, without entry names or contents. Only non-root directories
containing a tracked regular file at base qualify. A change anywhere below
that directory can add the test, including new files, removed files and
both sides of moves. In `observed.evidence`, `directory` names the listing
and `file` gives one example changed descendant per edge. This can include
paths the test never opened. Watch for extra work from filters, unrelated
edits and shallow listings. Native code, alternate APIs and asynchronous
boundaries can hide reads. Keep full checks and explicit rules where needed.

## Capture during a Vitest run

Use a trusted, clean checkout on the base branch with dependencies installed. In a job that normally uses plain `vitest run`, replace that invocation with the capture command. Keep your normal suite scope. Replace a job only if the command and reporter behavior match your requirements. This runs in the current checkout and inherits its environment. Use a disposable worker without secrets.

```sh
# Optional static preview at HEAD. No tests are executed.
codeblast capture . --project frontend --json
# In the base job, run Vitest once and retain the artifact only when saved is true.
codeblast capture . --project frontend --run --out "$RUNNER_TEMP/reads.json" --json
# In a subsequent review, use the exact recorded base and the same project.
codeblast supplement . --project frontend --base "$BASE_SHA" \
  --auto-dirs --reads "$RUNNER_TEMP/reads.json" --compare-list "$RUNNER_TEMP/list.json" --json
```

The preview reports `tracked_tests` and `candidates`. It scans tracked test and spec sources for the first apparent call to an imported Node file reader. It can miss CommonJS, helpers or other dynamic code and can mistake a shadowed name for an import. It never selects tests for execution. Capture indexes tracked test paths so even a call through a helper can be attributed if the test frame is visible.

With `--run`, no filters means the configured Vitest run. Repeat `--filter` for Vitest positional path filters only. They can match more than one file and limit the run. Vitest configuration and setup code will execute. The command supplies default and JSON reporters and streams runner diagnostics to stderr. It cannot transparently wrap npm scripts, custom reporters, coverage flags or watch mode. Do not drop a required job to use it. Runner failures propagate and produce no snapshot. Invalid inputs, dirty checkouts before or after the run, timeouts or inconsistent reports cause an error. Ignored files, external state and dependencies are outside the Git check.

The capture report includes `base`, `project`, `vitest`, `filters`, `elapsed_ms` for the runner, `passed`, `skipped`, `reported_files`, `eligible_files`, `inactive`, `readers` and `recorded_edges`. Only in-project tracked test or spec files with at least one assertion and all assertions passed can contribute. Inactive, unsupported or partially skipped files appear in `inactive`. A failed run saves nothing. A successful run without relevant observations returns `status: no-reads` and `saved: false`. Follow the ordinary review path without a snapshot in that case. Use only fresh trusted artifacts and verify their provenance. Snapshot format and limitations are described under observed reads. Keep independent checks for new files.

## Vitest reporter

Use in a disposable, clean, trusted checkout without credentials. Install Codeblast in the project. Keep the normal Vitest tests, filters and CI checks. Add the reporter to the existing list in your config, or for a job using the default reporter run the following command.

```sh
out=$(mktemp -d)
CODEBLAST_READS="$out/reads.json" npx vitest run \
  --reporter=default --reporter=codeblast/dist/vitest.js
```

A CLI reporter list can supersede configured reporters. Preserve custom ones explicitly. With a reporter configured permanently, leaving CODEBLAST_READS unset disables collection. Use a unique absolute path for every job outside the checkout. Never rely on a leftover file. The reporter is intended for Node forks and threads in a single run. It installs a preload in worker arguments during initialization. It depends on Vitest's advanced lifecycle and worker configuration, so check it when changing Vitest versions. Do not combine it with capture in the same job.

On a successful run, Codeblast keeps reads only for fully passing tracked test modules under the configured root. Duplicate module paths across projects, skips and unobserved reads cannot supply positive evidence. The snapshot is written at process exit after checking the checkout. Dirty workspaces, a failing suite, unsupported pools and an existing file prevent recording. Capture is advisory. Confirm that the job succeeded and the artifact was created before using it with `supplement --reads`. Upload only to a trusted location. Snapshots contain repository paths. See the observed reads section for remaining blind spots.

## Compare a completed run

For trusted GitHub Actions workflows, [automate report collection](../actions/vitest/README.md) from successful jobs in the same run attempt. The following CLI flow also works locally.

When an existing Vitest job succeeds, pass its JSON reporter output and the full Git commit recorded at run time. The following example uses the default console reporter alongside JSON. Preserve all of your existing options, checks and reporters. Run only trusted code in an isolated environment.

```sh
set -e
base=$(git merge-base origin/main HEAD)
tested_sha=$(git rev-parse HEAD)
result=$(mktemp -d)/vitest.json
npx vitest run --changed "$base" --reporter=default --reporter=json --outputFile.json="$result"
vitest_exit=$?
codeblast supplement . --base "$base" --auto-dirs --compare-report "$result" --report-head "$tested_sha" --report-exit "$vitest_exit" --json
```

Keep `set -e` so a failed producer stops the job. Capture the exit immediately, before any other command. A reporter can write `success: true` even when Vitest exits unsuccessfully after an unhandled rejection or a typecheck error. For a runner status conflict, inspect the original console output. Codeblast keeps the audit inconclusive and does not copy private test output to the diagnostic.

The optional `--report-exit` check requires a literal zero for each input, in report order. A missing entry in a declared set, a malformed status or a failure stops the entire comparison before reading reports or running tests. `report.producer_exits` records the supplied statuses alongside `report.artifacts`. This relies on the caller to pass the actual values. Omitting all statuses preserves compatibility with pipelines that enforce success separately. Do not pass a constant or the status of a later command.

Use a fresh artifact from the same project and checkout. The JSON cannot authenticate its own revision. Codeblast verifies that the supplied SHA equals the resolved head and includes the input digest in `report.sha256`. The caller must establish the artifact's provenance and preserve the runner exit status. Do not reuse failed or stale runs. Absolute paths must resolve inside the same repository. Relative paths are project-relative.

`comparison: reported` means only tracked, fully passing in-project files with assertions count toward `overlap`. `report.inactive` lists empty, skipped and partially skipped files excluded from coverage. `report.siblings` lists tracked files outside the project. Both use repository-relative paths. `report.passed` and `report.skipped` count assertions across the supplied report. Duplicate module paths, untracked paths, inconsistent counts and failures invalidate the comparison. A name filter can hide tests entirely, so only supply jobs without test-name filtering.

Without `--run`, review the plan with `executed: false`. To supplement a sharded job, wait for all required jobs to succeed. Collect fresh reports from disjoint file shards of the same suite, configuration and tested commit. Verify each artifact against the producing job before passing one shared SHA. Never combine retries or matrix variants. A missing artifact cannot prove its job succeeded.

```sh
codeblast supplement . --base "$base" --head "$tested_sha" --auto-dirs \
  --compare-report "$left" --report-exit "$left_exit" --compare-report "$right" --report-exit "$right_exit" \
  --report-head "$tested_sha" --report-root "$producer_git_root" --run --json
```

Omit `--report-root` when checkout locations agree. Otherwise supply the absolute Git root recorded by the producers, using the same path style as the consumer. All reports must share that root. Codeblast resolves paths under it and checks repository-relative names against the candidate tree. It never guesses a prefix or loads files from the producer checkout.

Each entry in `report.artifacts` is the SHA-256 digest of a raw input in argument order. For a single input `report.sha256` remains its digest. For multiple inputs it hashes the UTF-8 bytes of `JSON.stringify(report.artifacts)`. Counts span all inputs. Duplicate digests, repeated normalized files (including skipped or sibling files), invalid shards and oversized sets stop execution with exit code 2. The limits are 64 reports and 64 MiB total.

With `--run`, Codeblast passes only `remaining` to Vitest in a fresh checkout by default. Check `run.additional` for extra matches from Vitest file filters. If every eligible reader is covered and none needs manual review, `status: covered` and `executed: false` indicate no new run. When no tests remain, the CLI skips the `--reuse-checkout` cleanliness checks. Report validation and manual review requirements still apply. An empty selection remains `no-match`. Review `manual` and `run.missing_or_inactive`. Neither reuse nor a successful supplement establishes the overall CI verdict. Keep independent checks enabled.

### Reuse a disposable CI checkout

If a runner already has a clean, complete checkout of the tested revision, it can avoid creating another local clone. Run this only on trusted code in a dedicated job without credentials or concurrent writers. Keep the report outside the checkout.

```sh
codeblast supplement . --base "$base" --compare-report "$result" \
  --report-head "$tested_sha" --run --reuse-checkout --json
```

This opt-in mode sets `checkout` to `current` and requires a validated report. It checks the exact HEAD, index and worktree before execution and again after a supplemental run. Untracked changes, skip-worktree or assume-unchanged entries and visible test writes cause an error. Codeblast does not undo writes. Vitest can load a local config even when Git ignores it. In the test working directory (`--project` or repository root), any `vitest.config` or `vite.config` with a standard JS or TS extension (`.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`) must be a tracked regular file. A generated config or symlink there stops checkout reuse. Other ignored inputs, imported helpers and nested project settings can still affect tests. Discard the workspace afterwards. Use the default fresh checkout when generated files could affect results. Measure both modes on your runners. Cleanliness checks also take time.

Reports work with `--reads`, directory rules and inference. They exclude `--compare-list`, `--with-changed`, `--record-reads`, `--history` and `--narrow`.

## Doctor

Run `codeblast doctor .` in a Git root. Supply `--head REF` to start at a historical commit and `--limit N` to bound the first-parent walk. The preview reads committed files without loading Vitest or executing the project. It ignores uncommitted edits. A single detected Vitest config directory becomes the default project. For multiple directories, preview scans from the root and verification requires an explicit `--project DIR` (use `.` for root). Config paths are hints. Check that the chosen directory runs the intended suite.

### Historical CI hints

Add `--ci` to inspect the committed GitHub Actions files at each candidate’s head revision. The JSON `ci` object is keyed by commit ID. Each entry lists recognized selection steps with their file, line, working directory, conditions and event hints. Use `inspect-ci --base REF` for an individual revision. These annotations leave candidate order, verification budget and exit codes unchanged.

- `push-only` means all recognized selection steps have a push trigger or a supported push guard. The parser recognizes simple job or step conditions and a positive step check against a job environment flag. Step overrides can invalidate that hint.
- `pr-trigger` means a selection step belongs to a workflow with a pull request trigger and no recognized push guard on that step. Check paths, other conditions and shard coverage before drawing conclusions.
- `reusable-input` means all detected selection hints are command inputs to jobs that call reusable workflows. Inspect the input name and source line. The step is null and the working directory unknown. Codeblast reads the caller at the scanned revision and never downloads or executes a called workflow. The callee may ignore an input.
- `no-direct-step` means no supported selection hint was found. Package scripts, dynamic commands or unrecognized inputs may still enable incremental testing.
- `unknown` covers unreadable workflows and ambiguous routing. Review the unreadable paths and matched entries.

These are repository-wide hints. They cannot establish which tests a job actually ran. Shell branches, environment changes in earlier steps, custom scripts, merge ranges and project filters can change the result. Use a trusted report from the same revision to check actual coverage.

### Review possible fallback commands

Look at each entry’s `alternatives` in `doctor --ci --json` or the other commands column in `inspect-ci`. For example, a job might run `vitest run --changed` for ordinary changes and `vitest run --shard` in an alternate branch. Check whether that branch ran for this commit, which project it used, and whether every shard finished.

- `shell-else` identifies the other arm of a simple multiline shell conditional. `opposite-if` indicates opposing flag expressions or equality checks on separate steps.
- `same-step` and `same-job` indicate proximity only. The declared working directories must match. A shell command can still switch directories at runtime.
- `other-input` identifies a sibling test command on a reusable workflow call. Inputs are inspected by command-like names such as `affected-test-command` and `test-command`.
- `vitest-run` denotes a recognizable run without a file filter. A shard is flagged separately. `package-test` denotes a package manager test script with unknown scope. Neither establishes coverage. Custom arguments, composed shell expressions and multiline commands may be missed.

No hint suppresses a test. To subtract passing files, supply the trusted Vitest JSON and exact tested revision to `supplement --compare-report` with `--report-head`.

### Candidate ordering and replay

Each candidate pairs a change with an unchanged reader. Results prioritize observed file reads, then direct references, then inferred directories, newest first within a group. Within a change and evidence class, prioritize matches containing files outside JS and TS, then a larger share of the test’s statically recognized read paths, then more distinct changed files. Directory filter mismatches reduce the count without removing the candidate. The JSON priority fields report the source of evidence, distinct matches outside JS and TS, matched paths and total paths used in this comparison. This heuristic estimates review order, not failure probability. Use `--json` for full paths, revision IDs and evidence lines. Directory matches can include unrelated files. Dynamic reads can be missed without a snapshot. An optional `--reads FILE` must match the immediate parent of the requested head and the same project. It is never reused for older comparisons.

For trusted history only, use a disposable environment without secrets. Replay executes historical code in fresh checkouts sharing installed dependencies. It does not install dependencies or sandbox the tests. Dependency drift may affect the result.

```sh
codeblast doctor . --project frontend --head HEAD --verify --json
```

Use `--max-replays N` to increase the target budget and `--timeout SECONDS` to set the per-process limit. Use `--budget SECONDS` to share a time limit across all replay attempts after scanning. Each Vitest process receives the smaller of its own timeout and the remaining budget. Synchronous Git setup and cleanup can exceed the deadline. If time runs out before the requested work finishes, inspect `budget_exhausted` and the partial results. Each target can require multiple processes. Read the attempted and unverified counts. A requested replay with no eligible target, shallow truncation or an inconclusive run returns exit code two. Otherwise a reproduced miss returns one and a plan or no reproduced miss returns zero.

With `--verify --reuse-changed`, doctor can share the native changed result across readers with the same base and head in one invocation. The repository and project stay fixed. Only successful nonempty runs with active files and no skipped assertions qualify. Failed or empty runs are retried for the next candidate. Nothing persists to disk between invocations. The shared budget still applies.

Inspect `results[].runs.selected.reused_from` for the first target path and match it to the earlier result with the same commit pair. The native run is a single observation. Baseline, direct, repeat and restored checks are never shared. Leave reuse off when selection is nondeterministic or tests mutate shared dependencies. Existing CI checks stay enabled.

- `missed` requires a passing baseline, a successful Vitest changed run omitting the file, matching failures on repeated targeted runs, and a matching restored baseline. Suite loading errors alone do not qualify.
- `listed` means the native report contained the file. Skipped assertions are possible.
- `passed` means the omitted target passed when run separately.
- `inconclusive` includes timeouts, ambiguous test filters, missing evidence, unstable failures and failed native runs without the target.

A replay describes local Vitest behavior. It cannot establish what a hosted CI job ran or whether a failing assertion indicates a product defect. Keep existing CI enabled.
