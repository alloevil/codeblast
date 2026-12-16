---
name: codeblast
description: Deterministic code-graph analysis for TypeScript and Python repositories. Use when the user asks what breaks if I change this, wants an impact analysis or blast radius before editing a symbol, asks for a repository architecture map grounded in real code, or wants to know what structurally changed between two git refs or in a PR. Unlike LLM-drawn diagrams, every node and edge is extracted by compiler-grade static analysis and carries file:line evidence; impact answers are conservative (no false negatives within the static analysis boundary; dynamic blind spots are explicitly reported, never silently dropped).
---

# codeblast — impact · change · architecture, with evidence on every edge

Treat a `snapshot` match under `__snapshots__` as a possible owner. Check the matcher line and any custom snapshot resolver. Reuse a passing report for the exact commit to avoid repeating suites already selected by Vitest.

When verifying several candidates with `doctor --verify --max-replays N`, opt into `--reuse-changed` only for stable Vitest selection. A reused `results[].runs.selected` carries `reused_from`, the first target test path for that base and head in this project. Match it to the earlier result and its candidate evidence. Count shared selections once. Targeted runs are independent. Omit this flag when investigating flaky selection.

For a trusted non-watch Vitest job, the experimental `codeblast/dist/vitest.js` reporter can write the same reads snapshot without the capture CLI. Set `CODEBLAST_READS` to a new path outside the checkout. Keep configured reporters and filters. Only use the artifact after a successful run and verify its source, base and project. Absence does not imply coverage.

Use `codeblast capture . --project DIR --json` to inspect `candidates` at HEAD. Each preview hint names a test, method and line. On explicit permission to run trusted tests in a clean disposable checkout, use `--run --out NEW_FILE` for one instrumented Vitest run. Without `--filter` this runs the configured suite. Repeated filters pass positional arguments to Vitest. Check `exit`, `status`, `saved`, `reported_files`, `eligible_files`, `inactive`, `readers` and `recorded_edges`. No snapshot means no evidence. Never treat a partial capture as full coverage. Preserve existing reporter requirements.

Use `--reads FILE` only with trusted snapshots matching the exact base and project. Inspect `observed.evidence` (base test location, file and method), `matched`, `added` (before overlap), `new_files`, and `retired`. Recording via `--record-reads NEW_FILE --test PATH --run` executes explicitly named project-relative tests on the base commit. Only do this with permission to execute trusted code in a disposable environment. Check `recorded_edges`, `run` and `without_reads`. For indirect scans, optionally add `--record-dirs` while recording named tests. The resulting v2 snapshot requires a compatible reader. A directory hit gives the observed directory and one changed descendant per edge. It does not prove that the file was opened. Never infer independence from missing reads.

For file snapshots derived from Vite glob keys, inspect `inferred.evidence` entries with `snapshot`. Check `snapshot.glob_line`, `line` (the matcher), `snapshot.pattern`, `snapshot.replacements` and `pairs` (tracked input and changed output file). For basename mappings, inspect `snapshot.basename_dirs` (test-relative folders) instead of the empty replacement list. Filters can exclude individual variants at runtime. Both mappings give candidates only. Keep required checks enabled.

Use `--auto-dirs` on a single supplement diff to infer Node directory readers. Inspect `inferred.evidence` and `inferred.forced`. For post-comparison attribution, `inferred.only_remaining` lists remaining tests with no direct, explicit-rule or observed read match. Trace repository-relative paths via `inferred.evidence` (test, revision, line, files). Each `inferred.by_file` row counts distinct such tests for a changed file and the subset exclusive to that input. Counts overlap and describe plans, never guaranteed savings. Check patterns for glob scans. A fixture entry identifies a literal filename passed to an imported reader. Check fixture.helper, fixture.line and fixture.file against the test call site. Empty roots without patterns, snapshot or fixture evidence are unresolved. Review filter_candidates when using --narrow. Matches may include extra files. Keep full controls.

A reviewed rule may target a tracked suite under `__tests__` without a test suffix. Confirm the committed file declares a Vitest case with a named import or a literal project globals setting. Check active files after execution. Do not infer coverage from the folder or override manual entries.

Use `--rules rules.json` for reviewed directory mappings on a single diff. Tests and `roots` are project-relative. Use `repoRoots` for repository-relative directories and `repoFiles` for exact repository-relative paths. Directory filters never remove an explicit file match. Read `directory.sha256` and `directory.matches` for rule numbers, test targets and changed paths. These are declared dependencies.

