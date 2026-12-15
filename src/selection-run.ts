import { checkProjectLabels } from "./vitest-project.ts";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { runTimed } from "./proc.ts";
import { checkoutReplay } from "./replay-checkout.ts";
import { emptySelection, parseReport } from "./audit-result.ts";
import { fullyPassed } from "./report-coverage.ts";
import { instrument } from "./runtime-reads.ts";
import { gitText } from "./git-tree.ts";

export async function execute(
  repo: string,
  head: string,
  project: string,
  tests: string[],
  timeout: number,
  options: {
    changedBase?: string;
    vitestProject?: string;
    tracking?: Map<string, string>;
    recordDirs?: boolean;
    requireAssertions?: boolean;
    budget?: { remainingMs(timeout: number): number };
    supplement?: boolean;
    reuseCheckout?: boolean;
  } = {},
) {
  const { changedBase, tracking, requireAssertions, budget } = options;
  const started = performance.now();
  const names = tests.map((t) => path.posix.relative(project, t));
  if (
    names.some((n) => !n || n.startsWith("-") || n.startsWith("../") || /[\x00-\x1f\\:]/.test(n)) ||
    names.join(" ").length > 48000
  )
    throw Error("Unsupported or oversized test list. Run the full suite.");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-extra-"));
  try {
    const tree = options.reuseCheckout ? repo : path.join(tmp, "repo"),
      report = path.join(tmp, "report.json");
    if (!options.reuseCheckout) {
      gitText(tmp, "-c", "core.hooksPath=/dev/null", "clone", "-q", "--shared", "--no-checkout", "--", repo, tree);
      checkoutReplay(repo, tree, head, () =>
        gitText(tree, "-c", "core.hooksPath=/dev/null", "checkout", "--detach", "-q", head),
      );
    }
    const cwd = path.join(tree, project);
    if (fs.realpathSync(cwd) !== fs.realpathSync(tree) + (project === "." ? "" : path.sep + project))
      throw Error("Project must be a tracked directory");
    let bin = "";
    for (const dir of new Set([project, "."])) {
      const deps = path.join(repo, dir, "node_modules");
      if (!fs.existsSync(deps)) continue;
      if (!options.reuseCheckout)
        fs.symlinkSync(fs.realpathSync(deps), path.join(tree, dir, "node_modules"), "junction");
      const runner = path.join(deps, "vitest", "vitest.mjs");
      if (!bin && fs.existsSync(runner)) bin = runner;
    }
    if (!bin) throw Error("Missing installed Vitest in project or root");
    const version = JSON.parse(fs.readFileSync(path.join(path.dirname(bin), "package.json"), "utf8")).version;
    const tracing = tracking ? instrument(tmp, tree, tests, tracking, options.recordDirs) : undefined;
    const timeoutMs = budget ? budget.remainingMs(timeout) : timeout * 1000;
    if (timeoutMs < 1) throw Error("Replay budget exhausted");
    const { exit, emptyNotice } = await runTimed(
      [
        "Bun" in globalThis ? "node" : process.execPath,
        bin,
        "run",
        ...(options.vitestProject ? ["--project", options.vitestProject] : []),
        ...(changedBase ? ["--changed", changedBase] : names),
        // A project bail threshold can leave other requested readers inactive.
        // Only the extra run should collect all failures within its time budget.
        ...(options.supplement ? ["--bail=0"] : []),
        "--reporter=json",
        "--outputFile=" + report,
      ],
      cwd,
      timeoutMs,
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
    checkProjectLabels(raw, options.vitestProject);
    const run = parseReport(raw, cwd, exit);
    if (requireAssertions && run.failure_evidence?.some(row => !row.failed_tests))
      throw Error("Suite failed without a failing assertion");
    const active = new Set<string>();
    const partial: string[] = [];
    for (const f of raw.testResults) {
      if (f.status !== "failed" && !f.assertionResults.some((x: { status: string }) => x.status === "passed"))
        continue;
      const file = path.relative(cwd, path.resolve(cwd, f.name)).split(path.sep).join("/");
      active.add(file);
      // A known failure already fails the command. Never retry it into a pass.
      if (changedBase && f.status !== "failed" && !fullyPassed(f)) partial.push(file);
    }
    return {
      ...run,
      edges: tracing?.finish(),
      version,
      elapsed_ms: Math.round(performance.now() - started),
      active: [...active].sort(),
      ...(partial.length ? { partial: partial.sort() } : {}),
      missing_or_inactive: names.filter((n) => !active.has(n)),
      additional: changedBase ? [] : run.files.filter((n) => !names.includes(n)),
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
