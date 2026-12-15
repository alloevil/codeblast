import { selectionMemo } from "./doctor-selection";
import { historicalCI } from "./doctor-ci";
import { priority, byPriority, replayBudget } from "./doctor-priority";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { changedPaths } from "./change-tests";
import { addAuto } from "./auto-directories";
import { applyReads } from "./runtime-reads";
import { fileIndex, gitText, matchAssets, revision } from "./file-impact";
import { selectionIndex } from "./selection-index";
import { execute } from "./selection-run";

const usage = `codeblast doctor [repo] [--head REF] [--project DIR] [--limit N] [--reads FILE] [--ci] [--json]
  --ci shows historical GitHub Actions trigger hints without changing replay selection.
  Scan recent first-parent changes without running tests. --reads applies to HEAD's parent only.
  --verify [--max-replays N] [--timeout SECONDS] [--budget SECONDS] executes historical code with installed
  dependencies. Only use trusted history in a disposable environment without secrets.
  --reuse-changed shares a fully passing nonempty changed run across targets of the same commit pair.
  Default: 10 changes, 1 replay when requested, 120 seconds per Vitest process, 300 seconds across replays.
  Exit: 0 plan or no confirmed miss, 1 reproduced miss, 2 incomplete or invalid.`;

type Target = { base: string; head: string; test: string };
async function replay(repo: string, project: string, t: Target, timeout: number, budget: ReturnType<typeof replayBudget>,
  memo?: ReturnType<typeof selectionMemo>) {
  const runs: Record<string, unknown> = {};
  let reusedFrom: string | undefined;
  let stage = "";
  async function step(name: string, sha: string, native = false) {
    stage = name;
    if (budget.exhausted()) throw Error("Replay budget exhausted");
    const cached = native ? memo?.lookup(t) : undefined;
    if (cached) {
      reusedFrom = cached.reused_from;
      runs[name] = cached;
      return cached;
    }
    const r = await execute(repo, sha, project, native ? [] : [t.test], timeout, {
      changedBase: native ? t.base : undefined,
      requireAssertions: !native,
      budget,
    });
    const { exit, files, failed, passed, skipped, failures, version } = r;
    const summary = { exit, files, failed, passed, skipped, failures, version };
    runs[name] = summary;
    if (native) memo?.remember(t, summary, r.active);
    if (!native && (r.missing_or_inactive.length || r.additional.length || files.length !== 1))
      throw Error("Target was inactive or the filter matched other files");
    return summary;
  }
  const result = (verdict: string, reason: string) => ({
    ...t, verdict, reason: reusedFrom ? reason + " (changed run shared with " + JSON.stringify(reusedFrom) + ")" : reason, runs,
  });
  try {
    const before = await step("baseline", t.base);
    if (before.exit || !before.passed) throw Error("Target did not pass at base");
    const selected = await step("selected", t.head, true);
    if (selected.files.includes(path.posix.relative(project, t.test)))
      return result("listed", "Target already present in Vitest report");
    if (selected.exit) throw Error("Native selection failed");
    const direct = await step("direct", t.head);
    if (!direct.exit) return result("passed", "Omitted target passed");
    const repeat = await step("repeat", t.head);
    if (JSON.stringify(direct) !== JSON.stringify(repeat)) throw Error("Target failure was unstable");
    const restored = await step("restored", t.base);
    if (JSON.stringify(before) !== JSON.stringify(restored)) throw Error("Baseline did not reproduce");
    return result("missed", "Native selection exited zero and omitted a repeatable assertion failure");
  } catch (e) {
    return result("inconclusive", stage + ": " + (e as Error).message);
  }
}

function count(value: string, max: number) {
  if (!/^\d+$/.test(value) || +value < 1 || +value > max) throw Error(usage);
  return Number(value);
}

