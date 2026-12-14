import path from "node:path";
import { createHash } from "node:crypto";

type FailureEvidence = { file: string; failed_tests: number; digest?: string };
export type Run = {
  evidence?: "vitest-empty-notice";
  exit: number;
  files: string[];
  failed: string[];
  passed: number;
  skipped: number;
  /** Digest of the runner's sorted failure IDs, excluding timing and stack traces. */
  failures: string;
  /** Failed Vitest test entries per file. Suite errors alone have no test digest. */
  failure_evidence?: FailureEvidence[];
};
export type Verdict = "missed" | "partial" | "detected" | "no-failure" | "inconclusive";
export type Outcome = { verdict: Verdict; omitted: string[]; reason: string };
export type Trial = { baseline: Run; selected: Run; full: Run; repeat: Run; restored: Run };

function requireReport(condition: unknown): asserts condition {
  if (!condition) throw new Error("invalid, incomplete or inconsistent Vitest JSON");
}

function digest(ids: string[]): string {
  return createHash("sha256").update(JSON.stringify(ids.sort())).digest("hex");
}

export function failureSummary(rows: FailureEvidence[]): string {
  const tests = rows.reduce((n, row) => n + row.failed_tests, 0);
  const suites = rows.filter(row => !row.failed_tests).length;
  return "Failed tests: " + tests + ". Failed files without a failed test: " + suites + "." +
    (suites ? " Check collection, setup and teardown before counting detections." : "");
}

export function parseReport(
  data: unknown, root: string, exit: number,
  scope?: { files: ReadonlySet<string>; selected: boolean },
): Run {
  const report = data as {
    success: boolean;
    numTotalTests: number;
    numFailedTests: number;
    numPassedTests: number;
    testResults: { name: string; status: string; assertionResults: { status: string; fullName: string }[] }[];
  };
  requireReport(
    report && [0, 1].includes(exit) && report.success === (exit === 0) && Array.isArray(report.testResults),
  );
  const files = new Set<string>(),
    evidence = new Map<string, FailureEvidence>(),
    ids: string[] = [];
  let passed = 0,
    skipped = 0,
    failedTests = 0;
  for (const file of report.testResults) {
    requireReport(file && typeof file.name === "string" && file.name && Array.isArray(file.assertionResults));
    const name = path.relative(root, path.resolve(root, file.name)).split(path.sep).join("/");
    requireReport(name && name !== ".." && !name.startsWith("../") && !files.has(name));
    // Vitest file filters can match substrings. Check what actually ran.
    if (scope && !scope.files.has(name)) throw new Error("Vitest returned a file outside --test scope");
    files.add(name);
    requireReport(["passed", "failed", "pending", "skipped"].includes(file.status));
    const start = ids.length, priorPassed = passed;
    for (const test of file.assertionResults) {
      requireReport(test && typeof test.fullName === "string");
      if (test.status === "failed") {
        requireReport(file.status === "failed");
        ids.push(JSON.stringify([name, test.fullName]));
        failedTests++;
      } else if (test.status === "passed") passed++;
      else if (["skipped", "pending", "todo", "disabled"].includes(test.status)) skipped++;
      else requireReport(false);
    }
    if (scope && passed === priorPassed && ids.length === start)
      throw new Error("no active tests in scoped file " + name);
    if (file.status === "failed") {
      const count = ids.length - start;
      evidence.set(name, { file: name, failed_tests: count, ...(count ? { digest: digest(ids.slice(start)) } : {}) });
      // Preserve the original run digest, including its file-only sentinel.
      if (!count) ids.push(JSON.stringify([name]));
    }
  }
  if (scope && !scope.selected && files.size !== scope.files.size)
    throw new Error("Vitest did not run every --test file");
  const failed = [...evidence.keys()].sort();
  requireReport(
    failed.length > 0 === (exit === 1) &&
      report.numTotalTests === passed + skipped + failedTests &&
      report.numPassedTests === passed &&
      report.numFailedTests === failedTests,
  );
  return {
    exit,
    files: [...files].sort(),
    failed,
    passed,
    skipped,
    failures: digest(ids),
    ...(failed.length ? { failure_evidence: failed.map(file => evidence.get(file)!) } : {}),
  };
}

export function inconclusive(reason: string): Outcome {
  return { verdict: "inconclusive", omitted: [], reason };
}

export function classify({ baseline, selected, full, repeat, restored }: Trial): Outcome {
  if (baseline.exit || restored.exit || !baseline.passed || !restored.passed)
    return inconclusive("baseline or restored suite failed or ran no assertions");
  if (JSON.stringify(baseline) !== JSON.stringify(restored)) return inconclusive("baseline did not reproduce");
  if (JSON.stringify(full) !== JSON.stringify(repeat)) return inconclusive("full results disagree");
  if (!full.files.length || (!full.passed && !full.failed.length)) return inconclusive("empty full run");
  if (JSON.stringify(baseline.files) !== JSON.stringify(full.files)) return inconclusive("test inventory changed");
  const all = new Set(full.files),
    chosen = new Set(selected.files);
  if (selected.files.some((f) => !all.has(f))) return inconclusive("selection outside the full test inventory");
  if (JSON.stringify(selected.failed) !== JSON.stringify(full.failed.filter((f) => chosen.has(f))))
    return inconclusive("selected and full outcomes disagree on a selected file");
  if (full.failure_evidence?.some(row => !row.failed_tests) || selected.failure_evidence?.some(row => !row.failed_tests))
    return inconclusive("a file failed without a failed test entry, check collection, setup and teardown");
  // Compare only the selected failures. A partial hit has a different whole-run digest.
  if (selected.failed.length) {
    const expected = full.failure_evidence?.filter(row => chosen.has(row.file));
    if (JSON.stringify(selected.failure_evidence) !== JSON.stringify(expected) ||
        (selected.failed.length === full.failed.length && selected.failures !== full.failures))
      return inconclusive("selected and full runs reported different failing tests");
  }
  const omitted = full.failed.filter((f) => !chosen.has(f));
  if (!full.failed.length) return { verdict: "no-failure", omitted, reason: "no full-suite failure observed" };
  if (!omitted.length) return { verdict: "detected", omitted, reason: "all failing files selected" };
  return selected.exit === 0
    ? { verdict: "missed", omitted, reason: "selection exited zero and omitted repeatably failing files" }
    : { verdict: "partial", omitted, reason: "selection failed but omitted other failing files" };
}

export function emptySelection(version: string, step: string, exit: number, emptyNotice: boolean): Run {
  if (version !== "2.1.9" || step !== "selected" || exit !== 0 || !emptyNotice)
    throw new Error("Vitest produced no JSON report (exit " + exit + ")");
  return {
    exit,
    files: [],
    failed: [],
    passed: 0,
    skipped: 0,
    failures: createHash("sha256").update("[]").digest("hex"),
    evidence: "vitest-empty-notice",
  };
}

// Keep clocks outside Run: repeatability compares the normalized reports exactly.
export type RunnerTimes = Record<keyof Trial, number>;
export function auditTiming(
  verdict: Verdict, selected: Run, runner: RunnerTimes, audit: number, overhead?: number,
) {
  const cost = runner.selected + (overhead ?? 0);
  const controls = [runner.full, runner.repeat];
  return {
    runner,
    audit,
    overhead,
    // A failed or incomplete trial cannot justify an optimization. Signed
    // bounds compare one selection to both observations, never to their sum.
    headroom: verdict === "no-failure" && selected.passed > 0 ? {
      min: Math.min(...controls) - cost,
      max: Math.max(...controls) - cost,
    } : undefined,
  };
}
