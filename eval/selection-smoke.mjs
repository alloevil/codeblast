// Integration test for the packaged Node entrypoint, including the Git range path.
import { strict as assert } from "node:assert";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const pkg = path.resolve("eval/selection");
const bin = path.resolve("dist/bin.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-smoke-"));
const repo = path.join(tmp, "project");
fs.mkdirSync(repo);
function command(args, expected = 0) {
  const r = spawnSync(args[0], args.slice(1), { cwd: repo, encoding: "utf8" });
  assert.equal(r.status, expected, JSON.stringify({ args, stdout: r.stdout, stderr: r.stderr }));
  return r.stdout.trim();
}
const git = (...args) => command(["git", "-c", "core.hooksPath=/dev/null", ...args]);
const save = (file, value) => fs.writeFileSync(path.join(repo, file), value);
const commit = () => {
  git("add", "-u");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "fixture",
  );
  return git("rev-parse", "HEAD");
};
function audit(exit, ...args) {
  const result = JSON.parse(command([process.execPath, bin, "audit-selection", ...args, "--json"], exit));
  assert.equal(result.exit, exit);
  return result;
}
try {
  git("init", "-q");
  save(".gitignore", "node_modules\n");
  save("package.json", '{"type":"module"}');
  save("tsconfig.json", '{"compilerOptions":{"module":"ESNext","moduleResolution":"Bundler"}}');
  save("a.ts", "export function value(){return 1}\n");
  save(
    "a.test.ts",
    "import {expect,test} from 'vitest';import {value} from './a';void globalThis;test('value',()=>expect(value()).toBe(1))",
  );
  // Verify the packaged CLI's module loading without a wall-clock threshold.
  const probe = path.join(tmp, "compiler.cjs");
  const trace = path.join(tmp, "compiler.txt");
  fs.writeFileSync(probe, `
    process.on("exit", () => {
      const loaded = Object.keys(require.cache).some(file => file.endsWith("typescript.js"));
      require("node:fs").writeFileSync(${JSON.stringify(trace)}, String(loaded));
    });
  `);
  function checkCompiler(ref, expected, tip = ref) {
    const report = JSON.parse(command([process.execPath, "--require", probe, bin, "supplement",
      "--auto-dirs", "--base", ref, "--head", tip, "--json"]));
    assert.equal(report.exit, 0);
    assert.equal(fs.readFileSync(trace, "utf8"), String(expected));
  }
  git("add", ".");
  // Keep compiler probes off the first-parent history exercised below.
  const probeTree = () => git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "commit-tree", git("write-tree"), "-m", "compiler probe");
  function checkDiscoveryCompiler(ref, expected) {
    command([process.execPath, "--require", probe, bin, "audit-selection", "--base", ref,
      "--discover", "--plan", "--json"]);
    assert.equal(fs.readFileSync(trace, "utf8"), String(expected));
  }
  checkCompiler(probeTree(), false);
  const mappedRules = path.join(tmp, "mapped.json");
  fs.writeFileSync(mappedRules, JSON.stringify([{ test: "mapped_test.ts", repoFiles: ["a.ts"] }]));
  for (const [code, loaded] of [
    ["import { helper } from './a'; import { test } from 'vitest';", false],
    ["/** license */\nimport helper from './a'\nimport { it } from 'vitest'\n", false],
    ["import { test as check } from 'vitest';", true],
  ]) {
    save("mapped_test.ts", code);
    git("add", "mapped_test.ts");
    const ref = probeTree();
    command([process.execPath, "--require", probe, bin, "supplement", repo,
      "--base", ref, "--head", ref, "--rules", mappedRules, "--json"]);
    assert.equal(fs.readFileSync(trace, "utf8"), String(loaded));
  }
  git("rm", "-f", "mapped_test.ts");
  save("b.test.ts", 'import "vitest"; expect(value).toMatchSnapshot()');
  git("add", ".");
  const snapshotOnly = probeTree();
  save("fixture.txt", "hello");
  git("add", ".");
  checkCompiler(snapshotOnly, false, probeTree());
  // Non-ASCII samples alone cannot spell an escaped directory method.
  save("b.test.ts", 'import { it } from "vitest"; it("\\u2028", () => {})');
  git("add", ".");
  checkDiscoveryCompiler(probeTree(), false);
  checkCompiler(snapshotOnly, false, probeTree());
  save("b.test.ts", 'import "vitest"; expect(value).toMatchFileSnapshot("./other.txt")');
  git("add", ".");
  checkCompiler(snapshotOnly, false, probeTree());
  save("b.test.ts", 'import "vitest"; expect(value).toMatchFileSnapshot("./fixture.txt")');
  git("add", ".");
  checkDiscoveryCompiler(probeTree(), true);
  checkCompiler(snapshotOnly, true, probeTree());
  save(
    "b.test.ts",
    "import {test,expect} from 'vitest';import {readFileSync} from 'node:fs';test('read',()=>expect(readFileSync('fixture.txt','utf8')).toBe('hello'))",
  );
  git("add", ".");
  const base = commit();
  checkCompiler(base, true);
  save("a.ts", "export function value(){return 2}\n");
  const head = commit();
  const plan = audit(0, repo, "--discover", "--plan");
  assert.equal(plan.executed, false);
  assert.deepEqual(
    plan.candidates.map((c) => c.file),
    ["fixture.txt"],
  );
  assert.equal(audit(2, repo, "--plan", "--base", base).exit, 2);
  fs.symlinkSync(path.join(pkg, "node_modules"), path.join(repo, "node_modules"), "junction");
  save("a.ts", "// local change must survive\n");
  const before = git("status", "--porcelain");
  const check = (from, to, code) =>
    JSON.parse(command([process.execPath, bin, "check-change", repo, from, to, "--json"], code));
  const guidance = check(base, head, 0);
  assert.deepEqual(guidance.affected_test_file_paths, ["a.test.ts"]);
  const file = path.join(tmp, "plan.json");
  fs.writeFileSync(file, JSON.stringify(guidance));
  const hit = audit(0, repo, "--base", base, "--head", head, "--selection", file);
  assert.equal(hit.summary.detected, 1);
  assert.deepEqual(hit.results[0].manifest_omitted, []);
  assert.equal(hit.test_scope, undefined);
  assert.equal(hit.results[0].timing_ms, undefined);
  for (const arg of ["-1", "0.5", "abc", "", "9007199254740992"])
    assert.equal(audit(2, repo, "--base", base, "--timing", "--overhead-ms=" + arg).exit, 2);
  assert.equal(audit(2, repo, "--base", base, "--overhead-ms=1").exit, 2);
  assert.equal(audit(2, repo, "--discover", "--plan", "--timing").exit, 2);
  const scoped = audit(0, repo, "--base", base, "--head", head, "--test", "a.test.ts", "--selection", file, "--timing");
  assert.equal(scoped.summary.detected, 1);
  assert.equal(scoped.results[0].timing_ms.headroom, undefined);
  assert.equal(scoped.results[0].timing_ms.comparison, undefined);
  assert.deepEqual(scoped.test_scope, ["a.test.ts"]);
  for (const run of Object.values(scoped.results[0].runs)) assert.deepEqual(run.files, scoped.test_scope);
  for (const invalid of ["missing.test.ts", "../a.test.ts", "a.test.ts:2", "--help"])
    assert.equal(audit(2, repo, "--base", base, "--test=" + invalid).exit, 2);
  assert.equal(audit(2, repo, "--demo", "--test", "a.test.ts").exit, 2);
  assert.equal(audit(2, repo, "--base", base, "--test", "b.test.ts", "--selection", file).exit, 2);
  fs.writeFileSync(file, JSON.stringify({ ...guidance, range: head + ".." + base }));
  assert.equal(audit(2, repo, "--base", base, "--head", head, "--selection", file).exit, 2);
  const discovery = audit(1, repo, "--discover", "--base", base);
  assert.equal(discovery.results[0].reference.file, "fixture.txt");
  assert.deepEqual(discovery.results[0].omitted, ["b.test.ts"]);
  const miss = audit(1, pkg, "--demo", "--case", "runtime-file");
  assert.equal(miss.summary.missed, 1);
  assert.deepEqual(miss.results[0].omitted, ["file.test.ts"]);
  assert.equal(audit(2, repo, "--probe", "../escape").exit, 2);
  assert.equal(git("status", "--porcelain"), before);
  assert.equal(fs.readFileSync(path.join(repo, "a.ts"), "utf8"), "// local change must survive\n");
  git("rm", "-f", "a.ts");
  const deletion = commit();
  assert.deepEqual(check(base, deletion, 1).affected_test_file_paths, ["a.test.ts"]);
  save("data.txt", "data");
  git("add", "data.txt");
  assert.deepEqual(check(deletion, commit(), 1).unindexed_paths, ["data.txt"]);
  git("checkout", "--detach", "-q", base);
  save("a.ts", "export function value(){ return 1 }\n");
  const timed = audit(0, repo, "--base", base, "--head", commit(), "--test", "a.test.ts", "--timing", "--overhead-ms=50");
  assert.equal(timed.summary["no-failure"], 1);
  const { runner, audit: elapsed, headroom, overhead } = timed.results[0].timing_ms;
  assert.equal(overhead, 50);
  assert.ok(elapsed >= runner.selected);
  assert.deepEqual(Object.keys(runner), ["baseline", "selected", "full", "repeat", "restored"]);
  assert.equal(headroom.min, Math.min(runner.full, runner.repeat) - runner.selected - 50);
  assert.equal(headroom.max, Math.max(runner.full, runner.repeat) - runner.selected - 50);
  assert.deepEqual(timed.results[0].timing_ms.comparison, {
    overhead_limit_exclusive: Math.min(runner.full, runner.repeat) - runner.selected,
    outcome: headroom.max < 0 ? "direct-faster" : headroom.min > 0 ? "selection-faster" : "mixed-or-tied",
  });
  git("checkout", "--detach", "-q", base);
  // The same selected file can silently skip a test while its peers pass.
  save("vitest.config.mjs", 'export default {define:{CHANGED:JSON.stringify(process.argv.includes("--changed"))}}');
  git("add", "vitest.config.mjs");
  const conditional = commit();
  fs.appendFileSync(path.join(repo, "a.test.ts"), '\ntest.skipIf(CHANGED)("extra", () => expect(value()).toBe(1))\n');
  const drift = audit(2, repo, "--base", conditional, "--head", commit(), "--test", "a.test.ts", "--timing").results[0];
  assert.equal(drift.verdict, "inconclusive");
  assert.match(drift.reason, /test names or statuses/);
  assert.equal(drift.runs.selected.skipped, 1);
  assert.equal(drift.runs.full.passed, 2);
  assert.equal(drift.timing_ms.headroom, undefined);
  // Both branches serialize as "api read record" in Vitest's fullName.
  save("a.test.ts", `import { describe, test, expect } from "vitest"
if (CHANGED) describe("api read", () => test("record", () => expect(1).toBe(1)))
else describe("api", () => describe("read", () => test("record", () => expect(2).toBe(2))))
`);
  const collision = audit(2, repo, "--base", conditional, "--head", commit(), "--test", "a.test.ts", "--timing").results[0];
  assert.equal(collision.verdict, "inconclusive");
  assert.match(collision.reason, /test names or statuses/);
  assert.equal(collision.runs.selected.passed, 1);
  assert.equal(collision.runs.full.passed, 1);
  assert.equal(collision.timing_ms.headroom, undefined);
  git("checkout", "--detach", "-q", base);
  const extra = (status, ...args) =>
    JSON.parse(command([process.execPath, bin, "supplement", repo, "--json", ...args], status));
  save("fixture.txt", "broken");
  const bad = commit();
  const scopedMiss = audit(1, repo, "--base", base, "--head", bad, "--test", "b.test.ts", "--test", "a.test.ts");
  assert.deepEqual(scopedMiss.test_scope, ["a.test.ts", "b.test.ts"]);
  assert.equal(scopedMiss.summary.missed, 1);
  assert.deepEqual(scopedMiss.results[0].omitted, ["b.test.ts"]);
  // A shallow CI checkout may have the requested object without a ref to it.
  const shallow = path.join(tmp, "shallow");
  git("branch", "shallow-base", base);
  git("clone", "-q", "--no-local", "--depth=1", "--branch", "shallow-base", "--", repo, shallow);
  fs.symlinkSync(path.join(pkg, "node_modules"), path.join(shallow, "node_modules"), "junction");
  const atShallow = (...args) => git("-C", shallow, ...args);
  fs.writeFileSync(path.join(shallow, "fixture.txt"), "broken");
  atShallow("add", "fixture.txt");
  const dangling = atShallow("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "commit-tree", atShallow("write-tree"), "-p", base, "-m", "detached");
  fs.writeFileSync(path.join(shallow, "fixture.txt"), "hello");
  const staged = atShallow("status", "--porcelain");
  const refs = atShallow("show-ref");
  const isolated = JSON.parse(command([process.execPath, bin, "supplement", shallow,
    "--json", "--base", base, "--head", dangling, "--run"], 1));
  assert.deepEqual(isolated.run.failed, ["b.test.ts"]);
  assert.deepEqual(isolated.run.failure_evidence, [
    { file: "b.test.ts", failed_tests: 1, digest: isolated.run.failures },
  ]);
  for (const args of [["--head", dangling], ["--probe", "fixture.txt", "--from", dangling]]) {
    const result = audit(1, shallow, "--base", base, ...args).results[0];
    assert.equal(result.verdict, "missed");
    assert.deepEqual(result.omitted, ["b.test.ts"]);
    assert.deepEqual(result.runs.baseline, result.runs.restored);
    assert.deepEqual(result.runs.full, result.runs.repeat);
  }
  assert.equal(atShallow("show-ref"), refs);
  assert.equal(atShallow("rev-parse", "HEAD"), base);
  assert.equal(atShallow("status", "--porcelain"), staged);
  assert.equal(fs.readFileSync(path.join(shallow, "fixture.txt"), "utf8"), "hello");
  const doctor = (status, ...args) =>
    JSON.parse(command([process.execPath, bin, "doctor", repo, "--json", "--limit", "1", ...args], status));
  const preview = doctor(0);
  assert.equal(preview.attempted, 0);
  assert.equal(preview.candidates[0].test, "b.test.ts");
  assert.equal(preview.candidates[0].direct[0].file, "fixture.txt");
  assert.equal(doctor(2, "--budget", "1").exit, 2);
  assert.equal(doctor(2, "--verify", "--budget", "0").exit, 2);
  const verified = doctor(1, "--verify", "--budget", "120");
  assert.equal(verified.budget_exhausted, false);
  assert.equal(verified.results[0].verdict, "missed");
  assert.deepEqual(verified.results[0].runs.selected.files, []);
  assert.deepEqual(verified.results[0].runs.baseline, verified.results[0].runs.restored);
  assert.deepEqual(verified.results[0].runs.direct, verified.results[0].runs.repeat);
  assert.equal(git("rev-parse", "HEAD"), bad);
  assert.equal(doctor(2, "--project", "../bad").exit, 2);
  assert.equal(doctor(2, "--timeout", "3").exit, 2);
  const flags = ["--base", base, "--with-changed", "--run"];
  const caught = extra(1, ...flags);
  assert.deepEqual(caught.selected.files, []);
  assert.deepEqual(caught.run.failed, ["b.test.ts"]);
  assert.deepEqual(check(base, bad, 1).affected_test_file_paths, ["b.test.ts"]);
  save("b.test.ts", fs.readFileSync(path.join(repo, "b.test.ts"), "utf8") + "\n// directly selected\n");
  commit();
  assert.deepEqual(doctor(0).candidates, []);
  assert.equal(doctor(2, "--verify").attempted, 0);
  const direct = extra(1, ...flags);
  assert.deepEqual(direct.selected.failed, ["b.test.ts"]);
  assert.deepEqual(direct.remaining, []);
  assert.equal(direct.run, undefined);
  assert.equal(extra(0, "--history", "2").matched, 1);
  assert.equal(extra(2, "--history", "3").compared, 2);
  assert.equal(extra(2, "--base", base, "--project", "../invalid").status, "error");
  save(
    "b.test.ts",
    "import {test} from 'vitest';import {readFileSync} from 'node:fs';test.skip('inactive',()=>readFileSync('fixture.txt'))",
  );
  commit();
  assert.equal(extra(2, "--base", base, "--run").status, "incomplete");
  // The changed job can run a file without executing its affected assertion.
  save("vitest.config.ts", "export default {test:{env:{IS_CHANGED:String(process.argv.includes('--changed'))}}}");
  git("add", "vitest.config.ts");
  save("b.test.ts", `import {test, expect} from 'vitest'
import {readFileSync} from 'node:fs'
test('active', () => expect(true).toBe(true))
test.skipIf(process.env.IS_CHANGED === 'true')('reader', () => expect(readFileSync('fixture.txt','utf8')).toBe('never'))`);
  commit();
  const mixedRun = extra(1, ...flags);
  assert.deepEqual(mixedRun.selected.active, ["a.test.ts", "b.test.ts"]);
  assert.deepEqual(mixedRun.selected.partial, ["b.test.ts"]);
  assert.equal(mixedRun.selected.skipped, 1);
  assert.deepEqual(mixedRun.overlap, []);
  assert.deepEqual(mixedRun.remaining, ["b.test.ts"]);
  assert.deepEqual(mixedRun.run.failed, ["b.test.ts"]);
  git("rm", "-q", "vitest.config.ts");
  git("restore", "--source=HEAD^", "b.test.ts");
  commit();
  save("options.json", JSON.stringify({ ui: { enabled: true }, other: 1 }));
  save(
    "options.test.ts",
    "import {test,expect} from 'vitest';import {readFileSync} from 'node:fs';test('option',()=>expect(JSON.parse(readFileSync('options.json','utf8')).ui.enabled).toBe(true))",
  );
  git("add", "options.json", "options.test.ts");
  const configBase = commit();
  save("options.json", JSON.stringify({ ui: { enabled: true }, other: 2 }));
  commit();
  const candidate = git("rev-parse", "HEAD");
  const reportArgs = ["--base", configBase, "--compare-report", file, "--report-head", candidate];
  command([process.execPath, path.join(pkg, "node_modules/vitest/vitest.mjs"),
    "run", "options.test.ts", "--reporter=json", "--outputFile=" + file]);
  const fromReport = extra(0, ...reportArgs);
  assert.equal(fromReport.comparison, "reported");
  assert.deepEqual(fromReport.overlap, ["options.test.ts"]);
  assert.deepEqual(fromReport.remaining, []);
  assert.equal(fromReport.executed, false);
  assert.equal(fromReport.report.head, candidate);
  assert.equal(fromReport.report.sha256.length, 64);
  const reuse = extra(0, ...reportArgs, "--run");
  assert.equal(reuse.status, "covered");
  assert.equal(reuse.executed, false);
  assert.equal(reuse.ci_verdict, "unknown");
  assert.deepEqual(reuse.report.artifacts, [fromReport.report.sha256]);
  for (const flag of [["--run", "--with-changed"], ["--compare-report", file],
    ["--report-head", candidate], ["--report-root", "."], ["--compare-list", file], ["--narrow"]])
    assert.equal(extra(2, ...reportArgs, ...flag).status, "error");
  assert.equal(extra(2, ...reportArgs.slice(0, -1), configBase).status, "error");
  assert.equal(extra(2, ...reportArgs.slice(0, -2)).status, "error");
  const scopeArgs = ["--base", configBase, "--narrow"];
  assert.deepEqual(extra(0, "--base", configBase).remaining, ["options.test.ts"]);
  const deferred = extra(0, ...scopeArgs, "--run");
  assert.equal(deferred.executed, false);
  assert.equal(deferred.status, "deferred");
  assert.deepEqual(deferred.deferred, ["options.test.ts"]);
  fs.writeFileSync(file, JSON.stringify([{ file: "options.test.ts" }]));
  assert.deepEqual(extra(0, ...scopeArgs, "--compare-list", file).overlap, ["options.test.ts"]);
  assert.equal(extra(2, ...scopeArgs, "--run", "--compare-list", file).status, "error");
  fs.writeFileSync(file, JSON.stringify([{ file: "../escape" }]));
  assert.equal(extra(2, ...scopeArgs, "--compare-list", file).status, "error");
  const rules = path.join(tmp, "rules.json");
  fs.writeFileSync(rules, JSON.stringify([{test:"options.test.ts",roots:["content"]}]));
  fs.mkdirSync(path.join(repo,"content"));
  save("content/info.txt", "change");
  git("add","content/info.txt");
  commit();
  const forced = extra(0, ...scopeArgs, "--rules", rules, "--run");
  assert.deepEqual(forced.remaining, ["options.test.ts"]);
  assert.deepEqual(forced.run.active, ["options.test.ts"]);
  fs.writeFileSync(file, JSON.stringify([{ file: "options.test.ts" }]));
  assert.deepEqual(extra(0,...scopeArgs,"--rules",rules,"--compare-list",file).remaining, []);
  fs.writeFileSync(rules, JSON.stringify([{ test: "options.test.ts", repoFiles: ["content/info.txt"] }]));
  const exactRule = extra(0, ...scopeArgs, "--rules", rules);
  assert.deepEqual(exactRule.directory.matches, [{ rule: 1, test: "options.test.ts", files: ["content/info.txt"] }]);
  assert.deepEqual(exactRule.remaining, ["options.test.ts"]);
  assert.deepEqual(extra(0, ...scopeArgs, "--rules", rules, "--compare-list", file).remaining, []);
  save("options.json", JSON.stringify({ ui: { enabled: false }, other: 2 }));
  commit();
  const broken = extra(1, ...scopeArgs, "--run");
  assert.deepEqual(broken.run.failed, ["options.test.ts"]);
  assert.ok(broken.timing_ms.supplement > 0);
  save("options.json", JSON.stringify({ ui: { enabled: true }, other: 2 }));
  save("options.test.ts", fs.readFileSync(path.join(repo, "options.test.ts"), "utf8") + "\n// changed");
  commit();
  assert.deepEqual(extra(0, ...scopeArgs).deferred, []);
  save("catalog.test.ts", 'import {test} from "vitest"; const catalog=import.meta.glob("./content/**/*.txt")');
  git("add", "catalog.test.ts");
  const globBase = commit();
  git("mv","content/info.txt","content/info.md");
  commit();
  assert.deepEqual(doctor(0).candidates[0].directories[0].files, ["content/info.txt"]);
  const moved=extra(0, "--base", globBase, "--auto-dirs");
  assert.deepEqual(moved.remaining, ["catalog.test.ts"]);
  assert.deepEqual(moved.inferred.only_remaining, moved.remaining);
  assert.deepEqual(moved.inferred.by_file, [{file:"content/info.txt", tests:1, exclusive:1}]);
  fs.writeFileSync(rules, JSON.stringify([{test:"catalog.test.ts",roots:["content"]}]));
  const shared = extra(0,"--base",globBase,"--auto-dirs","--rules",rules);
  assert.deepEqual(shared.remaining, moved.remaining);
  assert.deepEqual(shared.inferred.only_remaining, []);
  const catalogReads = path.join(tmp, "catalog-reads.json");
  fs.writeFileSync(catalogReads, JSON.stringify({
    format: "codeblast-reads-v1", base: globBase, project: ".", vitest: "fixture",
    tests: ["catalog.test.ts"],
    edges: [{test:"catalog.test.ts", file:"content/info.txt", method:"sync", line:1}],
  }));
  const corroborated = extra(0,"--base",globBase,"--auto-dirs","--reads",catalogReads);
  assert.deepEqual(corroborated.observed.matched, moved.remaining);
  assert.deepEqual(corroborated.observed.added, []);
  assert.deepEqual(corroborated.inferred.only_remaining, []);
  assert.deepEqual(moved.inferred.evidence.find(m=>m.patterns).files, ["content/info.txt"]);
  fs.writeFileSync(file, JSON.stringify([{file:"catalog.test.ts"}]));
  const coveredGlob = extra(0,"--base",globBase,"--auto-dirs","--compare-list",file);
  assert.deepEqual(coveredGlob.remaining,[]);
  assert.deepEqual(coveredGlob.inferred.only_remaining,[]);
  assert.deepEqual(coveredGlob.inferred.by_file,[]);
  fs.writeFileSync(file,JSON.stringify([{file:"../a.test.ts"},{file:"../a.test.ts"}]));
  const sibling = extra(0,"--base",globBase,"--project","content","--compare-list",file);
  assert.deepEqual(sibling.listed_outside_project,["a.test.ts"]);
  assert.equal(sibling.compared_files,0);
  for (const name of ["../not-tracked.test.ts","../../escape.test.ts"]) {
    fs.writeFileSync(file,JSON.stringify([{file:name}]));
    assert.equal(extra(2,"--base",globBase,"--project","content","--compare-list",file).status,"error");
  }
  const reads = path.join(tmp, "reads.json");
  save("de.json", "original-value");
  save("dynamic.test.ts", `
    import { test, expect } from "vitest";
    import { readFile, readFileSync } from "node:fs";
    import { readFile as read } from "node:fs/promises";
    import { promisify } from "node:util";
    test("dynamic reads", async () => {
      const file = ["de", "json"].join(".");
      const expected = "original-value";
      readFileSync("package.json","utf8");
      try { readFileSync("absent.txt") } catch {}
      expect(readFileSync(file,"utf8")).toBe(expected);
      expect(await read(file,"utf8")).toBe(expected);
      expect(await promisify(readFile)(file,"utf8")).toBe(expected);
    });
  `);
  git("add", "dynamic.test.ts", "de.json");
  const readBase = commit();
  const capture = ["--base",readBase,"--record-reads",reads,"--test","dynamic.test.ts"];
  const reject = (...args) => command([process.execPath, bin, "supplement", repo, "--json", ...args],2);
  reject(...capture);
  assert.equal(fs.existsSync(reads),false);
  const recorded=extra(0,...capture,"--run");
  assert.equal(recorded.status,"recorded");
  reject(...capture,"--run");
  const text=fs.readFileSync(reads,"utf8");
  assert.ok(!text.includes("original-value")&&!text.includes(tmp)&&!text.includes("absent.txt"));
  assert.deepEqual(JSON.parse(text).edges.filter(x=>x.file==="de.json").map(x=>x.method).sort(),["callback","promise","sync"]);
  save("de.json","changed");
  save("new.json","added");
  git("add","new.json");
  const next=commit();
  reject("--base",next,"--reads",reads);
  const badReads=path.join(tmp,"bad.json");
  reject("--base",next,"--test","dynamic.test.ts","--record-reads",badReads,"--run");
  assert.equal(fs.existsSync(badReads),false);
  assert.deepEqual(extra(0,"--base",readBase,"--auto-dirs").remaining,[]);
  assert.equal(doctor(0, "--reads", reads).candidates[0].test, "dynamic.test.ts");
  assert.equal(doctor(2, "--head", readBase, "--reads", reads).exit, 2);
  const use = ["--base",readBase,"--reads",reads,"--narrow"];
  const runtimeHit = extra(1,...use,"--run");
  assert.deepEqual(runtimeHit.observed.added,["dynamic.test.ts"]);
  assert.deepEqual(runtimeHit.observed.new_files,["new.json"]);
  assert.deepEqual(runtimeHit.run.failed,["dynamic.test.ts"]);
  fs.writeFileSync(file,JSON.stringify([{file:"dynamic.test.ts"}]));
  assert.deepEqual(extra(0,...use,"--compare-list",file).remaining,[]);
  save("dynamic.test.ts","// changed");
  commit();
  assert.deepEqual(extra(0,...use).manual,["dynamic.test.ts"]);
  git("rm","dynamic.test.ts");
  commit();
  assert.deepEqual(extra(0,...use).observed.retired,["dynamic.test.ts"]);
  // Workflow routing belongs to the candidate commit, not today's checkout.
  const wf = ".github/workflows/check.yml";
  fs.mkdirSync(path.join(repo, ".github/workflows"), { recursive: true });
  const yaml = event => "on: " + event + "\njobs:\n  unit:\n    steps:\n      - run: vitest run --changed main\n";
  save(wf, yaml("push"));
  git("add", wf);
  save("options.json", "{}");
  const pushHead = commit();
  save(wf, yaml("pull_request"));
  save("options.json", '{"changed":true}');
  const prHead = commit();
  const ci = JSON.parse(command([process.execPath, bin, "doctor", repo, "--ci", "--limit", "2", "--json"]));
  assert.equal(ci.ci[pushHead].scope, "push-only");
  assert.equal(ci.ci[prHead].scope, "pr-trigger");
  assert.equal(ci.ci[prHead].entries[0].line, 5);
  assert.equal(ci.attempted, 0);
  // Two real Vitest outputs from one commit. One shard leaves a reader to run.
  save("sharded.txt", "before");
  for (const name of ["left", "right"]) {
    save(name + ".test.ts",
      "import {test,expect} from 'vitest';import {readFileSync} from 'node:fs';test('read',()=>expect(readFileSync('sharded.txt','utf8')).toBe('after'))");
  }
  git("add", "left.test.ts", "right.test.ts", "sharded.txt");
  const shardBase = commit();
  save("sharded.txt", "after");
  const shardHead = commit();
  const [left, right] = ["left", "right"].map(name => {
    const output = path.join(tmp, name + ".json");
    command([process.execPath, path.join(pkg, "node_modules/vitest/vitest.mjs"),
      "run", name + ".test.ts", "--reporter=json", "--outputFile=" + output]);
    return output;
  });
  const one = ["--base", shardBase, "--report-head", shardHead, "--compare-report", left, "--run"];
  const partial = extra(0, ...one);
  assert.deepEqual(partial.overlap, ["left.test.ts"]);
  assert.deepEqual(partial.run.files, ["right.test.ts"]);
  assert.equal(partial.selected, undefined);
  const current = [...one, "--reuse-checkout"];
  assert.equal(extra(2, "--base", shardBase, "--reuse-checkout", "--run").status, "error");
  assert.equal(extra(2, ...one.slice(0, -1), "--reuse-checkout").status, "error");
  const local = extra(0, ...current);
  assert.equal(local.checkout, "current");
  assert.deepEqual(local.overlap, partial.overlap);
  assert.deepEqual(local.run.files, partial.run.files);
  // Git status alone cannot see ignored settings that filter out failed assertions.
  fs.appendFileSync(path.join(repo, ".git/info/exclude"), "\n/vitest.config.mjs\n/vite.config.cts\n");
  for (const config of ["vitest.config.mjs", "vite.config.cts"]) {
    save(config, 'export default { test: { testNamePattern: /smoke/ } }');
    assert.equal(git("status", "--porcelain"), "");
    const rejected = extra(2, ...current);
    assert.match(rejected.error, /tracked regular runner config/);
    assert.ok(rejected.error.includes(config));
    fs.unlinkSync(path.join(repo, config));
  }
  save("sharded.txt", "dirty");
  assert.match(extra(2, ...current).error, /clean/);
  save("sharded.txt", "after");
  save("untracked.txt", "untracked");
  assert.match(extra(2, ...current).error, /clean/);
  fs.unlinkSync(path.join(repo, "untracked.txt"));
  git("update-index", "--skip-worktree", "sharded.txt");
  assert.match(extra(2, ...current).error, /clean/);
  git("update-index", "--no-skip-worktree", "sharded.txt");
  const both = [...one, "--compare-report", right];
  const all = extra(0, ...both);
  assert.equal(all.report.producer_exits, undefined);
  const withExits = extra(0, ...both, "--report-exit", "0", "--report-exit", "0");
  assert.deepEqual(withExits.report.producer_exits, [0, 0]);
  assert.deepEqual(withExits.report.artifacts, all.report.artifacts);
  assert.equal(withExits.status, "covered");
  assert.match(extra(2, ...both, "--report-exit", "0").error, /one --report-exit/);
  assert.match(extra(2, ...both, "--report-exit", "0", "--report-exit", "1").error, /report 2/);
  assert.match(extra(2, ...one, "--report-exit", "1").error, /report 1/);
  assert.match(extra(2, "--base", shardBase, "--report-exit", "0").error, /one --report-exit/);
  assert.equal(all.status, "covered");
  assert.equal(all.executed, false);
  assert.equal(all.report.passed, 2);
  assert.equal(all.report.artifacts.length, 2);
  assert.deepEqual(all.overlap, ["left.test.ts", "right.test.ts"]);
  assert.equal(extra(0, ...both, "--reuse-checkout").status, "covered");
  save("untracked.txt", "does not affect a covered result");
  const dirtyCovered = extra(0, ...both, "--reuse-checkout");
  assert.equal(dirtyCovered.status, "covered");
  assert.equal(dirtyCovered.executed, false);
  assert.equal(dirtyCovered.checkout, "current");
  assert.match(extra(2, ...current).error, /clean/);
  fs.unlinkSync(path.join(repo, "untracked.txt"));
  const conflicting = JSON.parse(fs.readFileSync(right, "utf8"));
  conflicting.testResults[0].name = "./left.test.ts";
  fs.writeFileSync(right, JSON.stringify(conflicting));
  assert.match(extra(2, ...both).error, /Overlapping/);
  fs.writeFileSync(right, "{}");
  assert.equal(extra(2, ...both).status, "error");
  const relocatedReport = JSON.parse(fs.readFileSync(left, "utf8"));
  const oldRoot = path.join(tmp, "other-runner");
  relocatedReport.testResults[0].name = path.join(oldRoot, "left.test.ts");
  fs.writeFileSync(left, JSON.stringify(relocatedReport));
  assert.equal(extra(2, ...one).status, "error");
  assert.deepEqual(extra(0, ...one.slice(0, -1), "--report-root", oldRoot).remaining, ["right.test.ts"]);
  // A changed golden file has no Vite import edge back to its input.
  fs.mkdirSync(path.join(repo, "input"));
  fs.mkdirSync(path.join(repo, "output"));
  save("input/a.md", "expected");
  save("output/a.html", "expected");
  save("golden.test.ts", `
    import { it, expect } from 'vitest'
    const files = import.meta.glob('./input/*.md', { query: '?raw', eager: true, import: 'default' })
    Object.entries(files).forEach(([key, content]) => {
      it(key, async () => {
        await expect(content).toMatchFileSnapshot(key.replace('input', 'output').replace('.md', '.html'))
      })
    })`);
  git("add", "input", "output", "golden.test.ts");
  const goldBase = commit();
  save("output/a.html", "stale");
  commit();
  assert.deepEqual(extra(0, "--base", goldBase).remaining, []);
  const gold = extra(1, "--base", goldBase, "--auto-dirs", "--run");
  assert.deepEqual(gold.run.failed, ["golden.test.ts"]);
  assert.deepEqual(gold.inferred.evidence.find(e => e.snapshot).pairs,
    [{ input: "input/a.md", file: "output/a.html" }]);
  git("rm", "input/a.md");
  commit();
  assert.deepEqual(extra(0, "--base", goldBase, "--auto-dirs").inferred.evidence.find(e => e.snapshot).pairs,
    [{ input: "input/a.md", file: "output/a.html" }]);
  // A snapshot can use the input basename in a parser-specific directory.
  fs.mkdirSync(path.join(repo, "samples/in"), { recursive: true });
  fs.mkdirSync(path.join(repo, "samples/out/strict"), { recursive: true });
  save("samples/in/a.txt", "expected");
  save("samples/out/strict/a.txt", "expected");
  save("variants.test.ts", `
    import { expect, it } from 'vitest'
    import { resolve, basename } from 'node:path'
    import { fileURLToPath } from 'node:url'
    const dir = fileURLToPath(new URL('.', import.meta.url))
    const modes = { strict: {} }
    Object.entries(modes).forEach(([mode]) => {
      const files = import.meta.glob('./samples/in/*', { query: '?raw', import: 'default' })
      for (const [key, read] of Object.entries(files)) {
        it(key, async () => {
          await expect(await read()).toMatchFileSnapshot(
            resolve(dir, key, '../..', 'out', mode, basename(key)))
        })
      }
    })`);
  git("add", "samples", "variants.test.ts");
  const variantBase = commit();
  git("rm", "samples/out/strict/a.txt");
  commit();
  const variantRun = extra(1, "--base", variantBase, "--auto-dirs", "--narrow", "--run");
  assert.deepEqual(variantRun.run.failed, ["variants.test.ts"]);
  const variantHit = variantRun.inferred.evidence.find(e => e.test === "variants.test.ts" && e.snapshot);
  assert.deepEqual(variantHit.snapshot.basename_dirs, ["samples/out/strict"]);
  assert.deepEqual(variantHit.pairs, [{ input: "samples/in/a.txt", file: "samples/out/strict/a.txt" }]);
  // A new file has no base read edge. Match the parent walker and reproduce its failure.
  fs.mkdirSync(path.join(repo, "routes"));
  save("routes/home.txt", "home");
  save("vitest.config.ts", "export default { test: { bail: 1 } };");
  save("routes.test.ts", `
    import { it, expect } from "vitest";
    import { readdirSync } from "node:fs";
    const dirs = ["routes"] as const;
    const list = (dir: string) => readdirSync(dir);
    it("checks all routes", () => expect(dirs.flatMap(d => list(d))).toEqual(["home.txt"]));
    it("still runs after a failure", () => expect(list("routes")).toContain("home.txt"));
  `);
  git("add", "routes", "routes.test.ts", "vitest.config.ts");
  const routesBase = commit();
  save("routes/new.txt", "new");
  git("add", "routes/new.txt");
  commit();
  assert.deepEqual(extra(0, "--base", routesBase).remaining, []);
  const routes = extra(1, "--base", routesBase, "--auto-dirs", "--run");
  assert.deepEqual(routes.remaining, ["routes.test.ts"]);
  assert.deepEqual(routes.run.failed, routes.remaining);
  assert.equal(routes.run.passed, 1);
  assert.equal(routes.run.skipped, 0);
  assert.deepEqual(routes.inferred.evidence.find(e => e.test === "routes.test.ts").files, ["routes/new.txt"]);
  // The native test records actual launches outside the disposable checkout.
  const launches = path.join(tmp, "native-launches");
  save("shared.data", "old");
  for (const name of ["alpha", "beta"]) {
    save(name + ".test.ts", `
      import { test, expect } from "vitest";
      import { readFileSync } from "node:fs";
      test("reader", () => expect(readFileSync("shared.data", "utf8")).toBe("old"));`);
  }
  git("add", "shared.data", "alpha.test.ts", "beta.test.ts");
  commit();
  save("shared.data", "new");
  save("native.test.ts", `
    import { test } from "vitest";
    import { appendFileSync } from "node:fs";
    test("native", () => appendFileSync(${JSON.stringify(launches)}, "x"));`);
  git("add", "native.test.ts");
  commit();
  assert.equal(doctor(2, "--reuse-changed").exit, 2);
  const options = ["--verify", "--max-replays", "2"];
  const plain = doctor(1, ...options);
  assert.equal(fs.readFileSync(launches, "utf8"), "xx");
  const sharedRun = doctor(1, ...options, "--reuse-changed");
  assert.equal(fs.readFileSync(launches, "utf8"), "xxx");
  assert.equal(sharedRun.attempted, 2);
  for (const [i, result] of sharedRun.results.entries()) {
    assert.equal(result.verdict, "missed");
    const { reused_from, ...selection } = result.runs.selected;
    assert.equal(reused_from, i ? sharedRun.results[0].test : undefined);
    assert.deepEqual({ ...result.runs, selected: selection }, plain.results[i].runs);
    assert.deepEqual(result.runs.direct, result.runs.repeat);
    assert.deepEqual(result.runs.baseline, result.runs.restored);
  }
  // Separate helper module with a deeper stack than Error.stackTraceLimit.
  fs.mkdirSync(path.join(repo, "catalog"));
  save("catalog/initial.txt", "never serialize this value");
  save("listing.ts", `
    import { readdirSync, readdir } from "node:fs";
    import { readdir as list } from "node:fs/promises";
    import { promisify } from "node:util";
    export function inspect(dir, depth) {
      if (depth) return inspect(dir, depth - 1);
      return [readdirSync(dir), promisify(readdir)(dir), list(dir)];
    }
  `);
  save("catalog.test.ts", `
    import { test, expect } from "vitest";
    import { inspect } from "./listing";
    import { readdirSync } from "node:fs";
    test("only the original entry", async () => {
      readdirSync(".");
      try { readdirSync("missing") } catch {}
      const dir = new URL("./catalog", import.meta.url);
      for (const names of await Promise.all(inspect(dir, 15)))
        expect(names).toEqual(["initial.txt"]);
    });
  `);
  git("add", "catalog", "catalog.test.ts", "listing.ts");
  const catalogBase = commit();
  const listings = path.join(tmp, "directories.json");
  const record = ["--base", catalogBase, "--record-reads", listings, "--test", "catalog.test.ts", "--run"];
  reject("--base", catalogBase, "--record-dirs");
  reject(...record);
  assert.equal(fs.existsSync(listings), false);
  extra(0, ...record, "--record-dirs");
  const rawListings = fs.readFileSync(listings, "utf8");
  const captured = JSON.parse(rawListings);
  assert.equal(captured.format, "codeblast-reads-v2");
  assert.ok(!rawListings.includes("initial.txt") && !rawListings.includes(tmp));
  assert.deepEqual(captured.edges.map(e => e.method).sort(), ["promises.readdir", "readdir", "readdirSync"]);
  assert.ok(captured.edges.every(e => e.file === "catalog" && e.test === "catalog.test.ts" && e.line > 0));
  save("catalog/extra.txt", "extra");
  git("add", "catalog");
  commit();
  const replay = extra(1, "--base", catalogBase, "--reads", listings, "--run", "--narrow");
  assert.deepEqual(replay.run.failed, ["catalog.test.ts"]);
  assert.ok(replay.observed.evidence.every(e => e.file === "catalog/extra.txt" && e.directory === "catalog"));
  // A test writing into the source tree cannot produce a clean reuse receipt.
  const writeBase = git("rev-parse", "HEAD");
  save("write-source.txt", "dirty after test");
  git("add", "write-source.txt");
  save("right.test.ts", `
    import { it } from "vitest";
    import { readFileSync, writeFileSync } from "node:fs";
    it("writes a file", () => writeFileSync("unexpected.txt", readFileSync("write-source.txt")));
  `);
  const writeHead = commit();
  assert.match(extra(2, ...current, "--head", shardHead, "--report-root", oldRoot).error, /clean/);
  command([process.execPath, path.join(pkg, "node_modules/vitest/vitest.mjs"),
    "run", "left.test.ts", "--reporter=json", "--outputFile=" + file]);
  const dirtyRun = extra(2, "--base", writeBase, "--report-head", writeHead,
    "--compare-report", file, "--run", "--reuse-checkout");
  assert.match(dirtyRun.error, /clean/);
  assert.equal(fs.readFileSync(path.join(repo, "unexpected.txt"), "utf8"), "dirty after test");
  // A second project runs the same files. Both native and extra runs
  // must forward the name or Vitest returns duplicate file identities.
  git("checkout", "--detach", "-q", shardHead);
  save("vitest.config.ts", `export default { test: { projects: ["runtime", "other"].map(name => ({
    test: { name, include: ["left.test.ts", "right.test.ts"] }
  })) } };`);
  git("add", "vitest.config.ts");
  save("sharded.txt", "before");
  const namedBase = commit();
  save("sharded.txt", "after");
  fs.appendFileSync(path.join(repo, "left.test.ts"), "\n// selected\n");
  const namedHead = commit();
  // Both projects own the same test files. A changed test passes but the
  // unselected reader of the changed fixture fails in the requested project.
  save("sharded.txt", "broken");
  save("left.test.ts", "import {test} from 'vitest';test('selected',()=>{})");
  const auditHead = commit();
  const range = ["--base", namedHead, "--head", auditHead, "--vitest-project", "runtime"];
  const scopedAudit = audit(1, repo, ...range, "--test", "left.test.ts", "--test", "right.test.ts", "--timing");
  assert.equal(scopedAudit.vitest_project, "runtime");
  assert.equal(scopedAudit.results[0].verdict, "missed");
  assert.deepEqual(scopedAudit.results[0].omitted, ["right.test.ts"]);
  assert.deepEqual(scopedAudit.results[0].runs.selected.files, ["left.test.ts"]);
  assert.equal(scopedAudit.results[0].timing_ms.comparison, undefined);
  const projectAudit = audit(1, repo, ...range);
  assert.equal(projectAudit.test_scope, undefined);
  assert.deepEqual(projectAudit.results[0].runs, scopedAudit.results[0].runs);
  const unknown = audit(2, repo, "--base", namedHead, "--head", auditHead, "--vitest-project", "missing");
  assert.equal(unknown.summary.inconclusive, 1);
  for (const bad of [["--demo"], ["--discover"], ["--probe", "sharded.txt"], ["--vitest-project", "runtime"]])
    assert.equal(audit(2, repo, ...range, ...bad).exit, 2);
  git("checkout", "--detach", "-q", namedHead);
  const named = ["--base", namedBase, "--run", "--vitest-project", "runtime"];
  const native = extra(0, ...named, "--with-changed");
  assert.equal(native.vitest_project, "runtime");
  assert.deepEqual(native.selected.files, ["left.test.ts"]);
  assert.deepEqual(native.run.files, ["right.test.ts"]);
  command([process.execPath, path.join(pkg, "node_modules/vitest/vitest.mjs"),
    "run", "--project", "runtime", "left.test.ts", "--reporter=json", "--outputFile=" + file]);
  const input = ["--compare-report", file, "--report-head", namedHead];
  const scopedReuse = extra(0, ...named, ...input, "--report-project", "runtime");
  assert.deepEqual(scopedReuse.overlap, ["left.test.ts"]);
  assert.deepEqual(scopedReuse.run.files, ["right.test.ts"]);
  assert.equal(scopedReuse.vitest_project, "runtime");
  assert.equal(partial.vitest_project, undefined);
  for (const args of [input, [...input, "--report-project", "other"], ["--report-project", "runtime"],
    ["--vitest-project", "other"], [...input, "--report-project", "runtime", "--report-project", "runtime"]])
    assert.equal(extra(2, ...named, ...args).status, "error");
  for (const name of ["", "!other", "*", "run?", "-h", "a,b"])
    assert.equal(extra(2, "--base", namedBase, "--run", "--vitest-project=" + name).status, "error");
  // Only an explicit rule requests this custom Vitest filename.
  save("vitest.config.ts", "export default { test: { include: ['**/*_test.ts'] } };");
  save("stream_test.ts", `
    import { test, expect } from 'vitest';
    import { readFileSync } from 'node:fs';
    test('reads data', () => expect(readFileSync('data.txt', 'utf8')).toBe('good'));
  `);
  save("data.txt", "good");
  git("add", "vitest.config.ts", "stream_test.ts", "data.txt");
  const customBase = commit();
  save("data.txt", "broken");
  commit();
  fs.writeFileSync(rules, JSON.stringify([{ test: "stream_test.ts", repoFiles: ["data.txt"] }]));
  const custom = extra(1, "--base", customBase, "--rules", rules, "--run");
  assert.deepEqual(custom.remaining, ["stream_test.ts"]);
  assert.deepEqual(custom.run.failed, ["stream_test.ts"]);
  assert.equal(custom.status, "failed");

  // A missing import fails collection even though there are no failed assertions.
  save("vitest.config.ts", "export default { test: { include: ['collection.test.ts'] } };");
  save("collection.test.ts", "import './private-missing-build.js';");
  git("add", "vitest.config.ts", "collection.test.ts");
  const brokenBase = commit();
  fs.appendFileSync(path.join(repo, "collection.test.ts"), "\n// selected\n");
  commit();
  for (const scope of [[], ["--test", "collection.test.ts"]]) {
    const failure = audit(2, repo, "--base", brokenBase, "--timing", ...scope).results[0];
    assert.equal(failure.verdict, "inconclusive");
    assert.match(failure.reason, /^baseline: .*collection[.]test[.]ts.*build outputs/);
    assert.doesNotMatch(JSON.stringify(failure), /private-missing-build/);
    assert.equal(failure.timing_ms, undefined);
    assert.deepEqual(failure.omitted, []);
  }
  // Custom include patterns can use globals. Validate the committed suite and
  // config, even when the caller has different worktree contents.
  {
    const folder = "__tests__/records.js";
    fs.mkdirSync(path.join(repo, "__tests__"), { recursive: true });
    save(folder, 'import { readFileSync } from "node:fs"; const key = "records.txt"; test.each([1])("data", () => expect(readFileSync(key,"utf8")).toBe("ok"))');
    save("vitest.config.ts", 'export default {test:{globals:true,include:["__tests__/*.js"]}}');
    save("records.txt", "ok");
    git("add", folder, "records.txt", "vitest.config.ts");
    const start = commit();
    save("records.txt", "broken");
    const end = commit();
    const args = ["--base", start, "--head", end];
    fs.writeFileSync(rules, JSON.stringify([{ test: folder, repoFiles: ["records.txt"] }]));
    save(folder, "export const helper = true");
    save("vitest.config.ts", "export default {}");
    assert.deepEqual(extra(0, ...args).eligible, []);
    const result = extra(1, ...args, "--rules", rules, "--run");
    assert.deepEqual(result.run.failed, [folder]);
    assert.deepEqual(result.directory.matches, [{rule:1, test:folder, files:["records.txt"]}]);
    const helper = commit();
    save(folder, 'import {test} from "vitest"; test("a", () => {})');
    assert.match(extra(2, "--base", start, "--head", helper, "--rules", rules).error, /Vitest test or it/);
  }
  console.log("selection smoke passed");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