async function main() {
  const { values: v, positionals } = parseArgs({ allowPositionals: true, options: {
    head: { type: "string" }, project: { type: "string" }, limit: { type: "string" },
    "reuse-changed": { type: "boolean" }, ci: { type: "boolean" }, reads: { type: "string" }, verify: { type: "boolean" }, timeout: { type: "string" },
    budget: { type: "string" }, "max-replays": { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
  }});
  if (v.help) return console.log(usage);
  if (positionals.length > 1 || (!v.verify && (v["reuse-changed"] || v.budget !== undefined || v.timeout !== undefined || v["max-replays"] !== undefined)))
    throw Error(usage);
  const limit = count(v.limit ?? "10", 100), max = count(v["max-replays"] ?? "1", 20);
  const timeout = count(v.timeout ?? "120", 1800);
  const seconds = count(v.budget ?? "300", 7200);
  const repo = fs.realpathSync(positionals[0] ?? ".");
  if (fs.realpathSync(gitText(repo, "rev-parse", "--show-toplevel")) !== repo) throw Error("Expected Git root");
  const head = revision(repo, v.head ?? "HEAD");
  const commits = gitText(repo, "rev-list", "--first-parent", "--max-count=" + (limit + 1), head).split("\n");
  if (commits.length < 2) throw Error("Need a parent commit. Fetch more history.");
  const index = selectionIndex(repo);
  const projects = [...new Set([...index.files(head).keys()]
    .filter(f => /(^|\/)vitest\.config\.[cm]?[jt]s$/.test(f) && !f.split("/").includes("node_modules"))
    .map(f => path.posix.dirname(f)))].sort();
  const project = v.project ?? (projects.length === 1 ? projects[0] : ".");
  if (project !== "." && (project.split("/").some(p => !p || [".","..",".git","node_modules"].includes(p))
    || /[\\:\x00-\x1f]/.test(project) || gitText(repo, "cat-file", "-t", head + ":" + project) !== "tree"))
    throw Error("Expected a tracked project directory");
  if (v.verify && !v.project && projects.length > 1) throw Error("Choose --project from " + JSON.stringify(projects));
  const read = fileIndex(repo, project, index);
  let after = read(head);
  const inspect = historicalCI(repo);
  const ci: Record<string, ReturnType<typeof inspect>> = {};
  const candidates = [];
  for (let i = 1; i < commits.length; i++) {
    const base = commits[i], tip = commits[i-1], before = read(base);
    const files = changedPaths(repo, base, tip);
    const plan = matchAssets(before, after, files);
    const dirs = addAuto(repo, project, base, tip, files, plan, false, index);
    const observed = i === 1 && v.reads !== undefined
      ? applyReads(repo, base, tip, project, v.reads, files, plan, index).evidence : [];
    for (const test of plan.paths) {
      if (before.tracked.get(test) !== after.tracked.get(test)) continue;
      if (v.ci) ci[tip] ??= inspect(after.tracked);
      const reads = observed.filter(e => e.test === test);
      const direct = plan.evidence.filter(e => e.source === test);
      const directories = dirs.evidence.filter(e => e.test === test && e.files.length);
      const evidence = { reads, direct, directories };
      const refs = after.readers.get(test)?.refs ?? [];
      candidates.push({ base, head: tip, test, eligible: plan.eligible.includes(test), ...evidence,
        age: i - 1, priority: priority(evidence, refs) });
    }
    after = before;
  }
  candidates.sort(byPriority);
  const targets = candidates.filter(c => c.eligible);
  const memo = v["reuse-changed"] ? selectionMemo() : undefined;
  const results = [];
  const budget = replayBudget(seconds);
  let exhausted = false;
  if (v.verify) {
    for (const { base, head, test } of targets.slice(0, max)) {
      if (budget.exhausted()) { exhausted = true; break; }
      const result = await replay(repo, project, { base, head, test }, timeout, budget, memo);
      results.push(result);
      if (result.verdict === "inconclusive" && (budget.exhausted() || budget.remainingMs(timeout) < 1)) {
        exhausted = true;
        break;
      }
    }
  }
  const truncated = commits.length <= limit && gitText(repo, "rev-parse", "--is-shallow-repository") === "true";
  const incomplete = exhausted || truncated || results.some(r => r.verdict === "inconclusive") || (v.verify && !targets.length);
  const exit = incomplete ? 2 : results.some(r => r.verdict === "missed") ? 1 : 0;
  const report = { schema_version: "1", head, project, projects, compared: commits.length-1, truncated,
    ...(v.ci ? { ci } : {}),
    ...(v.verify ? { budget_seconds: seconds, budget_exhausted: exhausted } : {}),
    candidates, attempted: results.length, unverified: candidates.length-results.length, results, exit };
  if (v.json) console.log(JSON.stringify(report));
  else {
    console.log(`Doctor · ${project} · ${report.compared} changes · ${candidates.length} unchanged reader candidates · ${results.length} attempted`);
    if (v.ci) console.log("Historical workflow hints only. Job execution and coverage unknown.");
    if (exhausted) console.log("Replay budget exhausted. Remaining candidates were not attempted.");
    if (truncated) console.log("Shallow history: fetch more commits.");
    if (projects.length > 1) console.log("Vitest projects:", JSON.stringify(projects));
    for (const c of candidates.slice(0, 10)) {
      const e = c.reads[0] ?? c.direct[0] ?? c.directories[0];
      console.log(c.head.slice(0,10), JSON.stringify(c.test) + ":" + e.line,
        "<-", JSON.stringify(c.reads[0]?.file ?? c.direct[0]?.file ?? c.directories[0].files[0]),
        c.eligible ? c.priority.kind : "manual", ...(v.ci ? [ci[c.head].scope] : []));
    }
    if (v.ci) {
      for (const sha of new Set(candidates.slice(0, 10).map(c => c.head))) {
        for (const entry of ci[sha].entries) {
          if (!entry.input && !entry.alternatives.length) continue;
          const hints = entry.alternatives.map(a => a.relation + " " + a.kind + (a.shard ? " (shard)" : "") + " L" + a.line);
          console.log(sha.slice(0, 10), JSON.stringify(entry.file) + ":" + entry.line,
            entry.input ? "input " + JSON.stringify(entry.input) : "selection",
            hints.length ? "· other commands " + hints.join(", ") : "");
        }
      }
    }
    for (const r of results) console.log(r.verdict, r.head.slice(0,10), JSON.stringify(r.test), r.reason);
    if (!v.verify && targets.length) console.log("Candidates only. On trusted code, rerun with --verify.");
    if (!targets.length) console.log("No eligible targets. Keep normal CI enabled.");
  }
  process.exitCode = exit;
}
main().catch(e => {
  const error = (e as Error).message;
  if (process.argv.includes("--json")) console.log(JSON.stringify({ error, exit: 2 }));
  else console.error(error);
  process.exitCode = 2;
});
