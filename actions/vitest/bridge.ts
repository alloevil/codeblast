// The workflow and all producing jobs must be trusted. These checks detect
// mismatched artifacts, not a malicious producer with access to the same run.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gitText, revision, trackedFiles } from "../../src/git-tree.ts";
import { spawnSync } from "../../src/proc.ts";
import { reportCoverage } from "../../src/report-coverage.ts";
import { failureSummary } from "../../src/audit-result.ts";

const env = process.env;
const limit = 64 * 1024 * 1024;
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
class InputError extends Error {}
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new InputError(reason);
}
function required(key: string) {
  const value = env[key];
  check(value && !/[\r\n]/.test(value), "Missing or invalid " + key);
  return value;
}
function output(name: string, value: string | number, target = "GITHUB_OUTPUT") {
  check(!/[\r\n]/.test(String(value)), "Invalid action output");
  fs.appendFileSync(required(target), name + "=" + value + "\n");
}
function tempPath(file: string) {
  const temp = fs.realpathSync(required("RUNNER_TEMP"));
  check(path.isAbsolute(file) && file.startsWith(temp + path.sep) && fs.realpathSync(file) === file,
    "Expected a regular path inside the runner temporary directory");
  return file;
}
function scratch() {
  return fs.mkdtempSync(path.join(fs.realpathSync(required("RUNNER_TEMP")), "cb-vitest-"));
}
function read(file: string, max: number) {
  const stat = fs.lstatSync(tempPath(file));
  check(stat.isFile() && stat.size <= max, "Missing or oversized Vitest input");
  const bytes = fs.readFileSync(file);
  check(bytes.length <= max, "Vitest inputs exceed size limit");
  return bytes;
}
function index(value: unknown) {
  check(typeof value === "string" && /^[1-9]\d?$/.test(value) && Number(value) <= 64, "Invalid shard index or count");
  return Number(value);
}
function identity() {
  const repo = fs.realpathSync(required("GITHUB_WORKSPACE"));
  check(fs.realpathSync(gitText(repo, "rev-parse", "--show-toplevel")) === repo, "Checkout must be at the workspace root");
  const head = revision(repo, "HEAD");
  check(spawnSync(["git", "diff", "--quiet", head, "--"], { cwd: repo }).exitCode === 0,
    "Tracked files differ from the tested commit");
  const run = required("GITHUB_RUN_ID"), attempt = required("GITHUB_RUN_ATTEMPT");
  check(/^\d+$/.test(run) && /^\d+$/.test(attempt), "Invalid workflow identity");
  return { format: "codeblast-vitest-v1", repository: required("GITHUB_REPOSITORY"), run, attempt, head };
}
function scope(suite: string, project: string, shards: number) {
  check(typeof suite === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(suite), "Invalid suite label");
  check(typeof project === "string" && project.length <= 1024 && (project === "." ||
    (!/[\\\x00-\x1f]/.test(project) && project.split("/").every(p => !["", ".", "..", ".git", "node_modules"].includes(p)))),
    "Expected a repository-relative project");
  const meta = { ...identity(), suite, project, shards };
  if (project !== ".") check(gitText(required("GITHUB_WORKSPACE"), "cat-file", "-t", meta.head + ":" + project) === "tree",
    "Project must be tracked");
  return meta;
}
const inputs = () => scope(required("CB_SUITE"), required("CB_PROJECT"), index(env.CB_SHARDS));
type Scope = ReturnType<typeof inputs>;
const prefix = (m: Scope) => "cb-vitest-" + m.run + "-" + m.attempt + "-" + m.suite + ".";
function verify(actual: Record<string, unknown>, expected: Scope & { shard: number }) {
  for (const [key, value] of Object.entries(expected))
    check(actual[key] === value, "Vitest artifact mismatch on " + key);
}
function prepare() {
  const meta = inputs(), shard = index(env.CB_SHARD);
  check(shard <= meta.shards, "Shard exceeds expected count");
  const dir = scratch();
  // Keep the job and absolute producer checkout inside the runner only.
  fs.writeFileSync(path.join(dir, "source.json"), JSON.stringify({
    ...meta, shard, job: required("GITHUB_JOB"), root: fs.realpathSync(required("GITHUB_WORKSPACE")),
  }));
  output("CODEBLAST_REPORT", path.join(dir, "vitest.json"), "GITHUB_ENV");
}

