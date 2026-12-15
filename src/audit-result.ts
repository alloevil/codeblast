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
// Kept outside Run so archived receipts and producer reports retain their format.
export type Inventories = Record<keyof Trial, Map<string, string>>;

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
  inventory?: Map<string, string>,
): Run {
  const report = data as {
    success: boolean;
    numTotalTests: number;
    numFailedTests: number;
    numPassedTests: number;
    testResults: { name: string; status: string; message?: unknown; assertionResults: {
      status: string; fullName: string; ancestorTitles?: unknown; title?: unknown;
    }[] }[];
  };
  requireReport(report && typeof report.success === "boolean" && Array.isArray(report.testResults));
  if (exit !== 0 && report.success)
    throw Error("Vitest exited " + exit + " despite success=true. Check the runner log for unhandled errors before reusing results.");
  if (exit === 0 && !report.success)
    throw Error("Vitest exited zero despite success=false. Check the runner and JSON report.");
  requireReport(exit === 0 || exit === 1);
  const files = new Set<string>(),
    evidence = new Map<string, FailureEvidence>(),
    ids: string[] = [];
  let passed = 0,
    skipped = 0,
    failedTests = 0;
  for (const file of report.testResults) {
    requireReport(file && typeof file.name === "string" && file.name && Array.isArray(file.assertionResults));
    const name = path.relative(root, path.resolve(root, file.name)).split(path.sep).join("/");
    requireReport(name && name !== ".." && !name.startsWith("../"));
    if (files.has(name))
      throw new Error("Duplicate Vitest file results. If projects share files, use --vitest-project and generate reports for that project only.");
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
    if (scope && passed === priorPassed && ids.length === start) {
      if (file.status === "failed") {
        // Runner messages can contain absolute paths, source snippets and secrets.
        // Use only a fixed hint, never the imported specifier or the raw error.
        const missing = typeof file.message === "string" &&
          /^(?:Error: )?Cannot find (?:module|package) ['"]/.test(file.message);
        const hint = missing
          ? "module resolution failed, check installed dependencies, aliases and build outputs in the fresh checkout"
          : "check test collection and suite setup";
        throw new Error("scoped file failed before any active test in " + name + ". " + hint);
      }
      throw new Error("no active tests in scoped file " + name);
    }
    // Vitest flattens nested suites with spaces. Preserve boundaries when
    // present, keeping the public failure digest compatible with older runs.
    inventory?.set(name, digest(file.assertionResults.map(test => {
      const { ancestorTitles, title } = test;
      requireReport(ancestorTitles === undefined ||
        (Array.isArray(ancestorTitles) && ancestorTitles.every(part => typeof part === "string")));
      requireReport(title === undefined || typeof title === "string");
      return JSON.stringify([test.fullName, test.status, ancestorTitles, title]);
    })));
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

export function classify({ baseline, selected, full, repeat, restored }: Trial, inventories?: Inventories): Outcome {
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
  if (inventories) {
    const matches = (files: string[], left: keyof Trial, right: keyof Trial) =>
      files.every(file => inventories[left].has(file) && inventories[left].get(file) === inventories[right].get(file));
    // A commit can legitimately change tests. Compare only runs of the same revision.
    if (!matches(baseline.files, "baseline", "restored"))
      return inconclusive("baseline test names or statuses did not reproduce");
    if (!matches(full.files, "full", "repeat"))
      return inconclusive("full runs disagree on test names or statuses");
    if (!matches(selected.files, "selected", "full"))
      return inconclusive("selected and full runs disagree on test names or statuses in a selected file");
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
  const faster = Math.min(runner.full, runner.repeat);
  const slower = Math.max(runner.full, runner.repeat);
  const headroom = verdict === "no-failure" && selected.passed > 0 ? {
    min: faster - cost,
    max: slower - cost,
  } : undefined;
  // Do not infer a net win from a runner-only lead. A runner-only loss
  // against both controls cannot be reversed by adding non-negative costs.
  const comparison = headroom && {
    overhead_limit_exclusive: faster - runner.selected,
    outcome: headroom.max < 0 ? "direct-faster"
      : overhead === undefined ? "overhead-needed"
      : headroom.min > 0 ? "selection-faster"
      : "mixed-or-tied",
  };
  return {
    runner,
    audit,
    overhead,
    headroom,
    comparison,
  };
}