With `--compare-list`, tracked sibling files within the repository appear in `listed_outside_project`. They are excluded from `compared_files` and overlap. This applies only to list comparison. Execution reports still require in-project paths.

For trusted GitHub Actions jobs, use `actions/vitest` prepare before Vitest. For one unsharded job use `source: local` on the subsequent plan or run step. For multiple jobs publish after success and plan in a dependent job within the same attempt. Require the real test step outcome for local reuse or publication. Inspect `producer.source`, `producer.head`, `producer.sources`, `report.artifacts` and `remaining` in the local receipt. Run mode executes target code. Preserve independent CI and never combine unrelated configurations.

For a trusted successful Vitest JSON report from the same checkout use `--compare-report <file> --report-head <full-run-sha>` with supplement. Repeat `--compare-report` for file-disjoint shards. Pass the observed Vitest process status with `--report-exit` for each artifact in argument order. When supplied, every status must be a literal zero. The optional `report.producer_exits` array records caller declarations in artifact order. Its absence means producer success must be established separately. Never infer it from JSON success alone. Use `--report-root` for a shared absolute producer Git root when checkout paths differ. Read `report.artifacts` for ordered input digests. Add `--run` to submit remaining files only. Check `run.additional` for extra matches. A `covered` result means no new execution. Preserve the job exit status and verify provenance separately. Read `comparison: reported`, `report.head`, `report.sha256`, `report.passed`, `report.skipped`, `report.inactive` and `report.siblings`. Only fully passing in-project files count as overlap. Keep existing checks. Avoid name-filtered runs, stale reports and mixed checkouts.

Only on a trusted disposable runner, `--compare-report` with `--run --reuse-checkout` runs remaining readers directly in a clean checkout at the reported HEAD. When no tests remain, the CLI skips its checkout cleanliness checks. The receipt includes `checkout: current`. Tests may write files. Keep reports outside the worktree and discard it after supplemental execution. Default to the fresh clone.

In failed supplement runs inspect `run.failure_evidence` and, with `--with-changed`, `selected.failure_evidence`. Each entry contains `file`, `failed_tests` and a `digest` only for named test failures. Compare against matching audit runs. Treat file-only failures or differing test digests as inconclusive. Preserve the failing CI step.

Use `--compare-list <file>` on a static supplement plan only. The caller must match the Vitest file list to the project and commit. Read `comparison`, `compared_files`, `overlap`, `projections`, `narrow`, `deferred`, `remaining` and `timing_ms`. Never equate listed with executed. Default to file-level coverage. Only enable `--narrow` when experimental filtering is explicitly desired. Verify hypotheses against the broad run.

For `supplement --run`, `--project` is the directory. Optional `--vitest-project NAME` forwards the same name to changed and supplemental Vitest invocations and adds `vitest_project` to the receipt. Named report reuse also requires a matching `--report-project NAME` from the trusted producer. Do not infer the name from the path, mix named jobs, or assume other projects passed.

Use `codeblast supplement . --base <ref> --project <dir> --json` for a static plan or `--history <count>` instead of a base for first-parent replay. Read `paths`, `eligible`, `manual`, `evidence` and `remaining`. For trusted tests only, `--run --with-changed` first records `selected`, then `run` for remaining files. Check `status`, `exit`, `executed` and `missing_or_inactive`. Check optional `selected.partial` for active nonfailing files with incomplete results. Eligible partial readers run again, even with `--narrow`. Inspect `run.skipped` before drawing conclusions. A plan or empty match proves nothing about test success. `check-change` now includes `file_read_evidence` for static direct readers, with source, line, asset, revision and read kind.

Use `codeblast inspect-ci <repo> --json` before evaluating a CI claim. Review `entries` (workflow file, job, step, line, directory and flags), `check_scripts` (script name and exit handling hints), `candidates`, `cross_directory`, `base`, `workflow_files`, `unreadable` and `truncated`. The static result always has `executed: false` and `ci_verdict: "unknown"`. A script name is no evidence of coverage. Reproduce the same change in the relevant job before claiming a gap.

For commit audits, `--vitest-project NAME` scopes every phase to a single named Vitest project at the repository root. Optional `--test` paths further restrict the scope. The JSON field `vitest_project` is the requested name. Reporters may omit labels. Conflicting labels invalidate the audit. Do not generalize results to other projects.

For timing on commit ranges, add `--timing`. Completed trials include `results[].timing_ms` with `runner` per phase and `audit` for the whole trial. Optional `--overhead-ms` records measured incremental cost as `overhead`. Only a no-failure trial with active selected assertions reports `headroom.{min,max}`, the signed differences between the head controls and selected time less any supplied overhead, sorted. Without overhead these are runner-only differences. Never use timings to skip checks or claim CI savings.

