import { namedProject, checkProjectLabels } from "./vitest-project.ts";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { spawnSync, runTimed } from "./proc";
import { cases, demoFiles } from "./audit-cases";
import { auditTiming, type RunnerTimes, emptySelection, classify, parseReport, inconclusive, type Trial, type Outcome, type Inventories } from "./audit-result";
import { discover, type Candidate } from "./audit-discover";
import { changedPaths } from "./change-tests";
import { trackedFiles } from "./git-tree";
import { checkoutReplay } from "./replay-checkout";

const usage = `codeblast audit-selection [repo] --base <ref> [--head HEAD] [--vitest-project NAME] [--test <file> ...]
codeblast audit-selection [repo] --probe <file> [--from <old-ref>] [--base HEAD]
codeblast audit-selection [repo] --demo [--case <name>]
codeblast audit-selection [repo] --discover [--plan] [--limit 3] [--base HEAD]

Run the project's installed Vitest --changed and compare it with repeated full runs.
--probe deletes one tracked file in a temporary checkout, or restores its old version with --from.
--demo runs built-in cases using an installed Vitest. Cases: ${Object.keys(cases).join(", ")}
--discover           probe literal file reads and Vitest file snapshots in tracked tests
--plan               with --discover, list candidates without installing dependencies or running tests
--vitest-project NAME  run every commit audit phase in one named Vitest project
--test <file>        restrict commit audits to tracked test files (repeat per file)
--selection <json>   also compare a file list or check-change JSON with observed failures
--timing             show commit audit wall, headroom and break-even against both head controls
--overhead-ms <ms>   subtract measured extra pipeline cost from headroom (requires --timing)
--timeout <seconds>  each Vitest invocation (default 120)
--json               emit one machine-readable report
--runner vitest      only Vitest is supported
--strategy changed   only --changed is executed
Only run trusted projects. Tests run with your local permissions and shared dependencies.
Exit 0: no observed omissions. 1: missed/partial. 2: incomplete or invalid audit.`;

function git(cwd: string, ...args: string[]) {
  const result = spawnSync(["git", "-c", "core.hooksPath=/dev/null", ...args], { cwd });
  if (result.exitCode !== 0) throw new Error("git " + args[0] + " failed: " + result.stderr.trim().slice(0, 240));
  return result.stdout.trim();
}
function resolve(repo: string, ref: string) {
  return git(repo, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
}
function write(root: string, file: string, data: string) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
}
function commitDemo(repo: string) {
  fs.mkdirSync(repo);
  git(repo, "init", "-q");
  for (const [file, data] of Object.entries(demoFiles)) write(repo, file, data);
  git(repo, "add", "-f", ".");
  git(
    repo,
    "-c",
    "user.name=codeblast",
    "-c",
    "user.email=demo@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "fixture",
  );
}
function checkFile(file: string) {
  if (
    !file ||
    path.isAbsolute(file) ||
    file.split(/[\\/]/).some((s) => !s || [".", "..", ".git", "node_modules"].includes(s)) ||
    file.includes("\\")
  )
    throw new Error("expected a repository-relative file path");
}
function manifest(file: string, range?: string): string[] {
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const paths = Array.isArray(doc) ? doc : doc?.affected_test_file_paths;
  if (
    !Array.isArray(paths) ||
    paths.some((p) => typeof p !== "string") ||
    (!Array.isArray(doc) &&
      (!range ||
        doc.range !== range ||
        doc.schema_version !== "1" ||
        doc.truncated !== false ||
        doc.blind_spot_count !== 0 ||
        !Array.isArray(doc.graph_health?.warnings) ||
        doc.unindexed_paths?.length ||
        doc.graph_health?.warnings?.length ||
        doc.affected_test_files !== paths.length))
  )
    throw new Error(
      "expected a complete JSON file list or check-change report for this range without warnings or blind spots",
    );
  for (const entry of paths) checkFile(entry);
  return [...new Set<string>(paths)].sort();
}
type Scenario = { reference?: Candidate; name: string; files: string[]; edit?: (cwd: string) => void };
type Result = Outcome & {
  reference?: Candidate;
  name: string;
  files: string[];
  runs: Partial<Trial>;
  manifest_omitted?: string[];
  timing_ms?: ReturnType<typeof auditTiming>;
};

