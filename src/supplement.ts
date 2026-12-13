import { createHash } from "node:crypto";
import { selectionIndex } from "./selection-index";
import { reportCoverage } from "./report-coverage";
import { checkTests, instrument, applyReads, saveSnapshot } from "./runtime-reads";
import { trackedFiles } from "./audit-discover";
import { addAuto } from "./auto-directories";
import { addRules } from "./directory-rules";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { parseArgs } from "node:util";
import { fileImpact, gitText, history, revision } from "./file-impact";
import { assess } from "./read-scope";
import { changedPaths } from "./change-tests";
import { runTimed } from "./proc";
import { emptySelection, parseReport } from "./audit-result";

const usage = `codeblast supplement [repo] --base REF [--head HEAD] [--project DIR] [--reads reads.json] [--auto-dirs] [--rules rules.json] [--narrow] [--run [--with-changed]] [--compare-list path.json | --compare-report result.json --report-head SHA] [--json]
codeblast supplement [repo] --base REF --record-reads NEW_FILE --test PATH [--test PATH] --run [--project DIR] [--json]
codeblast supplement [repo] --history N [--head HEAD] [--project DIR] [--json]
Add direct file readers to your existing checks. Never use this to skip other tests.
--narrow is experimental. Omit supplemental files whose recognized slice is unchanged.
--record-reads runs explicitly named project-relative tests at base and creates a new file.
--reads adds tests observed reading changed files at that exact base and project.
--auto-dirs adds possible directory readers without loading a rules file.
--compare-list reads Vitest list --filesOnly --json for planning only.
--compare-report uses only fully passing files from trusted Vitest JSON. Supply the full run SHA.
Only --run executes tests, in a fresh checkout sharing installed dependencies.
Use trusted repositories and a disposable environment. Working tree edits are ignored.
0 = plan, no matches or passed. 1 = test failure. 2 = incomplete or invalid.`;