When headroom is available, `results[].timing_ms.comparison.overhead_limit_exclusive` is the faster head control minus selected runner time in milliseconds. Total extra cost must be strictly below this signed limit to beat both controls. A nonpositive limit rules out a win against both. The limit stays fixed when you supply overhead. Do not subtract it twice.

`comparison.outcome` is `direct-faster` when both controls cost less, even before supplying overhead if selection already loses. Otherwise omitted overhead gives `overhead-needed`. With explicit overhead (including zero), a strict win against both gives `selection-faster`, and any tie or split gives `mixed-or-tied`. This describes the observed sample only. Keep required checks and the correctness verdict independent of timing.

For commit replay, repeat `--test <repo-relative-file>` to audit a fixed set of tracked tests. When present, `test_scope` is the sorted unique path list. All references to full runs, omitted files and verdicts are limited to that scope. Never infer repository coverage from a scoped audit.

Start with `codeblast audit-selection <repo> --discover --plan --json` for static triage. Inspect `base`, `candidates` and `executed: false`. Never count a candidate as a miss. A selected run with `evidence: "vitest-empty-notice"` used the supported legacy runner’s exact empty-selection notice.

Three deterministic queries over a graph built by `tsc` (TypeScript, function-level) and the
Python AST (file-level with typed-call upgrades). Every result carries the `file:line` where the
dependency actually occurs. The graph comes from the code, not from a model's reading of it.

| Situation | Command | What you get back |
|---|---|---|
| About to edit an exported symbol | `codeblast impact <db> "<symbol>" --json` | `guidance.review_first`, `guidance.run_tests`, conservative items and warnings |
| Finished a multi-file change; verifying scope | `codeblast change <repo> HEAD~1 HEAD --json` | Symbols and dependency edges added / removed / renamed |
| Need one merge-safety decision | `codeblast check-change <repo> <base> <head> --json` | Risk, decision, graph health, affected tests and recommended actions |
| Need to understand an unfamiliar repo | `codeblast archmap <db> --out arch.html` | Module → file → symbol map with cycle detection |
| Reviewing a PR | `codeblast pr-comment <repo> <base> <head>` | Markdown review comment; empty output when nothing structural changed |

Prerequisites: Node ≥ 22.13 or Bun ≥ 1.0 (`npx codeblast` works with no install); `python3` for Python
repos; the target repo's dependencies installed (missing `node_modules` turns external calls into blind spots).


For `check-change`, `affected_test_files` is a count and `affected_test_file_paths` is the sorted union of surviving tests reachable from changed files on either revision. Treat `unindexed_paths` and graph warnings as reasons to widen checks.

For an explicit selection audit on trusted projects only, use `codeblast audit-selection <repo> --discover --json` or `--base <ancestor> --head HEAD`. This executes tests with local permissions and shared dependencies. Review `results[].reference`, `files`, `runs`, `verdict`, `omitted`, optional `manifest_omitted` and `reason`. Exit 1 flags an omission. Exit 2 flags uncertainty or invalid setup. Exit 0 never proves safety. Keep full checks enabled. See [audit guide](docs/audit-selection.md).

Recommended agent loop:

```text
1. index the repository and check `failures == 0`
2. before editing: read `impact --json` and start with `guidance.review_first`
3. make the change
4. run `check-change --json` against base and head
5. run distinct files from `guidance.run_tests` / `affected_test_file_paths`
6. report `warnings`, blind spots, and every `via_file:via_line` evidence location
```

Never turn a `safe-to-review` routing result into “safe to merge”; the command routes attention and

`check-change --json` has `schema_version: "1"` and `engine_version`. Its exit codes are stable:

- `0`: analysis completed with no high-risk or graph-health warning;
- `1`: analysis completed but routes the change to review (`high` risk or incomplete graph);
- `2`: command, repository, worktree, or graph construction error.

`impact --json` also has `schema_version: "1"`; every guidance array is de-duplicated and sorted for
stable agent diffs. Treat the schema version as a compatibility boundary, not as a prose suggestion.

Machine-readable compatibility contract:

```text
impact --json: schema_version=1, guidance arrays sorted and de-duplicated
check-change --json: schema_version=1, engine_version, decision, risk, graph_health
exit 0: result complete and no high-risk routing
exit 1: result complete but review routing is required
exit 2: analysis or repository error; do not consume the result as evidence
```

When a future schema version appears, stop and read its contract before making decisions from fields
that are not explicitly understood. Do not silently fall back to prose parsing.

