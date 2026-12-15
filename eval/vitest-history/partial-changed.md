# Mixed activity in the native changed run

Local comparison on 2026-12-15 with Node 24.24.0 and preloaded Vitest 4.1.11, two workers.
No hosted candidate or upstream environment reproduction. Keep ordinary CI.

## Controlled file-level reuse regression

In a disposable [birpc checkout](https://github.com/made-in-common/birpc/commit/7f1fa1b4c2fcd9fb673c3511300deedea573b1cf)
configure Vitest test.env.IS_CHANGED from String(process.argv.includes('--changed')).
Add probe.test.ts containing a passing test and a second test skipped only for IS_CHANGED=true
that expects the trimmed contents of input.txt to equal green. Commit a green input,
then change it to red and append a comment to probe.test.ts.

Run Vitest with that file directly on the parent, with --changed HEAD^ on the child,
twice directly on the child, and again on the parent. Both parent runs passed two,
changed passed one and skipped one. Both child controls failed the same assertion.
On the child run codeblast supplement --base HEAD^ --with-changed --run --json.
Main 040dbbf counted the file as overlap and exited zero in 1705 ms.
The candidate reported selected.partial and caught the same failure in 2939 ms.
This is one controlled recovery. The file was selected, so it does not contribute
to the historical omitted-file denominator. See eval/selection-smoke.mjs for the
packaged regression test. A permanent skip can persist on the second run.

## Natural history and timing limits

On [7f1fa1b](https://github.com/made-in-common/birpc/commit/7f1fa1b4c2fcd9fb673c3511300deedea573b1cf)
and [6b89174](https://github.com/made-in-common/birpc/commit/6b891740de348a82c69dbd38310d1ec822c7640b)
use the same five legs above, with all nine tracked test/*.test.ts runtime files
excluding exports.test.ts (requires a built package and additional export tooling).
Pass the paths explicitly, --bail=0 and --reporter=json. Compare sorted path,
fullName and status tuples for each pair of parent and child controls.
Both ranges completed, one on the first attempt. On the first range the initial
child control failed $call and a parent retry failed broadcast optional. A later
complete attempt passed 22 on the parent and 24 on both changed and child runs.
The second range passed 24 on both revisions. Changed selected only group.test.ts
with three passes. All 21 remaining assertions passed in both controls. No
repeatable failing omission. Intermittent assertions make both ranges unsuitable
as a stable performance baseline.

On 6b89174 explicitly map src/group.ts to the nine files with repoFiles (synthetic
fan-out). Alternate direct/producer/reuse/repeat with producer/repeat/reuse/direct.
The producer runs the changed leg. Repeat runs supplement --run with the rules.
Reuse adds --compare-report and --report-head for that successful producer.
Include CLI startup, checkout, planning, execution and local gzip transfer.
Only one of four timed rounds passed all legs. Two direct runs and one producer
failed assertions. In the complete round producer 1171 ms plus repeat 3305 ms
compared with producer plus 2707 ms reuse plus 4.98 ms transfer, against 3224 ms
direct. Concurrent smoke tests, no install, queue or remote transfer. No general
CI savings estimate. Next isolate timing-dependent assertions and repeat on a
quiet runner without changing the original suite.
