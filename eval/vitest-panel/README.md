# Vitest selection and reuse panel

This is a small, targeted diagnostic panel. Two suites use nearly identical Markdown snapshot conventions. It cannot estimate a population-wide miss rate.

## Recheck the evidence

Hosted `PANEL` logs include the initial and supplemental paths (`selected_files` and `extra_files`), CLI wall time (`tool_ms`) and internal `timing_ms` when available. Compare paths across strategies before attributing savings to report reuse. Job and workflow durations include setup that the test timer excludes.

Run `python3 eval/vitest-panel/check.py` to verify the normalized observations in [samples.json](samples.json). The script recomputes file counts and checks the independent failure IDs against the supplemental digest. Paths and test names are public upstream identifiers. No original console output or machine paths are required.

- **Natural history.** For each project take the latest commit touching src in the scanned history and compare its parent and head. Run the control independently, then Vitest with `--changed <parent> --passWithNoTests`. The Markdown projects use their full Vitest suites. Rou3 uses the three files listed in its natural control. No control failed. The denominator for natural miss recovery is empty.
- **Snapshot rollback.** On a separate pinned revision, restore the existing snapshot files modified by the latest snapshot edit from the commit before that edit. This is an intentional stale-output mutation. It is not an upstream bug. Check the baseline, then run changed selection and two independent controls. Run the supplement with the changed report and restore and retest the baseline. The held-out failure set comes from the control, independently of Codeblast. The cases informed the fix, so treat them as regression tests.
- All Markdown test files were included. For Rou3 an exploratory run across fifteen files timed out in tests in `find.test.ts` and `regexp.test.ts`. It is excluded from the metrics. The separate rollback control is limited to `test/find-all.test.ts` and `test/find.test.ts`, run with `--maxWorkers=1`. Do not generalize to the whole router suite.

The unit is a project and failing file pair per mutation. `previous_plan_hits` checks the eligible remaining files on Codeblast `2fdc0f0`. `reproduced_files` checks that the new plan included the files and the executed supplement reproduced the full control's failure-ID digest. The prior plan was not re-executed as a supplemental run. The two changes to Markdown handling exercise the same underlying mechanism.

### Reproduce in disposable checkouts

Use Node 24, the individually pinned commits in the JSON and isolated Linux directories with no credentials. Install test dependencies separately with scripts disabled. For Markdown use `npm ci --prefix eval/vitest-panel --ignore-scripts` from this repository and link that node_modules into the target. For the scoped Rou3 tests use Vitest 5.1.2 and oxfmt 0.74.0. Use the same dependencies across each pair. These are isolated test environments, not the upstream release pipelines.

In a clean clone with both commits available, switch to the rollback base, run the baseline, then use `git restore --source=<source> --staged --worktree -- <replaced files>`. Verify `git write-tree` equals the recorded tree. Make a local detached commit. Run each test command with `CI=true`, `--reporter=json` and a fresh `--outputFile` outside the checkout. Run the same explicit scope for changed and control commands. Compare the successful changed report using the source-built CLI:

```sh
node "$tool/dist/bin.js" supplement . --base "$base" --auto-dirs --run --json \
  --compare-report "$changed_report" --report-head "$(git rev-parse HEAD)"
```

An exit of 1 is expected for the controlled rollback. Restore the base and repeat the baseline. For a natural pair use its recorded parent and head and omit the mutation.

## Wall time

[Vitest comparison](../../.github/workflows/vitest-panel.yml) runs pinned historical versions of both Markdown projects and [Hookable](https://github.com/unjs/hookable/commit/20fc8cd9f9f479693a76bf71b708005941b7e865) on GitHub-hosted Linux runners. Hookable is a natural change to a hook dispatcher and its tests. Use the same locked harness as for Markdown, including esbuild for the bundle-size checks. This timing sample is separate from the rollback panel. `directory_only` counts planned files matched only by inferred scans after comparison and is null for the full arm. Each arm uses a separate clean job. The shared test harness, checkouts and installation count towards total job time. Only Codeblast arms install Bun and build the CLI.

- `full` runs all Vitest tests directly.
- `repeat` runs the existing changed command and then Codeblast with `--run --with-changed`, paying for a second changed run.
- `reuse` runs the same initial command and passes its JSON to Codeblast with `--run`.

Measure each job from GitHub's started_at to completed_at, excluding queue time. The PANEL log line also reports elapsed time inside the test phase, including CLI startup, Git analysis and execution. Use one minus the ratio of summed durations over matching successful jobs. Compare reuse separately against repeat and full. Report negative savings. A full run offers broader coverage. Use repeated runs before drawing performance conclusions. The workflow measures the CLI, excluding composite-action setup and cross-job artifact transport.

### Controlled checkout comparison

The `mdc-controlled` jobs use the same pinned Markdown checkout and harness. Each makes a private clone, runs a green baseline, changes a file snapshot and appends a comment to an unrelated bracket test to keep native selection nonempty. Independent full runs must agree on the failing snapshot assertion. Each consumer must recover its exact failure digest, leave the working tree clean and restore a passing parent. Count this as one controlled omission across all strategies and reruns. It is excluded from natural-history rates.

Run `python3 eval/vitest-panel/measure.py /absolute/path/to/mdc checkout-current` or substitute `checkout-repeat` or `checkout-reuse`. Use the pinned MDC revision in the workflow and link its ignored node_modules to the installed panel harness. Each `CHECKOUT` timer includes a new passing producer, CLI startup, Git analysis and the supplemental run. Repeat also reruns native selection. Reuse uses the report with a fresh clone. Current uses the report in place. Job durations also include checkout, installation, build and independent controls. Compare matched jobs separately from the original PANEL arms. These jobs exercise the CLI. The artifact workflow separately tests Action behavior.