The formal schemas are committed at [`eval/check-change.schema.json`](eval/check-change.schema.json)
and [`eval/impact.schema.json`](eval/impact.schema.json). Version policy: within schema version `1`,
new optional fields may be added, but existing field meanings, enum values, array ordering, and exit
codes remain stable. A breaking field removal, type change, or enum change requires a new schema
version and an explicit migration note. Consumers must reject unknown schema versions rather than
guessing.

The supported agent-facing artifacts are the two version-one JSON contracts and the smoke command:
`bun run agent-smoke` (or `node eval/agent-workflow-smoke.mjs` after building). A consumer integration
should fail closed when the schema version is unknown, and should preserve the complete JSON artifact
alongside its human summary for later review.

Continuous evolution outputs:

```bash
bun run release-smoke          # package install and executable surface
bun run agent-smoke            # end-to-end safety JSON contract
bun run pilot-summary          # committed pilot graph/impact summary
bun run guidance-stability     # deterministic guidance sample
bun run validate-compatibility # compatibility sample boundary check
```

Each command should either produce a small machine-readable result or fail. Keep the result with the
release or compatibility evidence; a green test suite without a current evidence sample is not a
complete evolution cycle.
tests. The graph health and warning fields are part of the contract.
## Interpretation rules — read before running

These are the mistakes an agent makes with this tool. Each one has produced a wrong answer in practice.

1. **Never present the impact list as complete when `blind_spot_count > 0`.** A blind spot is any call or
   import static analysis could not resolve to an in-repo target: dynamic calls, unresolved calls, failed
   external resolution, subprocess boundaries, test-framework globals. Say "impact may be underestimated".
2. **Never drop the `file` channel to make the list shorter.** Items with `channel: "call"` are the
   high-confidence core (measured precision ≈ 0.70). Items with `channel: "file"` reach the target only
   through import / re-export edges. Cutting them raised precision but collapsed recall from 100% to 14%
   in a controlled run — tests often call the target from inside anonymous callbacks the call graph
   cannot see. Use `call` items as what to read first; use the full list as what to test.
3. **Never claim function-level precision for Python.** Python is file-level with typed-call upgrades;
   there is no zero-miss promise. Say so when reporting on a Python repo.
4. **`truncated: true` means the impact is wide** (over `--max`, default 500). Recommend the full test
   suite; do not enumerate a partial list as if it were the whole.
5. **`co_change_hints` are not impact.** They are files that historically changed together with the
   target but have no static edge (protocol pairs, config + consumer). Report them as "historically
   co-changed, worth a look", never as "affected".
6. **Cite `via_file:via_line`** when you tell the user something depends on the target. That is the
   real location of the dependency and can be opened to check.
7. **This is not a diagram generator.** `archmap` outputs facts for navigation. For a presentation
   diagram, feed its JSON to a rendering tool; do not ask codeblast to make it pretty.

## 1. Build the graph (required first; incremental afterwards)

```bash
codeblast index <repo-root> --db /tmp/graph.db
```

