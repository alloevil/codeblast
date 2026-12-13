import { expect, test } from "bun:test";
import { directoryContribution, inferDirectories } from "../src/auto-directories";

const scan = (source: string) => inferDirectories("web/tests/case.test.ts", source, "web");
const imports = `import { readdirSync as list } from "node:fs";
import {join, dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {test} from "vitest";`;
test("resolves recursive walkers with constant roots and nested calls", () => {
  const result = scan(
    imports +
      `
    const folder=dirname(fileURLToPath(import.meta.url));
    const roots=["docs","ui"] as const;
    const walk=(dir:string)=>{for(const entry of list(dir)) walk(join(dir,entry))};
    for(const root of roots) walk(join(folder,"..",root));`,
  );
  expect(result.scans[0].roots).toEqual(["web/docs", "web/ui"]);
  expect(result.vitest).toBe(true);
});
test("distinguishes nested symbols and ignores fake fs methods", () => {
  const result = scan(
    imports +
      `
    const name="docs"; {const name="assets"; list(name)}; list(name);
    function fake(list){list("bogus")}; mock.readdirSync("bogus");`,
  );
  expect(result.scans.map((s) => s.roots)).toEqual([["web/assets"], ["web/docs"]]);
});
test("unknown, outside, root and cyclic directories stay unresolved", () => {
  const result = scan(
    imports +
      `
    const a=b; const b=a; list(a); list(user); list("../../x"); list(process.cwd());`,
  );
  expect(result.scans.map((s) => s.roots)).toEqual([[], [], [], []]);
});
test("namespace imports, promises and test-local URLs", () => {
  const result = scan(`import * as fs from "fs/promises"; import test from "node:test";
    fs.readdir(new URL("../../shared/", import.meta.url))`);
  expect(result.scans[0].roots).toEqual(["shared"]);
  expect(result.vitest).toBe(false);
});

test("counts only remaining directory readers, once per test and input", () => {
  const result = directoryContribution([
    { test: "shared", files: ["b", "b"] },
    { test: "shared", files: ["a", "b"] },
    { test: "solo", files: ["b"] },
    { test: "solo", files: ["b"] },
    { test: "other", files: ["a"] },
    { test: "covered", files: ["c"] },
    { test: "manual", files: ["c"] },
    { test: "empty", files: [] },
  ], ["solo", "shared", "other", "empty"], new Set(["other"]));
  expect(result).toEqual({
    only_remaining: ["shared", "solo"],
    by_file: [{ file: "b", tests: 2, exclusive: 1 }, { file: "a", tests: 1, exclusive: 0 }],
  });
});

test("follows literal array callbacks, including aliases and spread roots", () => {
  const result = scan(imports + `
    const publicDir = join(process.cwd(), "app", "(public)");
    const shared = ["tools", "home"] as const;
    const roots = [publicDir, ...shared];
    function walk(dir: string) { list(dir); walk(join(dir, "sub")); }
    roots.flatMap((root) => walk(root));
    ["posts", "pages"].forEach(function (kind) { list(join("content", kind)); });
    shared.map(dir => list(dir));
  `);
  expect(result.scans.map(s => s.roots)).toEqual([
    ["web/app/(public)", "web/app/(public)/sub", "web/home", "web/home/sub", "web/tools", "web/tools/sub"],
    ["web/content/pages", "web/content/posts"],
    ["web/home", "web/tools"],
  ]);
});

test("uses a literal array position and defaults only on omitted arguments", () => {
  const result = scan(imports + `
    const roots = ["src", "assets"] as const;
    const alias = roots;
    function walk(dir = "docs") { list(dir); }
    walk(alias[0]!); walk();
    function explicit(dir = "ignored") { list(dir); }
    explicit(roots[1]);
  `);
  expect(result.scans.map(s => s.roots)).toEqual([["web/docs", "web/src"], ["web/assets"]]);
});

test("keeps array scopes local and ignores ambiguous indexes and callback positions", () => {
  const result = scan(imports + `
    const roots = ["elsewhere"];
    { const roots = ["here"]; roots.flatMap(dir => list(dir)); }
    roots.map((dir, index) => list(index));
    roots.filter(dir => list(dir));
    const cycle = [...cycle]; cycle.flatMap(dir => list(dir));
    const other = getRoots(); other.map(dir => list(dir));
    list(roots[i]); list([...unknown, "wrong"][0]); list(roots[9]);
    let mutable = ["unknown"]; mutable.forEach(dir => list(dir));
  `);
  expect(result.scans.map(s => s.roots)).toEqual([["web/here"], [], [], [], [], [], [], [], []]);
});

test("array expansion never displaces a previously resolved root at the value limit", () => {
  const many = JSON.stringify(Array.from({ length: 65 }, (_, i) => "item" + i));
  const result = scan(imports + `
    function walk(dir: string) { list(dir); }
    ${many}.flatMap(root => walk(root));
    walk("existing");
  `);
  expect(result.scans[0].roots).toContain("web/existing");
  expect(result.scans[0].roots).toContain("web/item0");
});
