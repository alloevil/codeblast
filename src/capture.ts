import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { parseArgs } from "node:util";
import { trackedFiles } from "./audit-discover";
import { gitText, revision } from "./file-impact";
import { instrument, saveSnapshot } from "./runtime-reads";
import { runTimed } from "./proc";
import { parseReport } from "./audit-result";
import { suites, previewReaders, classify } from "./capture-plan";

const usage = `codeblast capture [repo] [--project DIR] [--json]
codeblast capture [repo] [--project DIR] --run --out NEW_FILE [--filter DIR_OR_PATH ...] [--timeout SECONDS] [--json]
Preview tracked test sources at HEAD without executing code.
With --run, execute one Vitest run in this checkout and record successful file reads.
Filters are Vitest positional name filters. No filters means the configured suite.
Use a clean, disposable trusted checkout. Keep required checks enabled.`;
const json = process.argv.includes("--json");
function report(result: Record<string, unknown>, message: string, exit: number) {
  console.log(json ? JSON.stringify({ schema_version: "1", ...result, exit }) : message);
  process.exitCode = exit;
}
async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: "string" },
      run: { type: "boolean" },
      out: { type: "string" },
      filter: { type: "string", multiple: true },
      timeout: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (v.help) {
    console.log(usage);
    return;
  }
  const project = v.project ?? ".",
    filters = v.filter ?? [],
    timeout = Number(v.timeout ?? 900);
  if (
    positionals.length > 1 ||
    (v.run ? !v.out : v.out !== undefined || filters.length || v.timeout !== undefined) ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 7200 ||
    filters.some((f) => !f || /^[\s-]|[\x00-\x1f]/.test(f)) ||
    (project !== "." &&
      project
        .split("/")
        .some((p) => !p || ["..", ".", ".git", "node_modules"].includes(p) || /[\\:\x00-\x1f]/.test(p)))
  )
    throw Error(usage);
  const repo = fs.realpathSync(positionals[0] ?? "."),
    cwd = path.resolve(repo, project);
  if (fs.realpathSync(gitText(repo, "rev-parse", "--show-toplevel")) !== repo)
    throw Error("Expected Git root");
  const base = revision(repo, "HEAD");
  if (project !== "." && gitText(repo, "cat-file", "-t", base + ":" + project) !== "tree")
    throw Error("Project must be a Git directory");
  const tracked = trackedFiles(repo, base),
    tests = suites(tracked, project);
  const common = { base, project, tracked_tests: tests.length };
  if (!v.run) {
    const candidates = previewReaders(repo, tests, tracked);
    report(
      { ...common, status: "planned", executed: false, candidates },
      [
        candidates.length + " likely readers. Vitest selection unchanged. No tests executed.",
        ...candidates.map((c) => c.test + ":" + c.line + " " + c.method),
      ].join("\n"),
      0,
    );
    return;
  }
  const dest = v.out!;
  if (fs.realpathSync(cwd) !== cwd) throw Error("Unexpected project path");
  if (fs.existsSync(dest) || !fs.statSync(path.dirname(dest)).isDirectory())
    throw Error("Choose a new output file in an existing directory");
  function checkClean() {
    if (revision(repo, "HEAD") !== base || gitText(repo, "status", "--porcelain", "--untracked-files=normal"))
      throw Error("HEAD changed or checkout is dirty. Use a clean checkout. No reads saved.");
  }
  checkClean();
  const bin = [cwd, repo]
    .map((d) => path.join(d, "node_modules/vitest/vitest.mjs"))
    .find((f) => fs.existsSync(f));
  if (!bin) throw Error("Missing installed Vitest");
  const vitest = JSON.parse(fs.readFileSync(path.join(path.dirname(bin), "package.json"), "utf8")).version;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-capture-"));
  try {
    const output = path.join(tmp, "run.json");
    const tracing = instrument(tmp, repo, tests, tracked);
    const start = performance.now();
    const { exit } = await runTimed(
      [
        "Bun" in globalThis ? "node" : process.execPath,
        bin,
        "run",
        ...filters,
        "--reporter=default",
        "--reporter=json",
        "--outputFile.json=" + output,
      ],
      cwd,
      timeout * 1000,
      tracing.env,
      true,
    );
    const activity = {
      ...common,
      executed: true,
      vitest,
      filters,
      elapsed_ms: Math.round(performance.now() - start),
    };
    if (exit !== 0) {
      report(
        { ...activity, status: "failed", saved: false, runner_exit: exit },
        "Vitest failed. No baseline saved.",
        exit,
      );
      return;
    }
    checkClean();
    if (!fs.existsSync(output) || fs.statSync(output).size > 64 * 1024 * 1024)
      throw Error("Missing or oversized Vitest JSON report");
    const raw = JSON.parse(fs.readFileSync(output, "utf8"));
    // Normalize from the repository so sibling workspace results can be counted, never attributed to this project.
    const run = parseReport(
      {
        ...raw,
        testResults: raw.testResults.map((f: { name: string }) => ({
          ...f,
          name: path.resolve(cwd, f.name),
        })),
      },
      repo,
      exit,
    );
    const { eligible, inactive } = classify(
      raw.testResults.map((f: { name: string; assertionResults: { status: string }[] }) => ({
        file: path.relative(repo, path.resolve(cwd, f.name)).split(path.sep).join("/"),
        statuses: f.assertionResults.map((a) => a.status),
      })),
      tests,
    );
    const edges = tracing.finish().filter((e) => eligible.has(e.test));
    const readers = [...new Set(edges.map((e) => e.test))].sort();
    const saved = edges.length > 0;
    if (saved)
      saveSnapshot(
        dest,
        { format: "codeblast-reads-v1", base, project, vitest, tests: readers, edges },
        tracked,
      );
    const status = saved ? "recorded" : "no-reads";
    report(
      {
        ...activity,
        status,
        saved,
        passed: run.passed,
        skipped: run.skipped,
        reported_files: run.files.length,
        eligible_files: eligible.size,
        inactive,
        readers,
        recorded_edges: edges.length,
      },
      saved
        ? "Recorded " +
            edges.length +
            " reads from " +
            readers.length +
            " files. Excluded " +
            inactive.length +
            " inactive or unsupported files."
        : "No attributable reads. No snapshot saved.",
      0,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
try {
  await main();
} catch (e) {
  const error = (e as Error).message;
  report({ status: "error", saved: false, error }, error, 2);
}