Auto-discovers every package `tsconfig.json` in a monorepo and ingests Python via AST. Re-running only
processes files whose content hash changed. Stdout is one JSON object — this is a real run of
`codeblast index` against [tRPC](https://github.com/trpc/trpc) at commit `66d0544` with the historical codeblast 0.3.0 benchmark

```json
{ "db": "/tmp/graph.db", "seconds": 5.2, "tsconfigs": 34, "files_indexed": 957, "files_skipped": 0,
  "nodes": 6248, "edges": 17072, "blind_spots": 14725, "failures": 0 }
```

Note that `blind_spots` is routinely large on a real TypeScript monorepo — it counts unresolved and
dynamic references, not errors. Judge graph health by `failures`, not by `blind_spots`.

Non-zero exit with `failures > 0` means the graph is incomplete — do not query it; report the failure.

## 2. Impact — what breaks if I change this

```bash
codeblast impact /tmp/graph.db "<symbol-name | full-id | file-path>" --json [--max 500]
```

Target forms: a bare symbol name (if ambiguous, the command lists candidates and exits 1 — pick the
full id and re-run), a full id `path/to/file.ts#Symbol` or `path/to/file.ts#Class.method`, or a file
path relative to the repo root.

Output (`--json`):

```ts
{
  target: string;                 // resolved full id
  truncated: boolean;             // hit --max; impact is wide
  blind_spot_count: number;       // unresolved calls/imports in the target's file (rule 1)
  items: Array<{
    id: string; name: string; kind: string; file: string; line: number;
    level: "direct" | "indirect" | "tests";   // 1 hop | 2+ hops | a test that reaches the target
    hops: number;
    confidence: "exact" | "conservative";     // weakest edge on the path; conservative = interface fan-out etc.
    channel: "call" | "file";                 // rule 2
    named_miss?: boolean;                     // file channel only: an import on the path did not name the target
    via_file: string; via_line: number;       // where the dependency occurs (rule 6)
  }>;
  co_change_hints: Array<{ file: string; co_commits: number; evidence: string }>;  // rule 5
  guidance: {
    review_first: string[];  // call-channel non-test nodes
    run_tests: string[];     // test file paths, de-duplicate before running
    conservative: string[];  // non-test file-channel nodes; never discard
    warnings: string[];      // truncation and blind-spot warnings
  };
}
```

The `guidance` object is a convenience projection of `items`; it does not add analysis results.
Use `review_first` for the initial callsite checklist, `run_tests` for the affected test files,
and `conservative` as the import/re-export safety net. `warnings` is non-empty when the result is
incomplete or the target file contains unresolved analysis. Always retain `via_file` and `via_line`
when reporting a dependency.

How to use it: `items.filter(level === "direct")` is the callsite checklist. `items.filter(level ===
"tests")` de-duplicated by `file` is the test set to run. Test-directory fixtures are included
conservatively; estimate test cost by distinct files, not item count.

`co_change_hints` is populated only after `codeblast cochange <repo> /tmp/graph.db` (optional).

## 3. Change — what structurally changed between two refs

```bash
codeblast change <repo-root> <ref-a> <ref-b> --json
codeblast change --dbs <a.db> <b.db> --json        # two graphs already built
```

Output when nothing structural changed: `{ "range": "...", "structural_changes": 0 }`. Otherwise:

```ts
{
  range: string; structural_changes: number;
  nodes_added: Node[]; nodes_removed: Node[];          // Node = { id, kind, name, file, line }
  renamed: Array<{ from, to, file, kind }>;             // matched rename, not counted as add + remove
  edges_added: Edge[]; edges_removed: Edge[];           // Edge = { src, dst, kind, file, line }
  modules: Record<string, { added, removed, renamed, edgesIn, edgesOut }>;
  impact: Array<{ symbol, kind, impact_nodes, affected_tests, truncated }>;   // per added/renamed symbol
}
```

Self-check after an edit: an unexpected entry in `edges_added` is a new dependency the task did not call
for; a non-empty `nodes_removed` under a "pure refactor" means something was dropped.

## 4. Architecture map

```bash
codeblast mermaid /tmp/graph.db                                   # Mermaid, for PR descriptions / docs
codeblast archmap /tmp/graph.db --out arch.html --repo-url <github-blob-url>   # interactive HTML
codeblast archmap head.db --impact "<symbol>" --out impact.html   # blast radius painted on the map
codeblast archmap head.db --diff base.db --out change.html        # structural diff painted on the map
```

Modules collapse by top-level directory; circular dependencies are drawn as red dashed edges; each
module shows its blind-spot count. The HTML drills module → file → symbol, and symbols link to source
lines when `--repo-url` is given. `--overlay codeblast.overlay.json` renames / merges / hides modules
(the file is meant to be committed; the map's ✎ mode generates it).

## 5. PR comment (CI)

```bash
codeblast pr-comment <repo> <base-sha> <head-sha> [--repo-url <url>]
```

Exit 0 with empty stdout when there is nothing structural to say — the workflow template in
`.github/workflows-template/codeblast.yml` posts a sticky comment only when stdout is non-empty.
Replayed over 50 real commits: 42 stayed silent, 87.5% of the comments posted were judged useful.

## Precision, stated

- TypeScript, function level: **zero missed impact within statically analyzable scope**, checked by
  mutation testing (inject a fault, run the real test suite, compare failing tests to the prediction).
  Two benchmarks: tRPC (vitest, 957 files) 28/28, graphql-tools (jest, 353 files) 10/10 — precision
  0.33–0.36 overall; the call channel alone is 0.702–0.918 (derived: min/max of the two per-benchmark
  means, see eval/). Both are hard gates in the weekly acceptance
  workflow, which opens an issue if either drops below 100%.
- Conservative edges over-approximate on purpose (an interface method call fans out to every implementer).
- Python: file-level; typed calls (`b = Builder(); b.method()`, annotated parameters) are function-level;
  untyped attribute chains fall back to file level and are recorded as blind spots.

In `inspect-ci --json`, `other_runner` gives the module and source line of a recognized alternate test import. Check suite membership before treating a cross-directory pair as a Vitest probe.