function prepared(expected?: Scope) {
  check(env.CB_OUTCOME === "success", "Expected a successful Vitest step outcome");
  const file = required("CODEBLAST_REPORT");
  check(path.basename(file) === "vitest.json", "Run prepare before Vitest");
  const bytes = read(file, limit);
  const source = JSON.parse(read(path.join(path.dirname(file), "source.json"), 8192).toString());
  check(source.job === required("GITHUB_JOB") && source.root === fs.realpathSync(required("GITHUB_WORKSPACE")),
    "Expected the same job and checkout as prepare");
  const meta = expected ?? scope(source.suite, source.project, index(String(source.shards)));
  const shard = index(String(source.shard));
  check(shard <= meta.shards, "Unexpected shard");
  verify(source, { ...meta, shard });
  return { file, bytes, meta, shard };
}

function publish() {
  const { file, bytes, meta, shard } = prepared();
  const repo = fs.realpathSync(required("GITHUB_WORKSPACE"));
  const raw = JSON.parse(bytes.toString());
  try {
    reportCoverage(raw, repo, meta.project, trackedFiles(repo, meta.head));
  } catch {
    throw new InputError("Expected successful, consistent Vitest JSON with tracked test paths");
  }
  const cwd = path.join(repo, meta.project);
  // Allowlist only the evidence needed by reportCoverage. Never upload logs,
  // assertion names, stack traces, raw runner paths or the original file.
  const projected = JSON.stringify({
    success: true, numTotalTests: raw.numTotalTests, numPassedTests: raw.numPassedTests, numFailedTests: 0,
    source_sha256: digest(bytes),
    testResults: raw.testResults.map((row: { name: string; status: string; assertionResults: { status: string }[] }) => ({
      name: path.relative(cwd, path.resolve(cwd, row.name)), status: row.status,
      assertionResults: row.assertionResults.map(a => ({ status: a.status, fullName: "" })),
    })),
  });
  check(Buffer.byteLength(projected) <= limit, "Projected report exceeds size limit");
  const dir = path.join(path.dirname(file), "upload");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ ...meta, shard, sha256: digest(projected) }));
  fs.writeFileSync(path.join(dir, "report.json"), projected);
  output("name", prefix(meta) + shard);
  output("upload", dir);
}

function collect(meta: Scope) {
  const dir = tempPath(required("CB_DOWNLOAD"));
  const entries = fs.readdirSync(dir).sort();
  // download-artifact can flatten a single pattern match. Never flatten
  // multi-shard downloads or accept a convenient subset of the requested set.
  const flat = meta.shards === 1 && entries.join("/") === "manifest.json/report.json";
  const names = Array.from({ length: meta.shards }, (_, i) => prefix(meta) + (i + 1));
  check(flat || entries.join("/") === [...names].sort().join("/"), "Missing or extra Vitest shards. Rerun all producer jobs.");
  let budget = limit;
  return names.map((name, i) => {
    const folder = flat ? dir : path.join(dir, name);
    const m = JSON.parse(read(path.join(folder, "manifest.json"), 8192).toString());
    verify(m, { ...meta, shard: i + 1 });
    const file = path.join(folder, "report.json"), bytes = read(file, budget);
    budget -= bytes.length;
    check(m.sha256 === digest(bytes), "Vitest artifact digest mismatch");
    const raw = JSON.parse(bytes.toString());
    check(typeof raw.source_sha256 === "string" && /^[0-9a-f]{64}$/.test(raw.source_sha256),
      "Missing original report digest");
    return { file, source: raw.source_sha256, sha256: m.sha256 };
  });
}

// In one job the CLI can validate the original bytes directly. No upload,
// download or compact copy is needed, even when a previous job has artifacts.
function localReport(meta: Scope) {
  check(meta.shards === 1, "Use artifact collection for sharded jobs");
  const { file, bytes } = prepared(meta);
  const sha256 = digest(bytes);
  return [{ file, source: sha256, sha256 }];
}

