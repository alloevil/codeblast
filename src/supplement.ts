import { execute } from "./selection-run.ts";
import { failureSummary } from "./audit-result.ts";
import { selectionIndex } from "./selection-index.ts";
import { namedProject } from "./vitest-project.ts";
import { producerExits, readReports } from "./report-coverage.ts";
import { checkTests, applyReads, saveSnapshot } from "./runtime-reads.ts";
import { trackedFiles } from "./audit-discover.ts";
import { addAuto, directoryContribution } from "./auto-directories.ts";
import { addRules } from "./directory-rules.ts";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileImpact, gitText, history, revision } from "./file-impact.ts";
import { assess } from "./read-scope.ts";
import { changedPaths } from "./change-tests.ts";

const usage = `codeblast supplement [repo] --base REF [--head HEAD] [--project DIR] [--reads reads.json] [--auto-dirs] [--rules rules.json] [--narrow] [--run [--with-changed] [--vitest-project NAME]] [--compare-list path.json | --compare-report result.json [--report-exit CODE] ... --report-head SHA [--report-root DIR]] [--json]
codeblast supplement [repo] --base REF --record-reads NEW_FILE [--record-dirs] --test PATH [--test PATH] --run [--project DIR] [--json]
codeblast supplement [repo] --history N [--head HEAD] [--project DIR] [--json]
Add direct file readers to your existing checks. Never use this to skip other tests.
--narrow is experimental. Omit supplemental files whose recognized slice is unchanged.
--record-reads runs explicitly named project-relative tests at base and creates a new file.
--record-dirs also records successful directory listings below the repository root.
--reads adds observed readers at the exact base and project, including directory descendants.
--auto-dirs adds possible directory readers without loading a rules file.
--rules maps project roots, repository directories (repoRoots) or exact repository files (repoFiles) to project tests.
--vitest-project selects a named Vitest project for both runs. --project sets the directory.
--report-project declares the named project of all trusted reports. Must match --vitest-project.
--compare-list reads Vitest list --filesOnly --json for planning only.
--compare-report uses only fully passing files from trusted Vitest JSON. Repeat for disjoint shards with one full run SHA.
--report-exit passes the recorded Vitest exit per report. All supplied exits must be zero.
--report-root specifies the absolute repository root on the reporting runner.
--reuse-checkout with --compare-report --run executes remaining tests in a clean disposable checkout at the report SHA.
When the reports already cover every eligible test, no checkout validation or test process is needed.
With reports, --run executes only remaining readers. Do not use --with-changed.
Only --run executes tests. By default it uses a fresh checkout sharing installed dependencies.
Use trusted repositories and a disposable environment. Keep generated files and reports outside a reused checkout.
0 = plan, no matches or passed. 1 = test failure. 2 = incomplete or invalid.`;

