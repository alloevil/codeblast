import { fileImpact } from "./file-impact";
import fs from "node:fs";
import os from "node:os";
import { changedPaths, changeTests } from "./change-tests";
import path from "node:path";
import { openDatabase, type Database } from "./db";
import { selfCommand, spawnSync } from "./proc";
import { graphDiff } from "./graph-diff";
import { reviewDecision } from "./pr-decision";
import { AUX_RE, TEST_RE, bodySignalCount, coreNamedCount, structuralTotal, type BodyChange } from "./pr-silence";

const SCHEMA_VERSION = "1";
const EXIT_OK = 0;
const EXIT_REVIEW = 1;
const EXIT_ERROR = 2;
const readVersion = (): string => {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"));
    if (parsed && typeof parsed === "object" && "version" in parsed && typeof parsed.version === "string") return parsed.version;
  } catch { /* bundled consumers may not ship package.json */ }
  return "unknown";
};
const ENGINE_VERSION = readVersion();
process.on("uncaughtException", (error) => {
  console.error(`check-change analysis error: ${error instanceof Error ? error.message : error}`);
  process.exitCode = EXIT_ERROR;
});
process.on("unhandledRejection", (reason) => {
  console.error(`check-change analysis error: ${reason instanceof Error ? reason.message : reason}`);
  process.exitCode = EXIT_ERROR;
});

const [repo, baseSha, headSha] = process.argv.slice(2);
if (!repo || !baseSha || !headSha) {
  console.error("usage: codeblast check-change <repo> <base-sha> <head-sha> --json");
  process.exit(1);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-graphs-"));
process.once("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

function buildGraphAt(ref: string, db: string): void {
  const wt = path.join(scratch, "tree");
  const add = spawnSync(["git", "worktree", "add", "--detach", wt, ref], { cwd: repo });
  if (add.exitCode !== 0) throw new Error(add.stderr.slice(0, 300));
  try {
    const built = spawnSync(selfCommand("index", wt, "--db", db));
    if (built.exitCode !== 0) throw new Error(built.stderr.slice(0, 500));
  } finally {
    spawnSync(["git", "worktree", "remove", "--force", wt], { cwd: repo });
  }
}

const dbAPath = path.join(scratch, "base.db");
const dbBPath = path.join(scratch, "head.db");
buildGraphAt(baseSha, dbAPath);
buildGraphAt(headSha, dbBPath);
const dbA = openDatabase(dbAPath, { readonly: true });
const dbB = openDatabase(dbBPath, { readonly: true });
const graphHealth = (db: Database) => ({
  files: Number((db.prepare("SELECT COUNT(*) c FROM files").get() as { c: number }).c),
  nodes: Number((db.prepare("SELECT COUNT(*) c FROM nodes").get() as { c: number }).c),
  edges: Number((db.prepare("SELECT COUNT(*) c FROM edges").get() as { c: number }).c),
  blind_spots: Number((db.prepare("SELECT COUNT(*) c FROM blind_spots").get() as { c: number }).c),
});
const healthBase = graphHealth(dbA);
const healthHead = graphHealth(dbB);
const diff = graphDiff(dbA, dbB);
const healthWarnings = [
  ...(healthHead.files === 0 || healthHead.nodes === 0 ? ["graph_empty"] : []),
  ...(healthHead.nodes < healthBase.nodes / 2 ? ["graph_node_count_dropped_sharply"] : []),
];
const prodNodesAdded = diff.nodesAdded.filter((n) => !TEST_RE.test(n.file));
const total = structuralTotal(diff);
const changedFiles = changedPaths(repo, baseSha, headSha);
const guidance = changeTests(dbA, dbB, changedFiles);
const readers = fileImpact(repo, baseSha, headSha, changedFiles);
guidance.paths = [...new Set([...guidance.paths, ...readers.paths])].sort();
const blindSpots = guidance.blind;
const affectedTests = guidance.paths.length;
const bodyChanged: BodyChange[] = [];
const structuralIds = new Set([
  ...diff.nodesAdded.map((node) => node.id),
  ...diff.renamed.map((rename) => `${rename.file}#${rename.to}`),
]);
const diffText = spawnSync(["git", "diff", "--unified=0", baseSha, headSha, "--", "*.ts", "*.tsx"], { cwd: repo }).stdout;
let currentFile = "";
for (const line of diffText.split("\n")) {
  const file = line.match(/^\+\+\+ b\/(.+)$/);
  if (file) { currentFile = file[1]; continue; }
  const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
  if (!hunk || !currentFile || TEST_RE.test(currentFile) || AUX_RE.test(currentFile)) continue;
  const row = dbB.prepare("SELECT id, name, kind, file, line FROM nodes WHERE file = ? AND kind IN ('function','method') AND line <= ? AND end_line >= ? ORDER BY (end_line - line) ASC LIMIT 1").get(currentFile, Number(hunk[1]), Number(hunk[1])) as BodyChange | null;
  if (row && !structuralIds.has(row.id) && !bodyChanged.some((item) => item.id === row.id)) bodyChanged.push(row);
}
const diffLineCount = spawnSync(["git", "diff", "--numstat", baseSha, headSha], { cwd: repo }).stdout.split("\n").reduce((sum, line) => {
  const match = line.match(/^(\d+)\t(\d+)\t/);
  return sum + (match ? Number(match[1]) + Number(match[2]) : 0);
}, 0);

const auxOnly = changedFiles.length > 0 && changedFiles.every((file) => AUX_RE.test(file));
const decision = reviewDecision({ diff, prodNodesAdded, bodyChanged, affectedTests: changedFiles.every(f => TEST_RE.test(f)) ? 0 : affectedTests, truncated: false, blindSpotCount: blindSpots });
if (guidance.unindexed.length) healthWarnings.push("unindexed_changes");
if (healthWarnings.length > 0) {
  decision.summary = "Review required: static analysis is incomplete.";
  decision.recommendedActions.unshift("Run the full test suite before relying on this change.");
  decision.risk = "high";
  decision.reasons.push(...healthWarnings);
  decision.recommendedActions.unshift("Rebuild or inspect the graph before relying on this decision.");
} else if (auxOnly) {
  decision.risk = "low";
  decision.summary = "Low structural risk: only auxiliary-directory changes were found.";
  decision.reasons = ["only auxiliary-directory changes were found"];
  decision.recommendedActions = ["No code review signal; inspect the auxiliary change directly if needed."];
}
const output = {
  schema_version: SCHEMA_VERSION,
  engine_version: ENGINE_VERSION,
  range: `${baseSha}..${headSha}`,
  decision: decision.risk === "high" ? "review" : decision.risk === "medium" ? "targeted-review" : "safe-to-review",
  risk: decision.risk,
  summary: decision.summary,
  reasons: decision.reasons,
  recommended_actions: decision.recommendedActions,
  structural_changes: total,
  affected_test_files: affectedTests,
  affected_test_file_paths: guidance.paths,
  file_read_evidence: readers.evidence,
  unindexed_paths: guidance.unindexed,
  blind_spot_count: blindSpots,
  graph_health: { base: healthBase, head: healthHead, warnings: healthWarnings },
  truncated: false,
  signals: {
    core_named: coreNamedCount(diff, prodNodesAdded),
    body: bodySignalCount(bodyChanged, diffLineCount, () => false),
    aux_only: auxOnly,
  },
  diff,
};
console.log(JSON.stringify(output));
dbA.close();
dbB.close();
process.exitCode = healthWarnings.length > 0 || decision.risk === "high" ? EXIT_REVIEW : EXIT_OK;