function compare(meta: Scope, run: boolean, source: "artifacts" | "local") {
  const reports = source === "local" ? localReport(meta) : collect(meta);
  const args = [process.execPath, "--experimental-strip-types", path.resolve(import.meta.dirname, "../../src/supplement.ts"),
    required("GITHUB_WORKSPACE"),
    "--json", "--base=" + required("CB_BASE"), "--head=" + meta.head, "--project=" + meta.project,
    "--report-head=" + meta.head, ...reports.map(r => "--compare-report=" + r.file)];
  if (run) args.push("--run");
  if (env.CB_REUSE_CHECKOUT === "true") args.push("--reuse-checkout");
  check(["true", "false"].includes(required("CB_AUTO_DIRS")), "Expected true or false for auto-dirs");
  if (env.CB_AUTO_DIRS === "true") args.push("--auto-dirs");
  if (env.CB_READS) {
    const reads = tempPath(env.CB_READS);
    check(fs.statSync(reads).isFile(), "Expected a read snapshot file");
    args.push("--reads=" + reads);
  }
  const result = spawnSync(args, { cwd: required("GITHUB_WORKSPACE") });
  const d = JSON.parse(result.stdout);
  const receipt = path.join(scratch(), "receipt.json");
  fs.writeFileSync(receipt, JSON.stringify({ ...d, producer: { ...meta, source, sources: reports.map(r => r.source) } }));
  output("report", receipt);
  check(d.exit === result.exitCode && d.comparison === "reported" && (run || d.executed === false) &&
    d.checkout === (env.CB_REUSE_CHECKOUT === "true" ? "current" : undefined) &&
    JSON.stringify(d.report.artifacts) === JSON.stringify(reports.map(r => r.sha256)),
    "Could not verify supplement. Inspect the local receipt for history, invalid reports or overlapping shards.");
  output("status", d.status);
  output("overlap", d.overlap.length);
  output("remaining", d.remaining.length);
  fs.appendFileSync(required("GITHUB_STEP_SUMMARY"), [
    "## Codeblast · Vitest " + (run ? "supplement" : "plan"), "",
    "| Shards | Eligible | Covered | Remaining | Manual | Ran | Failed |",
    "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    "| " + [meta.shards, d.eligible.length, d.overlap.length, d.remaining.length, d.manual.length,
      d.run?.files.length ?? 0, d.run?.failed.length ?? 0].join(" | ") + " |", "",
    ...(d.run?.failure_evidence ? [failureSummary(d.run.failure_evidence), ""] : []),
    ...(d.checkout === "current" ? ["Checkout reuse enabled. Discard this workspace after the job.", ""] : []),
    ...(d.inferred ? ["Remaining files matched only by inferred directories: **" +
      d.inferred.only_remaining.length + "**.", ""] : []),
    "Status **" + d.status + "** at `" + meta.head + "`. Keep independent checks enabled.", "",
  ].join("\n"));
  process.exitCode = d.exit;
}

try {
  const mode = required("CB_MODE");
  const reuse = env.CB_REUSE_CHECKOUT ?? "false";
  check(reuse === "false" || (reuse === "true" && mode === "run"),
    "Expected true or false for reuse-checkout. Only run mode accepts true.");
  const source = env.CB_SOURCE ?? "artifacts";
  check(source === "artifacts" || source === "local", "Expected local or artifacts as the source");
  check(source !== "local" || mode === "plan" || mode === "run", "Use local only with plan or run");
  if (process.argv[2] === "compare") {
    check(mode === "plan" || mode === "run", "Expected plan or run");
    compare(inputs(), mode === "run", source);
  } else if (process.argv[2] === "stage") {
    if (mode === "prepare") prepare();
    else if (mode === "publish") publish();
    else {
      check(mode === "plan" || mode === "run", "Expected prepare, publish, plan or run");
      required("CB_BASE");
      if (source === "artifacts") {
        output("pattern", prefix(inputs()) + "*");
        output("download", scratch());
      } else {
        check(env.CB_OUTCOME === "success", "Expected a successful Vitest step outcome");
        check(index(env.CB_SHARDS) === 1, "Use artifact collection for sharded jobs");
      }
      output("compare", "true");
    }
  } else throw new InputError("Invalid action stage");
} catch (e) {
  console.error(e instanceof InputError ? e.message : "Cannot validate Vitest inputs. Check Git history, runner files and job results.");
  process.exitCode = 2;
}
