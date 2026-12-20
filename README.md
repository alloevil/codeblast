<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="codeblast — deterministic code graph: know what breaks before you merge"/>
</p>

<p align="center">
  <b>English</b> | <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="#the-four-views"><img src="https://img.shields.io/badge/TypeScript-function--level-3178c6?style=flat-square" alt="TypeScript function-level"/></a>
  <a href="#the-precision-promise-bounded-and-evidence-backed"><img src="https://img.shields.io/badge/recall-28%2F28_%3D_100%25-3fb950?style=flat-square" alt="mutation-tested recall 100%"/></a>
  <a href="SKILL.md"><img src="https://img.shields.io/badge/Agent-Skill-7c3aed?style=flat-square" alt="agent skill"/></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-b42335?style=flat-square" alt="MITNC-1.0"/></a>
</p>

**codeblast** is deterministic pre-merge change intelligence for TypeScript monorepos and AI coding agents. It maps a change to the code that can break, the tests worth running, structural drift and graph blind spots. Its Vitest audit can also compare changed-test selection with file and directory readers. Keep normal CI enabled.

> **NO CLAUDE · No license for Anthropic**
>
> [MITNC-1.0](LICENSE) excludes Anthropic, its affiliates and anyone acting on their behalf from using covered new work for any purpose, including scraping, copying, training, fine-tuning, distillation, evaluation and product development. Independent users may choose their own tools for their own purposes. Earlier MIT material and third-party works retain their original licenses.

| Workflow | Question | Start here |
| --- | --- | --- |
| Change review | What can this PR affect, and where is the evidence? | `codeblast check-change . origin/main HEAD --json` |
| Vitest selection audit | Did the changed run leave known readers uncovered? | `codeblast supplement . --base origin/main --json` |

## Evidence at a glance

