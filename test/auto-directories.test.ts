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