async function execute(
  repo: string,
  head: string,
  project: string,
  tests: string[],
  timeout: number,
  changedBase?: string,
  tracking?: Map<string, string>,
) {
  const started = performance.now();
  const names = tests.map((t) => path.posix.relative(project, t));
  if (
    names.some((n) => !n || n.startsWith("-") || n.startsWith("../") || /[\x00-\x1f\\:]/.test(n)) ||
    names.join(" ").length > 48000
  )
    throw Error("Unsupported or oversized test list. Run the full suite.");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-extra-"));
  try {
    const tree = path.join(tmp, "repo"),
      report = path.join(tmp, "report.json");
    gitText(
      tmp,
      "-c",
      "core.hooksPath=/dev/null",
      "clone",
      "-q",
      "--shared",
      "--no-checkout",
      "--",
      repo,
      tree,
    );
    gitText(tree, "-c", "core.hooksPath=/dev/null", "checkout", "--detach", "-q", head);
    const cwd = path.join(tree, project);
    if (fs.realpathSync(cwd) !== fs.realpathSync(tree) + (project === "." ? "" : path.sep + project))
      throw Error("Project must be a tracked directory");
    let bin = "";
    for (const dir of new Set([project, "."])) {
      const deps = path.join(repo, dir, "node_modules");
      if (!fs.existsSync(deps)) continue;
      fs.symlinkSync(fs.realpathSync(deps), path.join(tree, dir, "node_modules"), "junction");
      const runner = path.join(deps, "vitest", "vitest.mjs");
      if (!bin && fs.existsSync(runner)) bin = runner;
    }
    if (!bin) throw Error("Missing installed Vitest in project or root");
    const version = JSON.parse(fs.readFileSync(path.join(path.dirname(bin), "package.json"), "utf8")).version;
    const tracing = tracking ? instrument(tmp, tree, tests, tracking) : undefined;
    const { exit, emptyNotice } = await runTimed(
      [
        "Bun" in globalThis ? "node" : process.execPath,
        bin,
        "run",
        ...(changedBase ? ["--changed", changedBase] : names),
        "--reporter=json",
        "--outputFile=" + report,
      ],
      cwd,
      timeout * 1000,
      tracing?.env,
    );
    if (!fs.existsSync(report) && changedBase)
      return {
        ...emptySelection(version, "selected", exit, emptyNotice),
        version,
        elapsed_ms: Math.round(performance.now() - started),
        edges: undefined,
        active: [] as string[],
        missing_or_inactive: [] as string[],
        additional: [] as string[],
      };
    if (!fs.existsSync(report) || fs.statSync(report).size > 64 * 1024 * 1024)
      throw Error("Missing or oversized Vitest report");
    const raw = JSON.parse(fs.readFileSync(report, "utf8"));
    const run = parseReport(raw, cwd, exit);
    const active = new Set<string>();
    for (const f of raw.testResults)
      if (f.status === "failed" || f.assertionResults.some((x: { status: string }) => x.status === "passed"))
        active.add(path.relative(cwd, path.resolve(cwd, f.name)).split(path.sep).join("/"));
    return {
      ...run,
      edges: tracing?.finish(),
      version,
      elapsed_ms: Math.round(performance.now() - started),
      active: [...active].sort(),
      missing_or_inactive: names.filter((n) => !active.has(n)),
      additional: changedBase ? [] : run.files.filter((n) => !names.includes(n)),
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
function listPaths(file: string, root: string, repo: string, head: string, index: ReturnType<typeof selectionIndex>) {
  const siblings = new Set<string>();
  let tracked: Map<string, string> | undefined;
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(raw)) throw Error("Expected Vitest list --filesOnly --json array");
  const paths = new Set<string>();
  for (const entry of raw) {
    const name = entry?.file;
    if (typeof name !== "string" || !name || name.includes("\0")) throw Error("Missing file in list");
    const rel = path.relative(root, path.resolve(root, name)).split(path.sep).join("/");
    if (!rel) throw Error("Expected a file in Vitest list");
    if (rel === ".." || rel.startsWith("../")) {
      const sibling = path.relative(repo, path.resolve(root, name)).split(path.sep).join("/");
      tracked ??= index.files(head);
      if (!tracked.has(sibling)) throw Error("Expected a tracked sibling file inside the repository");
      siblings.add(sibling);
      continue;
    }
    paths.add(rel);
  }
  return { paths, siblings: [...siblings].sort() };
}
async function main() {
  const started = performance.now();
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "record-reads": { type: "string" },
      test: { type: "string", multiple: true },
      reads: { type: "string" },
      "auto-dirs": { type: "boolean" },
      rules: { type: "string" },
      narrow: { type: "boolean" },
      "compare-list": { type: "string" },
      "compare-report": { type: "string" },
      "report-head": { type: "string" },
      base: { type: "string" },
      head: { type: "string" },
      project: { type: "string" },
      history: { type: "string" },
      "with-changed": { type: "boolean" },
      run: { type: "boolean" },
      json: { type: "boolean" },
      timeout: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (v.help) {
    console.log(usage);
    return;
  }
  const project = v.project ?? ".",
    timeout = Number(v.timeout ?? 120);
  if (
    positionals.length > 1 ||
    (v.reads !== undefined && (!v.reads || !v.base)) ||
    (v.test !== undefined && !v["record-reads"]) ||
    (v["record-reads"] !== undefined &&
      (!v["record-reads"] ||
        !v.run ||
        !v.base ||
        !v.test?.length ||
        v.head !== undefined ||
        v.reads ||
        v.rules ||
        v.narrow ||
        v["auto-dirs"] ||
        v["with-changed"])) ||
    (v.rules !== undefined && (!v.rules || v.history !== undefined)) ||
    Boolean(v.base) === (v.history !== undefined) ||
    (v.history !== undefined && (v.run || v.narrow || v["auto-dirs"])) ||
    (v["compare-list"] !== undefined && (!v["compare-list"] || v.run || v.history !== undefined)) ||
    (!v.run && v["with-changed"]) ||
    ((v["compare-report"] !== undefined || v["report-head"] !== undefined) &&
      (!v["compare-report"] || !v["report-head"] || v["compare-list"] !== undefined ||
       v.run || v.history !== undefined || v.narrow)) ||
    (!v.run && v.timeout !== undefined) ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 1800
  )
    throw Error(usage);
  if (
    project !== "." &&
    project.split("/").some((p) => !p || [".", "..", ".git", "node_modules"].includes(p) || p.includes("\\"))
  )
    throw Error("Expected a repository-relative project directory");
  const repo = fs.realpathSync(positionals[0] ?? ".");
  if (fs.realpathSync(gitText(repo, "rev-parse", "--show-toplevel")) !== repo)
    throw Error("Expected Git root");
  const head = revision(repo, v["record-reads"] ? v.base! : (v.head ?? "HEAD"));
  if (project !== "." && gitText(repo, "cat-file", "-t", head + ":" + project) !== "tree")
    throw Error("Project directory not tracked");
  const common = { schema_version: "1", head, project, scope: "direct-file-reads", ci_verdict: "unknown" };
  if (v.history !== undefined) {
    const n = Number(v.history);
    if (!Number.isInteger(n) || n < 1 || n > 500) throw Error("History must be between 1 and 500");
    const h = history(repo, head, n, project);
    const code = h.compared === n ? 0 : 2;
    console.log(
      v.json
        ? JSON.stringify({ ...common, ...h, executed: false, exit: code })
        : h.matched +
            " matched among " +
            h.compared +
            " of " +
            n +
            " requested first-parent pairs. No tests run.",
    );
    process.exitCode = code;
    return;
  }
  const base = revision(repo, v.base!);
  if (v["record-reads"]) {
    const destination = v["record-reads"];
    if (fs.existsSync(destination)) throw Error("Read baseline already exists. Choose a new file.");
    const tracked = trackedFiles(repo, base);
    const tests = v.test!.map((t) => (project === "." ? t : project + "/" + t)).sort();
    checkTests(tests, project, tracked);
    const { edges, ...result } = await execute(repo, base, project, tests, timeout, undefined, tracked);
    if (
      !edges ||
      result.exit ||
      result.missing_or_inactive.length ||
      result.additional.length ||
      result.skipped
    )
      throw Error(
        "Baseline must pass with exactly the requested files active and no skips. Nothing recorded.",
      );
    const empty = tests.filter((t) => !edges.some((e) => e.test === t));
    if (!edges.length) throw Error("No attributable tracked reads. No baseline written.");
    saveSnapshot(
      destination,
      { format: "codeblast-reads-v1", project, base, vitest: result.version, tests, edges },
      tracked,
    );
    console.log(
      v.json
        ? JSON.stringify({
            ...common,
            scope: "runtime-baseline",
            base,
            status: "recorded",
            executed: true,
            exit: 0,
            recorded_edges: edges.length,
            without_reads: empty,
            run: result,
          })
        : "Recorded " + edges.length + " read edges. Tests without observed reads: " + empty.length,
    );
    return;
  }
  const index = selectionIndex(repo);
  const reported = (() => {
    const file = v["compare-report"];
    if (!file) return;
    if (v["report-head"] !== head) throw Error("Report SHA must match the full candidate commit");
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error("Invalid Vitest report size");
    const raw = fs.readFileSync(file);
    const coverage = reportCoverage(JSON.parse(raw.toString("utf8")), repo, project, index.files(head));
    const { paths, ...summary } = coverage;
    return { paths, receipt: { head, sha256: createHash("sha256").update(raw).digest("hex"), ...summary } };
  })();
  const changes = changedPaths(repo, base, head);
  const plan = fileImpact(repo, base, head, changes, project, index);
  const projections = assess(repo, base, head, plan, index);
  const directory = v.rules
    ? addRules(repo, head, project, fs.readFileSync(v.rules, "utf8"), changes, plan, index)
    : undefined;
  const inferred = v["auto-dirs"] ? addAuto(repo, project, base, head, changes, plan, !!v.narrow, index) : undefined;
  const observed = v.reads ? applyReads(repo, base, head, project, v.reads, changes, plan, index) : undefined;
  const scan_ms = Math.round(performance.now() - started);
  if (v["with-changed"]) gitText(repo, "merge-base", "--is-ancestor", base, head);
  const selected = v["with-changed"] ? await execute(repo, head, project, [], timeout, base) : undefined;
  const list = v["compare-list"]
    ? listPaths(v["compare-list"], path.resolve(repo, project), repo, head, index)
    : undefined;
  const done = reported?.paths ?? list?.paths ?? new Set(selected?.active ?? []);
  const overlap = plan.eligible.filter((f) => done.has(path.posix.relative(project, f)));
  const unchanged = new Set(projections.filter((p) => p.unchanged).map((p) => p.source));
  for (const match of directory?.matches ?? []) unchanged.delete(match.test);
  for (const test of inferred?.forced ?? []) unchanged.delete(test);
  for (const t of observed?.matched ?? []) unchanged.delete(t);
  const extra = plan.eligible.filter((f) => !done.has(path.posix.relative(project, f)));
  const deferred = v.narrow ? extra.filter((f) => unchanged.has(f)) : [];
  const remaining = extra.filter((f) => !v.narrow || !unchanged.has(f));
  const run = v.run && remaining.length ? await execute(repo, head, project, remaining, timeout) : undefined;
  const incomplete = Boolean(v.run && (plan.manual.length || run?.missing_or_inactive.length));
  const code = incomplete ? 2 : selected?.exit || run?.exit || 0;
  const status = incomplete
    ? "incomplete"
    : code
      ? "failed"
      : run || selected
        ? "passed"
        : deferred.length && !remaining.length && !plan.manual.length
          ? "deferred"
          : !plan.paths.length
            ? "no-match"
            : "planned";
  const result = {
    ...common,
    base,
    ...plan,
    ...(directory ? { scope: "direct-and-declared", directory } : {}),
    ...(inferred ? { scope: "with-inferred-directories", inferred } : {}),
    ...(observed ? { observed, scope: "with-observed-reads" } : {}),
    ...(reported ? { report: reported.receipt } : {}),
    comparison: reported ? "reported" : list ? "listed" : selected ? "executed" : "none",
    compared_files: done.size,
    ...(list ? { listed_outside_project: list.siblings } : {}),
    overlap,
    projections,
    narrow: !!v.narrow,
    deferred,
    remaining,
    timing_ms: {
      analysis: scan_ms,
      selected: selected?.elapsed_ms ?? 0,
      supplement: run?.elapsed_ms ?? 0,
      total: Math.round(performance.now() - started),
    },
    executed: !!run || !!selected,
    selected,
    run,
    status,
    exit: code,
  };
  if (v.json) console.log(JSON.stringify(result));
  else {
    console.log(
      status +
        " · " +
        plan.eligible.length +
        " Vitest files, " +
        plan.manual.length +
        " manual. Keep existing checks.",
    );
    console.log(
      "Overlap " +
        overlap.length +
        " (" +
        result.comparison +
        ") · " +
        deferred.length +
        " deferred · " +
        remaining.length +
        " remaining · " +
        result.timing_ms.total +
        " ms",
    );
    if (reported)
      console.log("Vitest report " + reported.receipt.sha256 + " at " + head +
        " · " + reported.receipt.inactive.length + " incomplete · " +
        reported.receipt.siblings.length + " outside the project. No tests executed.");
    if (list?.siblings.length)
      console.log(list.siblings.length + " listed files outside this project are reported separately.");
    if (deferred.length && !run && !selected) console.log("No tests executed.");
    for (const file of deferred) console.log("Deferred by --narrow: " + file);
    for (const m of inferred?.evidence ?? [])
      console.log(
        m.test +
          ":" +
          m.line +
          " roots " +
          ((m.patterns?.include ?? m.roots).join(", ") || "unresolved") +
          " matches " +
          m.files.length,
      );
    if (observed?.new_files.length)
      console.log(
        observed.new_files.length +
          " new project files have no base read history. Check --auto-dirs and keep full checks.",
      );
    for (const e of observed?.evidence ?? [])
      console.log(e.file + " -> " + e.test + ":" + e.line + " (observed at base)");
    for (const m of directory?.matches ?? [])
      console.log("Directory rule " + m.rule + ": " + m.files.join(", ") + " -> " + m.test);
    for (const e of plan.evidence)
      console.log(e.file + " -> " + e.source + ":" + e.line + " (" + e.revision + ")");
    for (const f of plan.manual) console.log("Review manually: " + f);
    if (selected)
      console.log(
        "Changed run exit " +
          selected.exit +
          " · " +
          selected.active.length +
          " active, " +
          remaining.length +
          " to supplement. Failed: " +
          selected.failed.join(", "),
      );
    if (run)
      console.log(
        "Failed: " + run.failed.join(", ") + " / missing or inactive: " + run.missing_or_inactive.join(", "),
      );
  }
  process.exitCode = code;
}
try {
  await main();
} catch (e) {
  const error = (e as Error).message;
  if (process.argv.includes("--json"))
    console.log(JSON.stringify({ schema_version: "1", status: "error", error, exit: 2 }));
  else console.error(error);
  process.exitCode = 2;
}
