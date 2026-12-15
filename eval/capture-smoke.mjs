// Test the built CLI with an unfiltered normal Vitest run and no hand-selected readers.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "capture test "));
const repo = path.join(dir, "repo");
const cli = path.resolve(process.env.CB_BIN ?? "dist/bin.js");
const deps = path.resolve(process.env.CB_DEPS ?? "eval/selection/node_modules");
const snapshot = path.join(dir, "reads.json");
const count = path.join(dir, "count");
fs.mkdirSync(repo);
function invoke(args, code = 0) {
  const r = spawnSync(args[0], args.slice(1), {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, CB_COUNT: count },
  });
  assert.equal(r.status, code, JSON.stringify({ args, stdout: r.stdout, stderr: r.stderr.slice(-1600) }));
  return r.stdout.trim();
}
const git = (...args) =>
  invoke([
    "git",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    ...args,
  ]);
const capture = (code, ...flags) =>
  JSON.parse(invoke([process.execPath, cli, "capture", ".", "--json", ...flags], code));
const save = (file, data) => fs.writeFileSync(path.join(repo, file), data);
const commit = () => {
  git("add", ".");
  git("commit", "-qm", "fixture");
  return git("rev-parse", "HEAD");
};
try {
  git("init", "-q");
  fs.symlinkSync(deps, path.join(repo, "node_modules"), "junction");
  save(".gitignore", "node_modules\n");
  save("package.json", '{"type":"module"}');
  save("data.txt", "protected-text");
  save(
    "helper.ts",
    `import fs from "node:fs";export const load=()=>fs.readFileSync(["data","txt"].join("."),"utf8");`,
  );
  save(
    "indirect.test.ts",
    `import {it,expect} from "vitest";import {load} from "./helper";import {appendFileSync} from "node:fs";
 it("through helper",()=>{appendFileSync(process.env.CB_COUNT,"+");expect(load()).toBe("protected-text")})`,
  );
  save(
    "direct.test.ts",
    `import {test,expect} from "vitest"; import {readFile as read} from "node:fs/promises";
 test("asynchronous",async()=>expect(await read(new URL("./data.txt",import.meta.url),"utf8")).toBe("protected-text"))`,
  );
  save(
    "partial.test.ts",
    `import {test} from "vitest";import fs from "node:fs";test("reads",()=>fs.readFileSync("data.txt"));test.skip("disabled",()=>{})`,
  );
  save("ordinary.test.ts", `import {it} from "vitest";it("ordinary",()=>{})`);
  const base = commit();
  const plan = capture(0);
  assert.deepEqual(
    plan.candidates.map((c) => c.test),
    ["direct.test.ts", "partial.test.ts"],
  );
  assert.equal(plan.executed, false);
  assert.ok(!fs.existsSync(count));
  const flags = ["--run", "--out", snapshot];
  capture(2, "--out", snapshot);
  capture(2, ...flags, "--filter", "--watch");
  const actual = capture(0, ...flags);
  assert.equal(actual.passed, 4);
  assert.equal(actual.reported_files, 4);
  assert.deepEqual(actual.inactive, ["partial.test.ts"]);
  assert.deepEqual(actual.readers, ["direct.test.ts", "indirect.test.ts"]);
  const raw = fs.readFileSync(snapshot, "utf8");
  assert.ok(!raw.includes("protected-text") && !raw.includes(dir));
  assert.equal(JSON.parse(raw).base, base);
  capture(2, ...flags);
  assert.equal(fs.readFileSync(count, "utf8"), "+");
  const absent = path.join(dir, "absent");
  const again = ["--run", "--out", absent];
  assert.equal(capture(0, ...again, "--filter", "ordinary.test.ts").status, "no-reads");
  save("data.txt", "broken");
  capture(2, ...again);
  assert.equal(fs.readFileSync(count, "utf8"), "+");
  commit();
  const planAfter = JSON.parse(
    invoke([process.execPath, cli, "supplement", ".", "--base", base, "--reads", snapshot, "--json"]),
  );
  assert.ok(planAfter.observed.added.includes("indirect.test.ts"));
  assert.equal(capture(1, ...again).status, "failed");
  assert.ok(!fs.existsSync(absent));
  assert.equal(fs.readFileSync(count, "utf8"), "++");
  save(
    "change.test.ts",
    `import {it} from "vitest";import fs from "node:fs";it("edits",()=>{fs.readFileSync("data.txt");fs.writeFileSync("data.txt","test edit")})`,
  );
  commit();
  capture(2, ...again, "--filter", "change.test.ts");
  assert.ok(!fs.existsSync(absent));
  console.log("Unfiltered capture smoke passed");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
