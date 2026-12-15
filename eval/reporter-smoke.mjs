// Real Vitest workers, including filters, skipped modules and late failures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast reporter "));
const repo = path.join(tmp, "repo"),
  project = path.join(repo, "ui");
fs.mkdirSync(project, { recursive: true });
const pkg = path.resolve(process.env.CB_PACKAGE ?? ".");
const deps = path.resolve(process.env.CB_DEPS ?? "eval/selection/node_modules");
const modules = path.join(repo, "node_modules");
fs.mkdirSync(modules);
for (const [key, value] of Object.entries({ codeblast: pkg, vitest: path.join(deps, "vitest") }))
  fs.symlinkSync(value, path.join(modules, key), "junction");
function cmd(bin, args, exit = 0, env = {}) {
  const p = spawnSync(bin, args, {
    cwd: project,
    env: { ...process.env, CI: "true", ...env },
    encoding: "utf8",
    timeout: 60000,
  });
  assert.equal(p.status, exit, p.stderr + p.stdout);
  return p.stdout.trim();
}
const git = (...args) =>
  cmd("git", [
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    ...args,
  ]);
const save = (name, v) => fs.writeFileSync(path.join(project, name), v);
const run = (file, exit, ...args) =>
  cmd(
    process.execPath,
    [
      path.join(modules, "vitest/vitest.mjs"),
      "run",
      "--reporter=default",
      "--reporter=codeblast/dist/vitest.js",
      ...args,
    ],
    exit,
    { CODEBLAST_READS: file },
  );
try {
  git("init", "-q", "..");
  save("../.gitignore", "node_modules\n");
  save("data.txt", "data");
  save(
    "helper.ts",
    "import {readFileSync} from 'node:fs';export const read=()=>readFileSync(['data','txt'].join('.'),'utf8')",
  );
  save(
    "good.test.ts",
    "import {it,expect} from 'vitest';import {read} from './helper';it('reads',()=>expect(read()).toBe('data'))",
  );
  save(
    "skip.test.ts",
    "import {it} from 'vitest';import {read} from './helper';it('reads',()=>read());it.skip('skip',()=>{})",
  );
  save(
    "bad.test.ts",
    "import {it,expect} from 'vitest';import {read} from './helper';it('fails',()=>expect(read()).toBe('incorrect'))",
  );
  save("late.mjs", "export default class Late{onTestRunEnd(){process.exitCode=1}}");
  git("add", "..");
  git("commit", "-qm", "base");
  const a = path.join(tmp, "a.json"),
    b = path.join(tmp, "b.json"),
    c = path.join(tmp, "c.json");
  for (const [pool, file] of [
    ["forks", a],
    ["threads", b],
  ]) {
    run(file, 0, "--pool=" + pool, "good.test.ts", "skip.test.ts");
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(data.project, "ui");
    assert.equal(data.base, git("rev-parse", "HEAD"));
    assert.deepEqual(data.tests, ["ui/good.test.ts"]);
    assert.equal(data.edges[0].file, "ui/data.txt");
  }
  assert.deepEqual(fs.readFileSync(a), fs.readFileSync(b));
  run(c, 1);
  assert.ok(!fs.existsSync(c));
  run(c, 1, "good.test.ts", "--reporter=./late.mjs");
  assert.ok(!fs.existsSync(c));
  save("extra.txt", "dirty");
  run(c, 0, "good.test.ts");
  assert.ok(!fs.existsSync(c));
  fs.unlinkSync(path.join(project, "extra.txt"));
  fs.writeFileSync(c, "existing");
  run(c, 0, "good.test.ts");
  assert.equal(fs.readFileSync(c, "utf8"), "existing");
  // A helper computes its input path. No import connects the suite to the changed text.
  const base = git("rev-parse", "HEAD");
  save("data.txt", "changed");
  git("commit", "-qam", "change only the data");
  const plan = (...extra) =>
    JSON.parse(
      cmd(process.execPath, [
        path.join(pkg, "dist/bin.js"), "supplement", "..", "--base", base,
        "--project", "ui", "--json", ...extra,
      ]),
    );
  assert.deepEqual(plan("--auto-dirs").remaining, []);
  const observed = plan("--reads", a);
  assert.deepEqual(observed.remaining, ["ui/good.test.ts"]);
  assert.deepEqual(observed.observed.added, observed.remaining);
  assert.equal(observed.observed.evidence[0].file, "ui/data.txt");
  assert.equal(observed.executed, false);
  console.log("Vitest reporter smoke passed");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
