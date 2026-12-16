# Reuse Vitest results in GitHub Actions

Keep your existing test jobs and their exit codes. Use a local report for an unsharded job. For multiple jobs, publish each shard and collect them in a dependent job. Both paths use the actual checked-out commit.

Use disposable Linux runners, a clean checkout at the workspace root, read-only permissions and no secrets. Only use this with trusted jobs and artifacts. Never run untrusted pull request code in a privileged workflow. The separate [selection action](../selection/README.md) remains a static alternative without artifact transfers.

Replace each `REVIEWED_COMMIT` with the same reviewed Codeblast commit containing this action.

Set up a [supported Node runtime](../../package.json) with npm and Git before calling the action. All modes run from the pinned source with Node's built-in TypeScript stripping. Prepare and publish require no dependency installation. Plan and run install only the [locked TypeScript compiler](runtime/package-lock.json) in a fresh runner temporary directory with lifecycle scripts disabled. Allow npm registry access or prefill the npm cache. The directory is removed when the step exits. The action needs no Bun setup or CLI build. Your job supplies project dependencies and runs the original Vitest command.

## Same job, no artifact transfer

In a trusted push workflow after checkout with full history and dependency installation, add the following steps. Keep your normal Vitest flags and add JSON alongside the existing reporters. Supply a reachable base commit.

```yaml
- uses: alloevil/codeblast/actions/vitest@REVIEWED_COMMIT
  with:
    mode: prepare
- id: tests
  env:
    BASE: ${{ github.event.before }}
  run: |
    npx vitest run --changed "$BASE" --reporter=default --reporter=json \
      --outputFile.json="$CODEBLAST_REPORT"
- id: review
  uses: alloevil/codeblast/actions/vitest@REVIEWED_COMMIT
  with:
    mode: plan
    source: local
    outcome: ${{ steps.tests.outcome }}
    base: ${{ github.event.before }}
```

Set `source: local` **only** on the plan or run step. Omit publish. For a subproject, pass the same `project` and `suite` on prepare and review and use that working directory for Vitest. Local mode requires the prepared report from the same job and checkout. It never searches for older files or downloads artifacts. The action reuses installed target dependencies for `mode: run`.

## Separate jobs and file shards

The default source is `artifacts`. Add `publish` after Vitest and a dependent job to collect reports. This example uses a root npm project with Vitest, a single configuration and a changed-test job on a trusted branch. Adapt the base to your workflow and keep your existing reporters and filters. Use a runner with a supported Node version for both jobs.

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

On failure the summary counts failed tests and files without failed test entries separately. Inspect `run.failure_evidence` in the receipt to locate those files. A collection error can point to missing generated data in a fresh checkout. It still fails the job.

After reviewing a plan, install the matching project dependencies in the consumer and change `mode: plan` to `mode: run`. The action calls [supplement](../../docs/audit-selection.md#compare-a-completed-run) in the consumer. It submits only remaining files to the installed Vitest in a fresh checkout. Inspect `run.additional` for extra file filter matches. A failed supplement or incomplete execution fails the step. A covered plan in run mode returns `covered` without starting Vitest. Keep the original checks required.

Use run mode only when the project works with its default Vitest configuration. The supplemental command does not reproduce arbitrary CI flags, setup commands or matrix axes. Avoid test-name filters, retries mixed into one shard set, generated or modified test files, and unrelated suites. Keep the Vitest step's exit code intact. Never pass a literal success value or use a step that masks failures.

### Evidence and limits

`prepare` reserves a fresh report path in `CODEBLAST_REPORT`. `publish` checks the step outcome, actual Git HEAD, tracked changes and Vitest report, then uploads a short-lived artifact containing repository-relative context, project-relative test paths, assertion statuses, counts and digests. Original logs, absolute checkout roots, assertion titles and stack traces stay local. File names can still be sensitive. Only use this where your repository may store these artifacts.

The consumer matches repository, run, attempt, actual Git commit, project, suite, shard count and index. `producer.source` records `local` or `artifacts`. For a local report, `producer.sources` and `report.artifacts` both contain the digest of the original file. For transferred reports, the original report digests in `producer.sources` and the compact report digests in `report.artifacts` are ordered by shard. These checks catch accidental mix-ups. They cannot establish that a producer is honest or that untracked inputs, dependencies and configuration are identical.

The action outputs a `status` string, `overlap` and `remaining` file counts, plus `report`, a local JSON receipt path. The job summary contains counts, status and commit only. The receipt can contain project paths and stays local. A successful step never certifies the full CI run.

## Run in a disposable checkout

For trusted jobs with `mode: run`, add `reuse-checkout: "true"` to the **consuming** step to run missing readers in the current workspace. This works with local reports and downloaded shards. By default supplemental execution uses a fresh clone. Leave reuse off when the workspace contains generated inputs, untracked tools, or concurrent writers.

When supplemental tests remain, the checkout must be clean at the tested commit, including untracked files visible to Git. The [CLI checks](../../docs/audit-selection.md#reuse-a-disposable-ci-checkout) run before execution and again after tests return. When no tests remain, the CLI skips these execution checks. The action still verifies the workflow identity, commit and tracked files. Standard Vitest and Vite config files in the launch directory must be tracked regular files whenever a supplement runs, even when Git ignores them. Other ignored inputs remain outside this check. Tests can write files and the action does not undo writes. Discard a workspace after supplemental execution. The receipt includes `checkout: current`. Keep all required checks enabled.
