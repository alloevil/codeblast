import path from "node:path";
import { parseReport } from "./audit-result";

// Vitest JSON does not contain the checkout SHA. Compare the caller's provenance
// with the plan and expose a digest of the exact artifact in the receipt.
export function reportCoverage(
  raw: unknown,
  root: string,
  project: string,
  tracked: Map<string, string>,
) {
  const data = raw as {
    numFailedTestSuites?: number;
    testResults: { name: string; status: string; assertionResults: { status: string }[] }[];
  };
  if (!Array.isArray(data?.testResults) || (data.numFailedTestSuites ?? 0) !== 0)
    throw Error("Expected a successful Vitest JSON report");
  const rows = data.testResults.map((r) => {
    if (!r?.name || typeof r.name !== "string") throw Error("Missing Vitest report path");
    return { ...r, name: path.resolve(root, project, r.name) };
  });
  const report = parseReport({ ...data, testResults: rows }, root, 0);
  const paths = new Set<string>();
  const inactive: string[] = [];
  const siblings: string[] = [];
  for (const row of rows) {
    const file = path.relative(root, row.name).split(path.sep).join("/");
    if (!tracked.has(file) || /[\x00-\x1f\\]/.test(file)) throw Error("Untracked test in Vitest report");
    const rel = path.posix.relative(project, file);
    if (rel.startsWith("../") || rel === "..") siblings.push(file);
    else if (row.status !== "passed" || !row.assertionResults.length ||
             row.assertionResults.some((a) => a.status !== "passed"))
      inactive.push(file);
    else paths.add(rel);
  }
  return { paths, inactive: inactive.sort(), siblings: siblings.sort(), passed: report.passed, skipped: report.skipped };
}