async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      plan: { type: "boolean" },
      discover: { type: "boolean" },
      limit: { type: "string" },
      base: { type: "string" },
      head: { type: "string" },
      probe: { type: "string" },
      from: { type: "string" },
      runner: { type: "string", default: "vitest" },
      strategy: { type: "string", default: "changed" },
      "vitest-project": { type: "string", multiple: true },
      test: { type: "string", multiple: true },
      selection: { type: "string" },
      demo: { type: "boolean" },
      case: { type: "string" },
      json: { type: "boolean" },
      timing: { type: "boolean" },
      "overhead-ms": { type: "string" },
      timeout: { type: "string", default: "120" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (v.help) {
    console.log(usage);
    return;
  }
  const vitestProject = namedProject(v["vitest-project"]);
  const limit = Number(v.limit ?? 3);
  if (!Number.isInteger(limit) || limit < 1 || limit > 30 || (!v.discover && v.limit !== undefined))
    throw new Error("--limit requires --discover and a number in 1..30");
  if (
    ((v.test || v.timing || vitestProject) && (v.demo || v.discover || v.probe !== undefined || !v.base)) ||
    (v.plan && !v.discover) ||
    positionals.length > 1 ||
    v.runner !== "vitest" ||
    v.strategy !== "changed" ||
    (v.demo && (v.base || v.head || v.probe || v.from || v.selection)) ||
    (v.discover && (v.probe || v.head || v.demo || v.selection)) ||
    (!v.demo && (v.case || (!v.probe && !v.base && !v.discover))) ||
    (v.probe && v.head) ||
    (v.from && !v.probe)
  )
    throw new Error("invalid combination of options, see audit-selection --help");
  if (v.case !== undefined && !Object.hasOwn(cases, v.case)) throw new Error("unknown demo case");
  const rawOverhead = v["overhead-ms"];
  if (rawOverhead !== undefined && (!v.timing || !/^\d+$/.test(rawOverhead) ||
      Number(rawOverhead) > Number.MAX_SAFE_INTEGER - 1800 * 1000))
    throw new Error("--overhead-ms requires --timing and a non-negative integer in milliseconds");
  const overhead = rawOverhead === undefined ? undefined : Number(rawOverhead);
  const timeout = Number(v.timeout);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 1800)
    throw new Error("timeout must be 1..1800 seconds");
  const origin = fs.realpathSync(positionals[0] ?? ".");
  if (v.plan) {
    if (fs.realpathSync(git(origin, "rev-parse", "--show-toplevel")) !== origin)
      throw new Error("use a Git repository root");
    const base = resolve(origin, v.base ?? "HEAD");
    const candidates = discover(origin, base, limit);
    if (v.json)
      console.log(
        JSON.stringify({ schema_version: "1", mode: "plan", base, candidates, executed: false, exit: 0 }),
      );
    else {
      console.log("Plan only. No tests executed. Candidate paths are unverified.");
      for (const row of candidates) console.log(row.source + ":" + row.line + "  " + row.kind + "  " + row.file);
      if (!candidates.length)
        console.log("No supported references found. This does not establish coverage.");
    }
    return;
  }
  const deps = path.join(origin, "node_modules");
  const vitest = path.join(deps, "vitest", "vitest.mjs");
  if (!fs.existsSync(vitest)) throw new Error("missing local Vitest. Install Vitest in the target project first.");
  const version = JSON.parse(fs.readFileSync(path.join(deps, "vitest", "package.json"), "utf8")).version;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-audit-"));
  try {
    const repo = v.demo ? path.join(scratch, "fixture") : origin;
    if (v.demo) commitDemo(repo);
    if (fs.realpathSync(git(repo, "rev-parse", "--show-toplevel")) !== repo)
      throw new Error("use a Git repository root");
    const base = resolve(repo, v.base ?? "HEAD");
    const head = v.probe || v.demo || v.discover ? base : resolve(repo, v.head ?? "HEAD");
    const from = v.from ? resolve(repo, v.from) : undefined;
    const proposed = v.selection ? manifest(v.selection, v.probe ? undefined : base + ".." + head) : undefined;
    const testScope = v.test && [...new Set(v.test)].sort();
    if (testScope) {
      for (const file of testScope) {
        checkFile(file);
        if (/^-|[:\x00-\x1f]/.test(file)) throw new Error("invalid --test path");
      }
      if (testScope.reduce((n, f) => n + Buffer.byteLength(f) + 3, 0) > 48000)
        throw new Error("--test arguments too long");
      for (const rev of [base, head]) {
        const tracked = trackedFiles(repo, rev);
        if (testScope.some(file => !tracked.has(file)))
          throw new Error("--test needs tracked regular files in both revisions");
      }
      if (proposed?.some(file => !testScope.includes(file)))
        throw new Error("selection contains files outside --test scope");
    }
    const scenarios: Scenario[] = [];
    if (v.demo) {
      for (const [name, [file, value]] of Object.entries(cases)) {
        if (v.case && name !== v.case) continue;
        scenarios.push({
          name,
          files: [file],
          edit: (cwd) => {
            if (value === null) fs.unlinkSync(path.join(cwd, file));
            else write(cwd, file, value);
            git(cwd, "add", "-f", "--", file);
          },
        });
      }
    } else if (v.discover) {
      const candidates = discover(repo, base, limit);
      if (!candidates.length)
        throw new Error("no tracked snapshot or supported file read found. Try --probe <file>.");
      for (const reference of candidates) {
        checkFile(reference.file);
        scenarios.push({
          name: "delete-file",
          reference,
          files: [reference.file],
          edit: (cwd) => {
            git(cwd, "rm", "-q", "--", ":(literal)" + reference.file);
          },
        });
      }
    } else if (v.probe) {
      const file = v.probe;
      checkFile(file);
      const literal = ":(literal)" + file;
      for (const rev of from ? [base, from] : [base]) {
        const mode = git(repo, "ls-tree", rev, "--", literal);
        if (!/^100(644|755) blob /.test(mode))
          throw new Error("probe needs a tracked regular file in each revision");
      }
      if (from && git(repo, "rev-parse", base + ":" + file) === git(repo, "rev-parse", from + ":" + file))
        throw new Error("probe would not change the file");
      scenarios.push({
        name: from ? "restore-file" : "delete-file",
        files: [file],
        edit: (cwd) => {
          if (from) checkoutReplay(repo, cwd, from, () => git(cwd, "checkout", from, "--", literal));
          else git(cwd, "rm", "-q", "--", literal);
        },
      });
    } else {
      git(repo, "merge-base", "--is-ancestor", base, head);
      const files = changedPaths(repo, base, head);
      if (!files.length) throw new Error("no committed changes to audit. Use --probe for a synthetic change.");
      scenarios.push({ name: "commits", files });
    }

    const lock = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"].find((f) =>
      fs.existsSync(path.join(origin, f)),
    );
    const runnerLock = path.join(deps, ".package-lock.json");
    const dependencies = fs.existsSync(runnerLock)
      ? createHash("sha256").update(fs.readFileSync(runnerLock)).digest("hex")
      : undefined;
    const results: Result[] = [];
    for (const scenario of scenarios) {
      const runs: Partial<Trial> = {};
      const inventories: Inventories = {
        baseline: new Map(), selected: new Map(), full: new Map(), repeat: new Map(), restored: new Map(),
      };
      const started = performance.now();
      const runner = {} as RunnerTimes;
      let phase = "setup";
      try {
        for (const step of ["baseline", "selected", "full", "repeat", "restored"] as const) {
          phase = step;
          const control = step === "baseline" || step === "restored";
          const cwd = path.join(scratch, "trial");
          const report = path.join(scratch, "result.json");
          // A fresh clone prevents tracked and ignored output leaking between runs.
          // Dependencies are shared. This is deliberately not a security sandbox.
          git(scratch, "clone", "--quiet", "--shared", "--no-checkout", "--", repo, cwd);
          const target = control ? base : head;
          checkoutReplay(repo, cwd, target, () => git(cwd, "checkout", "--detach", "-q", target));
          fs.appendFileSync(path.join(cwd, ".git", "info", "exclude"), "\n/node_modules\n");
          if (!control) scenario.edit?.(cwd);
          fs.symlinkSync(fs.realpathSync(deps), path.join(cwd, "node_modules"), "junction");
          const args = [
            "Bun" in globalThis ? "node" : process.execPath,
            vitest,
            "run",
            ...(vitestProject ? ["--project", vitestProject] : []),
            ...(testScope ?? []).map(file => "./" + file),
            ...(testScope || vitestProject ? ["--bail=0"] : []),
            ...(step === "selected" ? ["--changed", base] : []),
            "--reporter=json",
            "--outputFile=" + report,
          ];
          const launch = performance.now();
          const { exit, emptyNotice } = await runTimed(args, cwd, timeout * 1000);
          runner[step] = Math.round(performance.now() - launch);
          if (!fs.existsSync(report)) {
            runs[step] = emptySelection(version, step, exit, emptyNotice);
          } else {
            if (fs.statSync(report).size > 64 * 1024 * 1024) throw new Error("Vitest report exceeds 64 MiB");
            const data = JSON.parse(fs.readFileSync(report, "utf8"));
            checkProjectLabels(data, vitestProject);
            runs[step] = parseReport(
              data, cwd, exit,
              testScope && { files: new Set(testScope), selected: step === "selected" },
              inventories[step],
            );
            fs.unlinkSync(report);
          }
          fs.rmSync(cwd, { recursive: true, force: true });
          if (step === "baseline" && (exit || !runs.baseline?.passed)) {
            const suite = runs.baseline?.failure_evidence?.find(row => !row.failed_tests);
            if (suite)
              throw new Error("file failed without a failed assertion in " + suite.file +
                ". Check imports, build outputs, setup and teardown in the fresh checkout");
            throw new Error("baseline must pass with active tests");
          }
        }
        const trial = runs as Trial;
        const result: Result = {
          name: scenario.name,
          reference: scenario.reference,
          files: scenario.files,
          runs,
          ...classify(trial, inventories),
        };
        if ((testScope || vitestProject) && result.verdict === "no-failure") result.reason = "no failure observed in requested scope";
        if (proposed && result.verdict !== "inconclusive") {
          const known = new Set(trial.full.files);
          if (proposed.some((f) => !known.has(f)))
            throw new Error("selection contains files outside the observed suite");
          result.manifest_omitted = trial.full.failed.filter((f) => !proposed.includes(f));
        }
        if (v.timing) {
          result.timing_ms = auditTiming(
            result.verdict, trial.selected, runner, Math.round(performance.now() - started), overhead,
          );
        }
        results.push(result);
      } catch (err) {
        const message = err instanceof SyntaxError ? "invalid Vitest JSON" : (err as Error).message;
        results.push({
          name: scenario.name,
          reference: scenario.reference,
          files: scenario.files,
          runs,
          ...inconclusive(phase + ": " + message),
        });
        // Stop on infrastructure failures instead of repeating a broken setup.
        break;
      }
    }
    const status = results.some((r) => r.verdict === "inconclusive")
      ? 2
      : results.some((r) => r.omitted.length || r.manifest_omitted?.length)
        ? 1
        : 0;
    const summary = { detected: 0, missed: 0, partial: 0, "no-failure": 0, inconclusive: 0 };
    for (const r of results) summary[r.verdict]++;
    const report = {
      schema_version: "1",
      runner: "vitest",
      version,
      node: process.version,
      strategy: "changed",
      base,
      head,
      from,
      mode: v.demo ? "demo" : v.discover ? "discover" : v.probe ? "probe" : "commits",
      lockfile: lock && {
        name: lock,
        sha256: createHash("sha256")
          .update(fs.readFileSync(path.join(origin, lock)))
          .digest("hex"),
      },
      vitest_project: vitestProject,
      test_scope: testScope,
      installed_npm_lock_sha256: dependencies,
      planned: scenarios.length,
      summary,
      results,
      exit: status,
    };
    if (v.json) console.log(JSON.stringify(report));
    else {
      console.log("Vitest " + version + " / --changed / " + report.mode);
      if (vitestProject) console.log("Scoped Vitest project: " + vitestProject);
      if (testScope) console.log("Scoped audit only: " + testScope.join(", "));
      for (const r of results) {
        console.log(r.verdict.padEnd(13) + " " + r.name + "  " + r.files.join(", "));
        if (r.reference)
          console.log("  " + r.reference.kind + " at " + r.reference.source + ":" + r.reference.line);
        console.log("  " + r.reason);
        if (r.runs.selected && r.runs.full)
          console.log(
            "  selected " +
              r.runs.selected.files.length +
              "/" +
              r.runs.full.files.length +
              (testScope || vitestProject ? " files, scoped run failed in " : " files, full run failed in ") +
              r.runs.full.failed.length,
          );
        if (r.timing_ms) {
          const { runner, audit, headroom } = r.timing_ms;
          console.log(`  trial ${audit} ms, selected ${runner.selected} ms, head controls ${runner.full} and ${runner.repeat} ms`);
          const { comparison } = r.timing_ms;
          if (headroom && comparison) {
            const basis = overhead === undefined ? "before extra costs" : `after ${overhead} ms supplied overhead`;
            console.log(`  headroom ${headroom.min} to ${headroom.max} ms (${basis}). Negative means slower.`);
            const limit = comparison.overhead_limit_exclusive;
            const budget = limit > 0
              ? `total extra cost must be below ${limit} ms to beat both controls`
              : "no non-negative extra cost can beat both controls";
            console.log(`  ${comparison.outcome}: ${budget}. Keep existing checks.`);
          } else console.log("  no headroom estimate: need active selected tests and a clean trial.");
        }
        if (r.runs.baseline?.failed.length)
          console.log("  baseline failure: " + r.runs.baseline.failed.join(", "));
        if (r.omitted.length) console.log("  omitted: " + r.omitted.join(", "));
        if (r.manifest_omitted?.length) console.log("  supplied list omitted: " + r.manifest_omitted.join(", "));
        if (r.reference && r.omitted.length)
          console.log(
            "  Try adding the affected asset to test.forceRerunTriggers alongside existing patterns, then repeat this probe.",
          );
        if (v.demo && r.omitted.length)
          console.log(
            "  replay: codeblast audit-selection " +
              (positionals[0] ? JSON.stringify(positionals[0]) + " " : "") +
              "--demo --case " +
              r.name,
          );
      }
      console.log(
        results.length +
          "/" +
          scenarios.length +
          " audited. " +
          Object.entries(summary)
            .map(([k, n]) => k + "=" + n)
            .join(" "),
      );
      console.log("Observations only. Keep full-suite checks enabled.");
    }
    process.exitCode = status;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
try {
  await main();
} catch (err) {
  const error = err instanceof SyntaxError ? "invalid JSON input" : (err as Error).message;
  if (process.argv.includes("--json")) console.log(JSON.stringify({ schema_version: "1", exit: 2, error }));
  else console.error("audit-selection: " + error);
  process.exitCode = 2;
}