function requireCleanHead(repo: string, head: string, project: string, tracked: ReadonlyMap<string, string>) {
  // Status alone hides skipped paths and files marked assume-unchanged.
  if (revision(repo, "HEAD") !== head ||
      gitText(repo, "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none") ||
      /(?:^|\0)[Sa-z] /.test(gitText(repo, "ls-files", "-v", "-z")))
    throw Error("--reuse-checkout requires a clean, complete checkout at the report SHA");
  // A generated config can shadow the committed runner settings while
  // status stays clean. Check names in the launch directory without loading config code.
  for (const stem of ["vitest.config", "vite.config"]) {
    for (const ext of ["ts", "mts", "cts", "js", "mjs", "cjs"]) {
      const file = path.posix.join(project, stem + "." + ext);
      const entry = fs.lstatSync(path.join(repo, file), { throwIfNoEntry: false });
      if (entry && (!entry.isFile() || !tracked.has(file)))
        throw Error("--reuse-checkout requires a tracked regular runner config: " + file +
          ". Use a fresh checkout or omit --reuse-checkout.");
    }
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
      "record-dirs": { type: "boolean" },
      test: { type: "string", multiple: true },
      reads: { type: "string" },
      "auto-dirs": { type: "boolean" },
      rules: { type: "string" },
      narrow: { type: "boolean" },
      "compare-list": { type: "string" },
      "report-exit": { type: "string", multiple: true },
      "compare-report": { type: "string", multiple: true },
      "reuse-checkout": { type: "boolean" },
      "report-root": { type: "string", multiple: true },
      "report-head": { type: "string", multiple: true },
      base: { type: "string" },
      head: { type: "string" },
      project: { type: "string" },
      history: { type: "string" },
      "with-changed": { type: "boolean" },
      "vitest-project": { type: "string", multiple: true },
      "report-project": { type: "string", multiple: true },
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
  const vitestProject = namedProject(v["vitest-project"]);
  if (vitestProject && (!v.run || v["record-reads"] !== undefined))
    throw Error("--vitest-project requires --run without --record-reads");
  // A JSON reporter may omit the project even for multi-project runs.
  // Require an explicit declaration from the producer alongside its SHA.
  if (v["report-project"] || (v["compare-report"] && vitestProject)) {
    if (!v["compare-report"] || v["report-project"]?.length !== 1 || v["report-project"][0] !== vitestProject)
      throw Error("Named project reuse requires --report-project matching --vitest-project and --compare-report");
  }
  const exits = producerExits(v["compare-report"], v["report-exit"]);
  const project = v.project ?? ".",
    timeout = Number(v.timeout ?? 120);
  if (
    positionals.length > 1 ||
    (v["reuse-checkout"] && (!v.run || !v["compare-report"])) ||
    (v.reads !== undefined && (!v.reads || !v.base)) ||
    ((v.test !== undefined || v["record-dirs"]) && !v["record-reads"]) ||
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
    ((v["compare-report"] !== undefined || v["report-head"] !== undefined || v["report-root"] !== undefined) &&
      (!v["compare-report"] || v["report-head"]?.length !== 1 || (v["report-root"]?.length ?? 0) > 1 || v["compare-list"] !== undefined ||
       v["with-changed"] || v["record-reads"] !== undefined || v.history !== undefined || v.narrow)) ||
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
    const { edges, ...result } = await execute(repo, base, project, tests, timeout, { tracking: tracked, recordDirs: v["record-dirs"] });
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
      { format: v["record-dirs"] ? "codeblast-reads-v2" : "codeblast-reads-v1", project, base, vitest: result.version, tests, edges },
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
    const files = v["compare-report"];
    if (!files) return;
    if (v["report-head"]?.[0] !== head) throw Error("Report SHA must match the full candidate commit");
    return readReports(files, head, v["report-root"]?.[0] ?? repo, project, index.files(head), vitestProject);
  })();
  const changes = changedPaths(repo, base, head);
  const plan = fileImpact(repo, base, head, changes, project, index);
  const projections = assess(repo, base, head, plan, index);
  const directory = v.rules
    ? addRules(repo, head, project, fs.readFileSync(v.rules, "utf8"), changes, plan, index)
    : undefined;
  // Snapshot direct readers and explicit rules before addAuto mutates the plan.
  const otherReaders = v["auto-dirs"] ? new Set(plan.paths) : undefined;
  const scans = otherReaders ? addAuto(repo, project, base, head, changes, plan, !!v.narrow, index) : undefined;
  const observed = v.reads ? applyReads(repo, base, head, project, v.reads, changes, plan, index) : undefined;
  const scan_ms = Math.round(performance.now() - started);
  if (v["with-changed"]) gitText(repo, "merge-base", "--is-ancestor", base, head);
  const selected = v["with-changed"] ? await execute(repo, head, project, [], timeout, { changedBase: base, vitestProject }) : undefined;
  const list = v["compare-list"]
    ? listPaths(v["compare-list"], path.resolve(repo, project), repo, head, index)
    : undefined;
  const done = reported?.paths ?? list?.paths ?? new Set(selected?.active ?? []);
  for (const file of selected?.partial ?? []) done.delete(file);
  const overlap = plan.eligible.filter((f) => done.has(path.posix.relative(project, f)));
  const unchanged = new Set(projections.filter((p) => p.unchanged).map((p) => p.source));
  // An observed partial run takes precedence over projection-based deferral.
  for (const file of selected?.partial ?? []) unchanged.delete(path.posix.join(project, file));
  for (const match of directory?.matches ?? []) unchanged.delete(match.test);
  for (const test of scans?.forced ?? []) unchanged.delete(test);
  for (const t of observed?.matched ?? []) unchanged.delete(t);
  const extra = plan.eligible.filter((f) => !done.has(path.posix.relative(project, f)));
  const deferred = v.narrow ? extra.filter((f) => unchanged.has(f)) : [];
  const remaining = extra.filter((f) => !v.narrow || !unchanged.has(f));
  // A recorded read can corroborate a scan without adding a new path.
  if (otherReaders) for (const test of observed?.matched ?? []) otherReaders.add(test);
  const inferred = scans && otherReaders
    ? { ...scans, ...directoryContribution(scans.evidence, remaining, otherReaders) }
    : undefined;
  const reuseCheckout = v["reuse-checkout"];
  // The worktree cannot affect a fully covered result: reports and planning are
  // verified against Git objects, and no test process will read the checkout.
  // Keep the strict checks immediately around every actual reused execution.
  if (reuseCheckout && remaining.length) requireCleanHead(repo, head, project, index.files(head));
  const run = v.run && remaining.length
    ? await execute(repo, head, project, remaining, timeout, { supplement: true, reuseCheckout, vitestProject })
    : undefined;
  if (reuseCheckout && run) requireCleanHead(repo, head, project, index.files(head));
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
            : reported && v.run && overlap.length && !remaining.length
              ? "covered"
              : "planned";
  const result = {
    ...common,
    base,
    ...plan,
    vitest_project: vitestProject,
    ...(directory ? { scope: "direct-and-declared", directory } : {}),
    ...(inferred ? { scope: "with-inferred-directories", inferred } : {}),
    ...(observed ? { observed, scope: "with-observed-reads" } : {}),
    ...(reported ? { report: { ...reported.receipt, producer_exits: exits } } : {}),
    ...(reuseCheckout ? { checkout: "current" } : {}),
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
    if (vitestProject) console.log("Vitest project: " + vitestProject);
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
        (exits ? " · declared successful exits: " + exits.length : " · verify producer success separately") +
        " · " + reported.receipt.inactive.length + " incomplete · " +
        reported.receipt.siblings.length + " outside the project." + (run ? "" : " No tests executed."));
    if (list?.siblings.length)
      console.log(list.siblings.length + " listed files outside this project are reported separately.");
    if (deferred.length && !run && !selected) console.log("No tests executed.");
    for (const file of deferred) console.log("Deferred by --narrow: " + file);
    if (inferred) {
      console.log("Remaining tests matched only by inferred directories: " + inferred.only_remaining.length);
      for (const row of inferred.by_file.slice(0, 5))
        console.log(row.file + " matches " + row.tests + " of these tests (" + row.exclusive + " exclusive)");
    }
    for (const m of inferred?.evidence ?? [])
      console.log(
        m.test +
          ":" +
          m.line +
          (m.snapshot ? " snapshots from " + m.snapshot.pattern :
            m.fixture ? " reads " + m.fixture.file + " via " + m.fixture.helper + ":" + m.fixture.line :
            " roots " + ((m.patterns?.include ?? m.roots).join(", ") || "unresolved")) +
          " matches " +
          m.files.length,
      );
    if (observed?.new_files.length)
      console.log(
        observed.new_files.length +
          " new project files lack exact file reads at base. Check --auto-dirs and keep full checks.",
      );
    for (const e of observed?.evidence ?? [])
      console.log(e.file + " -> " + e.test + ":" + e.line + (e.directory ? " (directory listed at base: " + e.directory + ")" : " (observed at base)"));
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
    if (selected?.failure_evidence) console.log(failureSummary(selected.failure_evidence));
    if (run)
      console.log(
        "Failed: " + run.failed.join(", ") + " / missing or inactive: " + run.missing_or_inactive.join(", "),
      );
    if (run?.failure_evidence) console.log(failureSummary(run.failure_evidence));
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
