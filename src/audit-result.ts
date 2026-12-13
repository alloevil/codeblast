import path from "node:path";
import { createHash } from "node:crypto";

export type Run = {
  evidence?: "vitest-empty-notice";
  exit: number;
  files: string[];
  failed: string[];
  passed: number;
  skipped: number;
  /** Digest of the runner's sorted failure IDs, excluding timing and stack traces. */
  failures: string;
};
export type Verdict = "missed" | "partial" | "detected" | "no-failure" | "inconclusive";
export type Outcome = { verdict: Verdict; omitted: string[]; reason: string };
export type Trial = { baseline: Run; selected: Run; full: Run; repeat: Run; restored: Run };

function requireReport(condition: unknown): asserts condition {
  if (!condition) throw new Error("invalid, incomplete or inconsistent Vitest JSON");
}

export function parseReport(data: unknown, root: string, exit: number): Run {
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
    failed: string[] = [],
    ids: string[] = [];
  let passed = 0,
    skipped = 0,
    failedTests = 0;
  for (const file of report.testResults) {
    requireReport(file && typeof file.name === "string" && file.name && Array.isArray(file.assertionResults));
    const name = path.relative(root, path.resolve(root, file.name)).split(path.sep).join("/");
    requireReport(name && name !== ".." && !name.startsWith("../") && !files.has(name));
    files.add(name);
    requireReport(["passed", "failed", "pending", "skipped"].includes(file.status));
    if (file.status === "failed") failed.push(name);
    let hasFailure = false;
    for (const test of file.assertionResults) {
      requireReport(test && typeof test.fullName === "string");
      if (test.status === "failed") {
        requireReport(file.status === "failed");
        ids.push(JSON.stringify([name, test.fullName]));
        failedTests++;
        hasFailure = true;
      } else if (test.status === "passed") passed++;
      else if (["skipped", "pending", "todo", "disabled"].includes(test.status)) skipped++;
      else requireReport(false);
    }
    // Suite-level failures include deleted imports, before any assertion ran.
    if (!hasFailure && file.status === "failed") ids.push(JSON.stringify([name]));
  }
  requireReport(
    failed.length > 0 === (exit === 1) &&
      report.numTotalTests === passed + skipped + failedTests &&
      report.numPassedTests === passed &&
      report.numFailedTests === failedTests,
  );
  return {
    exit,
    files: [...files].sort(),
    failed: failed.sort(),
    passed,
    skipped,
    failures: createHash("sha256").update(JSON.stringify(ids.sort())).digest("hex"),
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