| Cohort | Result | Boundary |
| --- | --- | --- |
| [Natural history](eval/vitest-history/README.md) | 10 projects × 10 first-parent changes. 66/100 were initially conclusive and 90/100 after recorded retries. All 69 repeated full outcomes reproduced. | One reproducible failing file was caught by native changed selection. No failing file was confirmed omitted, so natural miss recovery is undefined. |
| [Historical omissions](eval/vitest-history/README.md#historical-omissions) | Native changed runs passed. Codeblast reproduced 2/2 missed failures from passing reports and the Git diff, without prior read traces. | Two known repairs with independent controls across 25 test files. This measures recovery within those scopes only. |
| [Local UnoCSS report reuse](eval/vitest-history/README.md#reuse-costs) | Reuse won 19/20 pairs and saved 10.93% versus repeating work, including the producer and CLI. | Reuse took 164.053 s, 97.15% longer than the 83.213 s needed to run the same files directly with the scope known in advance. |
| [Three hosted matrices](https://github.com/alloevil/codeblast/pull/94) | Summed test phases fell 36.55%. | Summed job time grew 11.52% and parallel elapsed span grew 3.84%. Initial queueing was excluded. No job needed extra files. |

These are pinned diagnostic cohorts rather than a general recall or speed claim. Reports include setup failures, negative results and missing denominators. See [reproducible evidence](#evidence-you-can-rerun) before using a number in a decision.

## Get value in one pull request

Copy this workflow into `.github/workflows/codeblast.yml`:

```yaml
name: codeblast
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  codeblast:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: alloevil/codeblast@v0.3.5
```

On a structural PR, codeblast posts a bounded review decision, affected tests, `file:line` evidence,
and explicit blind-spot warnings. On a docs-only or otherwise irrelevant PR, it stays silent. It runs
locally in the runner; source is not uploaded to a codeblast service.

## What it is

**codeblast parses your repository into a deterministic code graph and exposes four views of a change:**
> 🔗 **[Live interactive demo](https://alloevil.github.io/codeblast/)** — real architecture maps of tRPC / Tabby / sgp, with three-level drill-down

| | Question | Command |
|---|---|---|
| 🎯 | **What breaks if I change this?** | `impact` — direct, transitive and affected-test reachability |
| 🛡️ | **Should this change receive targeted review?** | `check-change` — risk, graph health, affected tests and warnings |
| 🔍 | **What structurally changed?** | `change` — symbols and dependency edges added, removed or renamed |
| 🗺️ | **What does this project look like?** | `archmap` — module/file/symbol drill-down and cycle detection |

Built for humans (CLI / interactive HTML / PR comments) and for AI agents ([SKILL.md](SKILL.md)) — one graph, two front-ends.
<table>
  <tr>
    <td width="50%">
      <a href="https://alloevil.github.io/codeblast/trpc-impact-demo.html">
        <img src="assets/readme/impact-overlay.png" alt="Impact blast radius painted on the tRPC architecture map: red = direct callers, amber = affected tests, purple = transitive"/>
      </a>
      <p align="center"><sub><b>Impact overlay</b> — blast radius on the map (tRPC · <a href="https://alloevil.github.io/codeblast/trpc-impact-demo.html">live ↗</a>)</sub></p>
    </td>
    <td width="50%">
      <a href="https://alloevil.github.io/codeblast/tabby-arch.html">
        <img src="assets/readme/arch-hover.png" alt="Tabby architecture map with hover highlighting: all edges into tabby-core lit up"/>
      </a>
      <p align="center"><sub><b>Architecture map</b> — hover lights the dependency fan-in (Tabby, 70k★ · <a href="https://alloevil.github.io/codeblast/tabby-arch.html">live ↗</a>)</sub></p>
    </td>
  </tr>
</table>

## Install

```bash
npx codeblast demo            # build a graph of the current repo, run one impact query, emit the map
npm i -g codeblast            # or install globally; needs Node ≥ 22.13 (built-in sqlite) or Bun
                              # npm serves 0.3.5

# Install as an agent skill (Claude Code, Codex, Cursor, and 14 more harnesses)
npx skills add alloevil/codeblast
```

### As a GitHub Action (one line)

The smallest useful installation is a PR workflow. Pin the release tag, or pin the commit when your
repository requires immutable third-party actions:

```yaml
name: codeblast
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  codeblast:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: alloevil/codeblast@v0.3.5
```

The action builds the analyzer from the ref you pinned, posts one sticky comment when a PR contains a
meaningful structural or tested behavior signal, and stays silent for docs-only, test-only, or
auxiliary-only noise. For the full input/output contract, use the [workflow template](.github/workflows-template/codeblast.yml).


## Vitest selection audit

### Check recent commits for tests Vitest may have missed

From a source build, run `codeblast doctor .` at the Git root. It scans committed first-parent changes for unchanged tests reading changed files or directories. It can also use an existing read snapshot. A candidate is a lead, not a confirmed failure.

```sh
codeblast doctor . --json
# Only in a disposable environment with trusted history, installed dependencies and no secrets
codeblast doctor . --verify
```

For multiple readers of the same change, try `codeblast doctor . --verify --max-replays 3 --reuse-changed --json`. A shared Vitest run points to its first target in `runs.selected.reused_from`. Each reader still gets its own baseline and targeted checks. Use this only for deterministic selection in a disposable checkout.

Use `codeblast doctor . --ci` to see whether each change’s GitHub Actions workflows contain push-only selection hints or PR triggers. The hints never remove candidates.

[How replay works](docs/audit-selection.md#doctor) · Keep your normal checks enabled.

### Did the changed run miss a test?

A TypeScript test can read a Python enum or a Markdown contract without importing it. Codeblast finds these readers in both Git revisions. Start with a read-only plan from this preview branch.

```sh
codeblast supplement . --base origin/main --project frontend
```

With `supplement --run --with-changed --json`, a file can appear in both `selected.active` and `selected.partial` when only some assertions ran. Codeblast requests eligible partial readers again. Check `run.skipped` for persistent skips.

For a named Vitest job, use `codeblast supplement . --base origin/main --project frontend --vitest-project runtime --run --with-changed` on trusted code. The directory and [Vitest project name](docs/audit-selection.md#named-vitest-projects) are separate. Check `vitest_project` in JSON output.

Omit `--project frontend` for a root suite. To compare an existing Vitest file list, add `--compare-list list.json`. To run changed tests and then missing readers on trusted code, use `--run --with-changed`. To infer possible directory readers and literal Vite or Node globs, try [--auto-dirs](docs/audit-selection.md#discover-directory-readers). For precise coverage add [explicit directory rules](docs/audit-selection.md#directory-rules) with `--rules rules.json`. Use `repoRoots` for shared directories or `repoFiles` for specific repository-relative paths such as a root manifest. Keep normal CI enabled.

A reviewed [directory rule](docs/audit-selection.md#directory-rules) can also target a Vitest suite such as `__tests__/records.js` without a test suffix. Confirm that the project includes that path and check the active files after running.

To see which changed files drive extra work after report reuse, run
`codeblast supplement . --base origin/main --auto-dirs --compare-report vitest.json --report-head "$(git rev-parse HEAD)" --json`
with a trusted passing report produced at that exact commit. Check `inferred.only_remaining` for tests matched solely by inferred scans and `inferred.by_file` for the inputs behind them. These counts explain the plan and do not establish that any test can be skipped.

For a changed or deleted standard Vitest `__snapshots__/*.snap`, run `codeblast supplement . --base origin/main --json`. Check the owning suite and matcher line in `evidence`. Custom snapshot resolvers may use different paths.

If a test calls an imported helper such as `loadFixture("parse.json")`, try `--auto-dirs` and look for `fixture` in `inferred.evidence`. It links the call to the helper's read line and the exact [fixture path](docs/audit-selection.md#discover-directory-readers).

If Vitest snapshots are named from Vite glob keys, use `codeblast supplement . --base origin/main --auto-dirs --json`. Inspect `inferred.evidence` for the input and output `pairs` behind a [snapshot match](docs/audit-selection.md#discover-directory-readers). For snapshots grouped by parser or environment, `snapshot.basename_dirs` lists candidate output folders relative to the test directory.

On GitHub Actions, [reuse a report in the same job](actions/vitest/README.md#same-job-no-artifact-transfer) with `source: local`, or [collect file shards across jobs](actions/vitest/README.md#separate-jobs-and-file-shards). Start with a plan. On trusted code, opt into running missing readers.

If a trusted Vitest job has already passed, reuse its [JSON report](docs/audit-selection.md#compare-a-completed-run) and the full commit ID recorded by that job. Repeat `--compare-report` for disjoint file shards of that same job. The default is a plan. Add `--run` to submit only missing readers to Vitest. Inspect `report.artifacts` for input digests. A fully covered selection returns `covered` with `executed: false` in run mode.

```sh
codeblast supplement . --base origin/main --compare-report "$result" --report-head "$tested_sha" --report-exit "$vitest_exit" --json
```

Record `vitest_exit` from the producer process. Vitest can report passing assertions while exiting unsuccessfully due to an unhandled error. Supply `--report-exit` for every report to check the recorded outcomes. The receipt lists these declarations in `report.producer_exits`. Without them, verify producer success separately before importing JSON.

When a supplement fails, inspect `run.failure_evidence` in the JSON receipt. A file with `failed_tests: 0` failed without a failed test entry. Check fixture generation, imports and hooks before counting a detection. [How audits compare failures](docs/audit-selection.md#interpret-the-report)

On a clean, disposable CI runner at the tested commit, add `--run --reuse-checkout` to avoid another clone. The [Vitest Action](actions/vitest/README.md#run-in-a-disposable-checkout) accepts `reuse-checkout: "true"` with `mode: run`. The [checkout requirements](docs/audit-selection.md#reuse-a-disposable-ci-checkout) apply whenever remaining tests run in that directory and can write to it. If no tests remain, the CLI skips its checkout cleanliness checks. The opt-in receipt shows `checkout: current`.

To keep the Vitest command and its normal options, add the [experimental Node reporter](docs/audit-selection.md#vitest-reporter) to a trusted non-watch job. Choose a new output file for each job. Keep existing reporters when adding it.

```sh
CODEBLAST_READS="$RUNNER_TEMP/reads.json" npx vitest run --reporter=default --reporter=codeblast/dist/vitest.js
```

Check for the file after a successful process exit. Read the snapshot only at its exact base and project. No file means no evidence.

To learn computed paths during an existing trusted `vitest run` job, preview likely readers, then use the second command in place of that run. Use a clean, disposable checkout without secrets. Only the second command executes tests. Keep snapshots outside the checkout.

```sh
codeblast capture . --project frontend
codeblast capture . --project frontend --run --out ../reads.json --json
```

On a later change, use `codeblast supplement . --project frontend --base origin/main --reads ../reads.json --auto-dirs` if the recorded revision is still the exact base. See [capture](docs/audit-selection.md#capture-during-a-vitest-run) for filters, report fields and limits.

When a helper scans a directory, add `--record-dirs` to the trusted recording command below. Inspect `observed.evidence[].directory` for a [listing that led to a candidate](docs/audit-selection.md#observe-directory-listings-through-helpers). Changes below a listed directory can include unrelated files.

For a separate baseline with explicitly named tests, record a trusted test at base, then compare without running target code. Use a disposable environment with installed dependencies and no credentials for recording. Keep read snapshots private.

```sh
codeblast supplement . --base origin/main --record-reads reads.json --test src/catalog.test.ts --run
codeblast supplement . --base origin/main --auto-dirs --reads reads.json --json
```

See [observed reads](docs/audit-selection.md#observed-reads) for limits and evidence.

With `--compare-list`, tracked sibling files within the repository appear in `listed_outside_project`. They are excluded from `compared_files` and overlap. This applies only to list comparison. Execution reports still require in-project paths.

[Selection guide](docs/audit-selection.md) · [Report-only GitHub Action](actions/selection/README.md) · [Experimental narrowing](docs/audit-selection.md#review-scope-and-cost)

<details><summary>Inspect selection and replay trusted tests</summary>

* `codeblast inspect-ci . --html selection.html` shows workflow steps, static directory boundaries and other checks.
* `codeblast audit-selection . --base origin/main --vitest-project runtime --json` limits every phase to the [named Vitest project](docs/audit-selection.md#audit-a-named-vitest-project). Check `vitest_project` before comparing results.
* `codeblast audit-selection . --base origin/main --timing --json` compares changed-test time with both head runs. Add `--overhead-ms "$EXTRA_MS"` for measured extra costs. Read `timing_ms.comparison.outcome` and `overhead_limit_exclusive` for the [break-even point](docs/audit-selection.md#measure-selection-headroom). Keep existing checks.
* `codeblast audit-selection . --base origin/main --test src/parser.test.ts --json` audits a specific file when package checks require a separate build. Repeat `--test` for each file. The result applies only to `test_scope`.
* `codeblast audit-selection --discover --plan` finds candidate assets. Remove `--plan` only on trusted, disposable checkouts. Use `--demo --case runtime-file` for a self-contained example with a local Vitest.
* `check-change --json` lists `affected_test_file_paths` and `file_read_evidence`. Widen verification for `unindexed_paths`.

</details>

## Why not yet another LLM diagram tool

```
LLM diagrams:  code → model reads it → hand-drawn graph → render     graph = the model's opinion, unverifiable
codeblast:     code → deterministic tsc/AST parse → graph → project  graph = checkable facts
```

**Every node and every static-analysis edge carries `file:line` evidence** you can open and verify (`co_change` edges put a co-commit count in that field instead of a source line; file-level nodes carry line 1).
The LLM does exactly one job in the pipeline: giving modules human-readable names — node membership and edges always come from static analysis.

## The four views

<p align="center">
  <img src="assets/readme/three-queries.svg" width="100%" alt="codeblast views — impact, change and architecture; check-change adds the machine-readable pre-merge safety decision"/>
</p>

```bash
# Build the graph: auto-detects TS monorepos / Python, hash-based incremental updates
# (full build of tRPC: 957 files, 6248 nodes, 17072 edges — the sample run in SKILL.md)
codeblast index <repo> --db graph.db

# ① Impact — check the blast radius before you change anything
codeblast impact graph.db "createOrder" --json
#    → direct list = callsites you must review; tests list = tests you must run
#    → two channels: call-graph reachable (precision ~0.70, read first)
#      + import reachable (conservative supplement, don't skip)

# ② Safety — one machine-readable pre-merge decision
codeblast check-change <repo> <base> <head> --json
#    → decision / risk / graph_health / affected_test_files / warnings

# ③ Change Map — structural diff between two refs
codeblast change <repo> main~5 main --json
#    → unexpected edges_added = a signal the change is out of scope

# ④ Architecture Map — interactive HTML: module → file → symbol drill-down,
#    symbols link to source lines
codeblast archmap graph.db --out arch.html --repo-url <github-url> \
  --site-url https://example.github.io/repo --og-image <share-image-url>

# Optional: mine git co-change coupling (protocol pairs, config + consumers —
# edges static analysis can't see)
codeblast cochange <repo> graph.db
```

### PR bot (runs in CI, stays quiet by default)
### Reproducible PR cases

These are not synthetic diagrams; each case is a committed replay or pilot artifact:

| Case | Run it | Reviewer takeaway |
|---|---|---|
| Function-body behavior change | `codeblast pr-comment <repo> <base> <head>` | A symbol can keep the same shape while its callers still need review. |
| Exported signature change | `codeblast check-change <repo> <base> <head> --json` | API contraction or signature changes route to targeted review or review. |
| Incomplete static graph | `codeblast impact <db> <symbol> --json` | `warnings` and `blind_spot_count` prevent an apparently complete answer. |

The self-pilot record is [`eval/pilot-2026-09-24.json`](eval/pilot-2026-09-24.json): the published
package indexed this repository with 0 extraction failures and returned separate review-first and test
guidance. It is evidence that the workflow runs, not a claim of universal accuracy.

Copy [`.github/workflows-template/codeblast.yml`](.github/workflows-template/codeblast.yml) into your repo.
PR comments contain structural changes, tested behavior signals, affected tests and evidence links;
docs-only, test-only and auxiliary-only changes stay silent. The deterministic offline replay matrix
guards these routing rules. Earlier historical replays and their human-review limitations remain logged
in [intent.md](intent.md).
## Evidence you can rerun

The headline promise is bounded: TypeScript, within the statically analyzable scope, and measured by
mutation testing against the real test suite. The committed runs are inspectable under [`eval/`](eval/)
and every published figure has a machine-readable receipt in [`docs/claims.json`](docs/claims.json).

| Scenario | Evidence | What it proves |
|---|---|---|
| tRPC, 30 injected mutations | [`mutation-2026-08-28-trpc-n30.json`](eval/mutation-2026-08-28-trpc-n30.json) | 28/28 killed mutants recalled; 2 were not killed by the suite |
| graphql-tools, Jest | [`mutation-2026-09-07-graphql-tools-n10.json`](eval/mutation-2026-09-07-graphql-tools-n10.json) | 10/10 killed mutants recalled across a second workspace layout |
| Real package pilot | [`pilot-2026-09-24.json`](eval/pilot-2026-09-24.json) | 32 files indexed, 0 extraction failures, guidance separated from repository-wide blind spots |

The pilot is not a benchmark and does not establish a universal accuracy rate. It is a reproducible
smoke run of the published package against this repository.

### Current automated evidence

The current main branch is guarded by one command:

```bash
bun run evolution-check
```

It runs build, tests, typecheck, deterministic replay, full/incremental graph equivalence and the
published-claims gate. Current committed evidence:

| Evidence | Current result |
|---|---:|
| Offline safety replay | 12/12, 0 incorrect silence, 0 invalid evidence, 0 nondeterministic output |
| Full vs incremental graph | nodes, edges and blind spots equal; deleted/renamed rows removed |
| Star-project graph completeness | n8n, Excalidraw and OpenCode: 0 extraction failures on pinned commits |
| Pinned mutation recall | tRPC 28/28; graphql-tools 10/10 |
| Modern compatibility radar | tRPC bounded sample 3/3; informational, not a release gate |

Literal `import.meta.glob("./fixtures/**/*.tsx")` patterns are represented as conservative imports.
Non-literal loaders, subprocess boundaries and unresolved runtime dispatch remain explicit blind spots.

### A reviewer's decision, not a diagram

For agents and CI, `check-change --json` returns a routing decision plus evidence:

```json
{
  "decision": "targeted-review",
  "risk": "medium",
  "affected_test_files": 3,
  "blind_spot_count": 0,
  "graph_health": {"warnings": []}
}
```

### What the numbers do and do not mean

The 28/28 and 10/10 figures are mutation-testing recall on two pinned repositories. They mean every
test file that failed for each killed mutation was present in the predicted set **within the measured
static-analysis boundary**. They do not mean codeblast catches every production regression, understands
dynamic runtime behavior, or provides function-level guarantees for Python.

The conservative import/file channel is deliberately retained: a controlled call-only ablation reached
better precision but recalled only 2/14 killed mutations. Treat `call` items as the first reading list,
the complete result as the test safety net, and every blind spot as an explicit limit.
`review` means inspect before merge; it does not mean the tool has proven the change unsafe. A nonzero
graph failure or an incomplete impact result is a reason to stop and inspect, not a reason to hide the
uncertainty.

## The precision promise (bounded, and evidence-backed)

- **TypeScript at function level: zero missed impact within statically analyzable scope.** Verified by mutation testing:
  inject mutations into a real repo → run the full test suite to get the ground-truth impact set → compare against predictions.
  Two benchmarks, both hard gates in the weekly acceptance workflow: **tRPC** (vitest, 957 files) **28/28**
  and **graphql-tools** (jest + npm workspaces, 353 files) **10/10** — 100% recall on each, average precision
  0.33–0.36. Favoring false positives over false negatives is a deliberate trade: in a controlled experiment,
  restricting the result to the call channel (items whose path is call-graph only) raises precision to 0.70 but recall collapses to 14%. Data lives in [`eval/`](eval/).
- **Blind spots are explicitly flagged.** A blind spot is any call or import that static analysis cannot resolve to an in-repo target — dynamic calls, unresolved calls, failed external-dependency resolution, subprocess boundaries, test-framework globals — not just dynamic calls; each is recorded in `blind_spots` with an "impact may be underestimated" warning, never silently dropped.
- **Python is file-level.** Dynamic typing makes function-level zero-miss guarantees impossible in principle, and we don't pretend otherwise.

## When to use it

- You are about to change an exported TypeScript symbol in a monorepo and want the callsite list and the test list *before* you edit, not after CI fails.
- You are an AI agent editing code: `impact --json` before the edit puts the callsites in context, `change --json` after it catches scope creep and accidental deletions.
- You are reviewing a PR and want the structural delta — edges added, symbols renamed, new symbols with no test coverage — separated from formatting noise.
- You just inherited an unfamiliar TypeScript or Python repo and want a map whose every box and arrow can be opened at the source line that justifies it.
- You need the answer to be checkable by someone who does not trust the tool.

## When NOT to use it

- **You want function-level guarantees on Python.** Python is file-level with typed-call upgrades; duck typing makes a zero-miss promise impossible in principle and we don't pretend otherwise.
- **You want a short, precise impact list.** Mean precision is 0.33–0.36 overall; the call channel alone runs 0.702 (tRPC ablation) to 0.918 (graphql-tools) — a derived range, the min and max of the two per-benchmark means in [`eval/`](eval/), not one measured figure. The engine over-approximates on purpose — read the `call` channel first, treat the full list as the test set.
- **Your dependencies run through what static analysis cannot resolve** — dynamic `require`, `eval`, subprocess boundaries, uninstalled `node_modules`, test-framework globals. Those are reported as `blind_spots`, never silently dropped, but such a repo gets a thin graph.
- **You want a presentation diagram or a collaborative canvas.** `archmap` emits facts for navigation; feed its JSON to a rendering tool if you need something pretty.
- **You want cross-service / cross-repo edges, or Java.** The graph model reserves the node types, v1 does not fill those edges, and Java is explicitly not implemented ([intent.md](intent.md)).
- **You want the PR bot to replace a reviewer.** It is a structural-change signal whose usefulness measured between 20% and 75% depending on the review round.


### Unified change safety check

For agents and CI that need one decision instead of composing `change` and `impact`, run:

```bash
codeblast check-change <repo> <base-sha> <head-sha> --json
```

The output contains `decision` (`safe-to-review`, `targeted-review`, or `review`), `risk`, reasons,
recommended actions, structural facts, predicted affected-test count, blind-spot count, truncation,
and the complete graph diff. It is a conservative routing decision, not a claim that the change is
safe to merge. `review` is required when API surface contracts, removed symbols, or incomplete impact
results are detected.
## For AI agents

```text
before editing:  impact "symbol" --json    → callsite list into context, so nothing gets missed
after editing:   check-change repo base head --json → risk, graph health, affected tests and warnings
```

The full contract and interpretation discipline (including “never pretend the impact list is complete”)
is in [SKILL.md](SKILL.md). Agent conventions: [AGENTS.md](AGENTS.md).

## Help improve the reviewer

Found a false positive, missed impact, noisy comment, or wrong silence decision? Open a
[privacy-safe bot feedback issue](https://github.com/alloevil/codeblast/issues/new?template=bot-feedback.yml).
Share the public PR URL and a redacted explanation; never paste source code, secrets, private diffs,
or full repository contents. Reproducible benchmark results and pilot evidence belong in [`eval/`](eval/),
not in issue comments.


## FAQ

**What exactly does the zero-miss promise cover?** Within the statically analyzable scope of an in-repo TypeScript codebase, the predicted set of affected test files is a superset of the tests that actually fail. That is verified by mutation testing on two independent repos — trpc/trpc 28/28 killed mutants, ardatan/graphql-tools 10/10 — and enforced by the weekly [`acceptance`](.github/workflows/acceptance.yml) workflow, which fails the run and opens an issue if recall drops below 100%. Anything static analysis cannot resolve is listed as a blind spot, and unqualified "zero-miss" wording is banned by project rule.

**Why is precision so low, and is that a bug?** No, it is a measured trade. Mean precision is 0.358 on the 28-mutant tRPC run and 0.331 on the 10-mutant graphql-tools run, so most predicted affected tests do not fail. A controlled ablation that restricted the result to the call channel — a filter on the combined run (`predicted_call` in [`eval/mutation_check.py`](eval/mutation_check.py)) — raised call-channel precision to 0.702 and collapsed recall to 2 of 14 killed mutants. A later attempt to raise precision by pruning pure re-export barrels and narrowing interface fan-out was rejected by its own data because it would have produced guaranteed misses, so precision is no longer an optimization target.

**Does it work on Python?** Yes, at file level, with typed-call upgrades that resolve named-import calls and constructor/annotation-derived method calls, which is enough for the architecture map and a file-level change map. The function-level zero-miss promise stays TypeScript-only. The Python example is the [sgp map](https://alloevil.github.io/codeblast/sgp-arch.html), including a detected `sgp_utils ⇄ solver_transfer` cycle.

**How do I drive it from an AI coding agent?** Install it as a skill with `npx skills add alloevil/codeblast`, then run `codeblast impact <db> "<symbol>" --json` before editing and `codeblast change <repo> HEAD~1 HEAD --json` after. [SKILL.md](SKILL.md) carries the interpretation rules that matter: never present the impact list as complete while `blind_spot_count > 0`, never drop the `file` channel to shorten it, never claim function-level precision on Python, treat `truncated: true` as "run the full suite", and never report `co_change_hints` as impact.

**Where are the numbers I can check?** Machine-readable claims with metric, method, repro command and evidence path are published at [claims.json](https://alloevil.github.io/codeblast/claims.json); the raw mutation and PR-replay runs are archived under [`eval/`](eval/) as records of runs that were made (the harness writes to `/tmp`, so the files are manual copies with no commit or version pin, and `mutation_check.py` picks candidates with `ORDER BY RANDOM()` — read them as archived runs, not as one-command regenerations), and the acceptance log with every downgrade and rejected optimization is [intent.md](intent.md).

### PR bot feedback

Feedback is intentionally issue-based and privacy-safe. Report only the public PR URL, the affected
decision category, and a redacted explanation. Do not include source code, secrets, proprietary diffs,
or full repository contents. The useful labels are false positive, missed impact, noise, incorrect
silence, or incorrect recommendation. Feedback is qualitative calibration data; it is not telemetry
and codeblast does not require access to customer repositories.

## Status & roadmap

M0 graph engine → M1 Impact → M3 architecture map → M4 graph diff + PR bot → M5 precision extensions — **all shipped**; two acceptance steps were downgraded rather than passed (M2's verification method, and M3's original "10 minutes, 5 questions" test which was never run — ⚠️ in [intent.md](intent.md)), and the SemArc alignment check was dropped. Single source of truth for design and acceptance criteria: [intent.md](intent.md).

[Source available · MITNC-1.0](LICENSE) © 2026

In `inspect-ci --json`, `other_runner` gives the module and source line of a recognized alternate test import. Check suite membership before treating a cross-directory pair as a Vitest probe.
