import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { selectionIndex } from "../src/selection-index";
import { fileImpact } from "../src/file-impact";
import { assess } from "../src/read-scope";
import { addAuto } from "../src/auto-directories";

test("a comparison shares trees across direct and directory readers without mixing revisions", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "selection-index-"));
  function git(...args: string[]) {
    return execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture",
      "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd: repo, encoding: "utf8" }).trim();
  }
  function write(file: string, text: string) {
    fs.writeFileSync(path.join(repo, file), text);
  }
  try {
    git("init", "-q");
    fs.mkdirSync(path.join(repo, "data"));
    write("data/a", "");
    const source = 'import {it} from "vitest"; import {readFileSync,readdirSync} from "node:fs";' +
      'it("files",()=>{readFileSync("data/a");readdirSync("data")})';
    write("a.test.ts", source);
    write("b.test.ts", source);
    // A same-line dynamic JSON read must not supply a narrower scope for the snapshot.
    const snapshot = "__snapshots__/c.test.ts.snap";
    fs.mkdirSync(path.join(repo, "__snapshots__"));
    write("c.test.ts", 'import { expect } from "vitest"; import { readFileSync } from "node:fs";\n' +
      'expect(JSON.parse(readFileSync(dynamic, "utf8")).name).toMatchSnapshot();');
    write(snapshot, '{"name":"same","other":1}');
    git("add", ".");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    write("data/a", "文");
    write("data/b", "new");
    write(snapshot, '{"name":"same","other":2}');
    git("add", ".");
    git("commit", "-qm", "head");
    const head = git("rev-parse", "HEAD");
    const index = selectionIndex(repo);
    const a = index.files(base), b = index.files(head);
    expect(index.files(base)).toBe(a);
    expect(a.has("data/b")).toBe(false);
    expect(b.has("data/b")).toBe(true);
    const ids = [b.get("data/a")!, a.get("data/a")!, b.get("data/a")!];
    for (const view of [index, selectionIndex(repo, 0)]) {
      expect(view.sources(ids)).toEqual(["文", "", "文"]);
      expect(view.sources([ids[1], ids[0]])).toEqual(["", "文"]);
      const plan = fileImpact(repo, base, head, ["data/a"], ".", view);
      expect(plan.paths).toEqual(["a.test.ts", "b.test.ts"]);
      const dirs = addAuto(repo, ".", base, head, ["data/b"], plan, false, view);
      expect(dirs.forced).toEqual(plan.paths);
      const owner = fileImpact(repo, base, head, [snapshot], ".", view);
      expect(owner.eligible).toEqual(["c.test.ts"]);
      expect(assess(repo, base, head, owner, view)).toEqual([]);
    }
    expect(selectionIndex(repo).files(base)).not.toBe(a);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("escaped directory methods remain discoverable even without a literal method name", () => {
  const suite = "paths.test.ts";
  const index = {
    files: () => new Map([[suite, "suite"], ["data/items", "asset"]]),
    sources: (ids: string[]) => ids.map(() =>
      'import { it } from "vitest"; import * as fs from "node:fs"; fs.read\\u0064irSync("data")'),
  };
  const plan = fileImpact(".", "base", "head", ["data/items"], ".", index);
  addAuto(".", ".", "base", "head", ["data/items"], plan, false, index);
  expect(plan.eligible).toEqual([suite]);
});

test("snapshot pruning retains relevant paths, escapes and runner changes", () => {
  const file = "test/a.test.ts";
  const vitest = 'import { expect } from "vitest"; ';
  const asset = "test/output/a.txt";
  function plan(base: string, head = base, change = asset) {
    const index = {
      files: (sha: string) => new Map([[file, sha], [change, "blob"]]),
      sources: (ids: string[]) => ids.map(id => id === "base" ? base : head),
    };
    return fileImpact(".", "base", "head", [change], ".", index);
  }
  for (const expr of [
    'expect(v).toMatchFileSnapshot("./output/a.txt")',
    'expect(v).toMatchFileSnapshot /* comment */ ("output/a.txt")',
    'expect(v).toMatchFileSnapshot("output/\\x61.txt")',
    'expect(v).toMatchFileSnapsh\\u006ft("output/a.txt")',
    'expect(v).toMatchFileSnapshot(`output/a.txt`)',
    're\\u{61}dFileSync("test/output/a.txt")',
  ]) {
    const result = plan(vitest + "expect(v).toMatchFileSnapshot('other'); " + expr);
    expect(result.eligible).toEqual([file]);
    expect(result.evidence[0].file).toBe(asset);
  }
  const initial = vitest + 'expect(v).toMatchFileSnapshot("output/a.txt")';
  const other = 'expect(v).toMatchFileSnapshot("other")';
  expect(plan(initial, vitest + other).eligible).toEqual([file]);
  expect(plan(initial, 'import "node:test"; ' + other).manual).toEqual([file]);
  const mixed = vitest + other + "; expect(v).toMatchSnapshot()";
  expect(plan(mixed, mixed, "test/__snapshots__/a.test.ts.snap").eligible).toEqual([file]);
});
