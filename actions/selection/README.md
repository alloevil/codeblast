# Review Vitest selection in GitHub Actions

This optional composite action builds Codeblast from the action ref and reads committed Git files. It does not install the target project's dependencies, execute target tests, post comments or narrow the candidate set. Review a pinned release or commit containing this directory before use. The preview is local until published.

```yaml
name: Review selection
on: pull_request
permissions:
  contents: read
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: alloevil/codeblast/actions/selection@REVIEWED_COMMIT
        id: readers
        with:
          base: ${{ github.event.pull_request.base.sha }}
          head: ${{ github.event.pull_request.head.sha }}
          project: frontend
```

Replace the ref placeholder with a trusted commit before running. The example compares the two specified tips. For a branch-only comparison pass a resolved merge base instead. Omit project for root suites. The optional list input accepts an absolute file path inside the runner temporary directory. Use a Vitest file list produced for the same revision and project. With no list the summary marks overlap unknown.

Outputs are report (a local JSON path), candidates and additional. The job summary contains counts only. The report may contain private project paths. Run this in a separate job because it sets up Node and Bun. Keep required checks enabled.

Set `auto-dirs: "true"` to include inferred directory readers. The optional `reads` input accepts an absolute path under the runner temporary directory. Supply a read snapshot generated separately from trusted tests at the exact base and project. This action never records reads. Reject untrusted artifacts. A matching commit identifier cannot authenticate the producer. The observed count is measured before list comparison and can include manual candidates.
