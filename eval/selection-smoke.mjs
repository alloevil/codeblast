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
    "import {expect,test} from 'vitest';import {value} from './a';test('value',()=>expect(value()).toBe(1))",
  );
  save("fixture.txt", "hello");
  save(
    "b.test.ts",
    "import {test,expect} from 'vitest';import {readFileSync} from 'node:fs';test('read',()=>expect(readFileSync('fixture.txt','utf8')).toBe('hello'))",
  );
  git("add", ".");
  const base = commit();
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
  const extra = (status, ...args) =>
    JSON.parse(command([process.execPath, bin, "supplement", repo, "--json", ...args], status));
  save("fixture.txt", "broken");
  const bad = commit();
  const flags = ["--base", base, "--with-changed", "--run"];
  const caught = extra(1, ...flags);
  assert.deepEqual(caught.selected.files, []);
  assert.deepEqual(caught.run.failed, ["b.test.ts"]);
  assert.deepEqual(check(base, bad, 1).affected_test_file_paths, ["b.test.ts"]);
  save("b.test.ts", fs.readFileSync(path.join(repo, "b.test.ts"), "utf8") + "\n// directly selected\n");
  commit();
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
  save("options.json", JSON.stringify({ ui: { enabled: true }, other: 1 }));
  save(
    "options.test.ts",
    "import {test,expect} from 'vitest';import {readFileSync} from 'node:fs';test('option',()=>expect(JSON.parse(readFileSync('options.json','utf8')).ui.enabled).toBe(true))",
  );
  git("add", "options.json", "options.test.ts");
  const configBase = commit();
  save("options.json", JSON.stringify({ ui: { enabled: true }, other: 2 }));
  commit();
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
  const moved=extra(0, "--base", globBase, "--auto-dirs");
  assert.deepEqual(moved.remaining, ["catalog.test.ts"]);
  assert.deepEqual(moved.inferred.evidence.find(m=>m.patterns).files, ["content/info.txt"]);
  fs.writeFileSync(file, JSON.stringify([{file:"catalog.test.ts"}]));
  assert.deepEqual(extra(0,"--base",globBase,"--auto-dirs","--compare-list",file).remaining,[]);
  console.log("selection smoke passed");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
