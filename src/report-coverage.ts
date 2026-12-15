import { checkProjectLabels } from "./vitest-project.ts";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseReport } from "./audit-result.ts";

// Use the same file-level reuse threshold for imported and live results.
// parseReport validates the status values and reconciles totals first.
export function fullyPassed(row: { status: string; assertionResults: { status: string }[] }): boolean {
  return row.status === "passed" && row.assertionResults.length > 0 &&
    row.assertionResults.every(a => a.status === "passed");
}

// Vitest JSON does not contain the checkout SHA. Compare the caller's provenance
// with the plan and expose a digest of the exact artifact in the receipt.
export function reportCoverage(
  raw: unknown,
  root: string,
  project: string,
  tracked: Map<string, string>,
  vitestProject?: string,
) {
  const data = raw as {
    success?: boolean;
    numFailedTestSuites?: number;
    testResults: { projectName?: string; name: string; status: string; assertionResults: { status: string }[] }[];
  };
  if (data?.success !== true || !Array.isArray(data.testResults) || (data.numFailedTestSuites ?? 0) !== 0)
    throw Error("Expected a successful Vitest JSON report");
  checkProjectLabels(data, vitestProject);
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
    else if (!fullyPassed(row))
      inactive.push(file);
    else paths.add(rel);
  }
  return { paths, inactive: inactive.sort(), siblings: siblings.sort(), passed: report.passed, skipped: report.skipped };
}

// JSON success can coexist with a failed process. Validate the whole set
// before reading any artifacts. Older callers gate the job separately.
export function producerExits(files?: readonly string[], exits?: readonly string[]) {
  if (!exits) return undefined;
  if (!files?.length || exits.length !== files.length)
    throw Error("Supply one --report-exit per --compare-report");
  for (const [index, value] of exits.entries()) {
    if (value !== "0")
      throw Error("Expected a successful Vitest producer (exit 0) for report " + (index + 1));
  }
  return exits.map(Number);
}

// A shard can only remove work if the whole set is unambiguous. A retry or a
// second configuration for the same file cannot stand in for file sharding.
export function readReports(
  files: string[],
  head: string,
  root: string,
  project: string,
  tracked: Map<string, string>,
  vitestProject?: string,
) {
  if (!path.isAbsolute(root)) throw Error("Expected an absolute report checkout root");
  if (!files.length || files.length > 64) throw Error("Expected 1 to 64 Vitest reports");
  let budget = 64 * 1024 * 1024;
  const seen = new Set<string>();
  const paths = new Set<string>();
  const inactive: string[] = [];
  const siblings: string[] = [];
  const digests = new Set<string>();
  let passed = 0, skipped = 0;
  for (const file of files) {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > budget) throw Error("Invalid Vitest report size");
    const raw = fs.readFileSync(file);
    budget -= raw.length;
    if (budget < 0) throw Error("Invalid Vitest report size");
    const digest = createHash("sha256").update(raw).digest("hex");
    if (digests.has(digest)) throw Error("Duplicate Vitest report");
    digests.add(digest);
    const shard = reportCoverage(JSON.parse(raw.toString("utf8")), root, project, tracked, vitestProject);
    function register(name: string) {
      if (seen.has(name)) throw Error("Overlapping Vitest shards: " + name);
      seen.add(name);
    }
    for (const name of shard.paths) {
      register(path.posix.join(project, name));
      paths.add(name);
    }
    for (const name of shard.inactive) {
      register(name);
      inactive.push(name);
    }
    for (const name of shard.siblings) {
      register(name);
      siblings.push(name);
    }
    passed += shard.passed;
    skipped += shard.skipped;
  }
  const artifacts = [...digests];
  const sha256 = artifacts.length === 1 ? artifacts[0] :
    createHash("sha256").update(JSON.stringify(artifacts)).digest("hex");
  return { paths, receipt: { head, sha256, artifacts, passed, skipped, inactive: inactive.sort(), siblings: siblings.sort() } };
}
