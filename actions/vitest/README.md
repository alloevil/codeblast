# Reuse Vitest results across GitHub Actions jobs

Keep the existing test jobs and their exit codes. Add `prepare` before a trusted Vitest step and `publish` immediately after it. A dependent job can then plan extra tests from all file shards without passing around paths or commit IDs.

Use disposable Linux runners, a clean checkout at the workspace root, read-only permissions and no secrets. Only use this with trusted jobs and artifacts. Never run untrusted pull request code in a privileged workflow. The separate [selection action](../selection/README.md) remains a static alternative without artifact transfers.

## Start with a plan

Replace each `REVIEWED_COMMIT` with the same reviewed Codeblast commit containing this action. This example uses a root npm project with Vitest, a single configuration and a changed-test job on a trusted branch. Adapt the base to your workflow and keep your existing reporters and filters. Use a runner with a supported Node version for both jobs.

```yaml
name: Vitest reader review
on:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  changed:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1
        with:
          node-version: 24
      - run: npm ci
      - uses: alloevil/codeblast/actions/vitest@REVIEWED_COMMIT
        with:
          mode: prepare
      - id: tests
        env:
          BASE: ${{ github.event.before }}
        run: |
          npx vitest run --changed "$BASE" --reporter=default --reporter=json \
            --outputFile.json="$CODEBLAST_REPORT"
      - uses: alloevil/codeblast/actions/vitest@REVIEWED_COMMIT
        with:
          mode: publish
          outcome: ${{ steps.tests.outcome }}
  readers:
    needs: changed
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1
        with:
          node-version: 24
      - id: review
        uses: alloevil/codeblast/actions/vitest@REVIEWED_COMMIT
        with:
          mode: plan
          base: ${{ github.event.before }}
          auto-dirs: "true"
```

`github.event.before` must be a real commit available in the checkout. For a new branch or rewritten history, choose a reachable comparison base. For a trusted pull request use the same checkout ref in both jobs. GitHub's merge checkout can differ from the branch tip.

### File shards and projects

- In `prepare`, set `shard` to the one-based matrix index and `shards` to the total. Match your actual Vitest file partition. Pass the same total to `plan` or `run`. Omit both for an unsharded job.
- Set the same `project` (such as `frontend`) and `suite` in prepare and the consumer. Run Vitest from that project directory. Use a unique suite label of letters, digits, underscores or hyphens per configuration. Publish reads the prepared context automatically.
- Use a separate job per shard and a consumer that `needs` every producer. Run all producers again when retrying a workflow. A different attempt cannot reuse earlier results. Missing JSON, including a runner that produces no report on an empty selection, stops publication. Repeated test paths across shards are rejected.
- Supply `reads` only for a trusted base read snapshot in the runner temporary directory. Use `auto-dirs` for inferred readers. Neither option enables narrowing.

### Run the remaining tests

After reviewing a plan, install the matching project dependencies in the consumer and change `mode: plan` to `mode: run`. The action builds the pinned CLI and calls [supplement](../../docs/audit-selection.md#compare-a-completed-run) in the consumer. It submits only remaining files to the installed Vitest in a fresh checkout. Inspect `run.additional` for extra file filter matches. A failed supplement or incomplete execution fails the step. A covered plan in run mode returns `covered` without starting Vitest. Keep the original checks required.

Use run mode only when the project works with its default Vitest configuration. The supplemental command does not reproduce arbitrary CI flags, setup commands or matrix axes. Avoid test-name filters, retries mixed into one shard set, generated or modified test files, and unrelated suites. Keep the Vitest step's exit code intact. Never pass a literal success value or use a step that masks failures.

### Evidence and limits

`prepare` reserves a fresh report path in `CODEBLAST_REPORT`. `publish` checks the step outcome, actual Git HEAD, tracked changes and Vitest report, then uploads a short-lived artifact containing repository-relative context, project-relative test paths, assertion statuses, counts and digests. Original logs, absolute checkout roots, assertion titles and stack traces stay local. File names can still be sensitive. Only use this where your repository may store these artifacts.

The consumer matches repository, run, attempt, actual Git commit, project, suite, shard count and index. The original report digests in `producer.sources` and the compact report digests in `report.artifacts` are ordered by shard. These checks catch accidental mix-ups. They cannot establish that a producer is honest or that untracked inputs, dependencies and configuration are identical.

The action outputs `status`, `overlap` and `remaining` counts or status text, plus `report`, a local JSON receipt path. The job summary contains counts, status and commit only. The receipt can contain project paths and stays local. A successful step never certifies the full CI run.
