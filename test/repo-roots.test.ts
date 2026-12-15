import { expect, test } from "bun:test";
import { directoryMatches } from "../src/directory-rules";

const target = "bundle-size/curry.spec.ts";
const tracked = new Map([["benchmarks/" + target, "oid"], [target, "other"]]);
const plan = (rule: object, changes: string[] = []) =>
  directoryMatches(JSON.stringify([{ test: target, ...rule }]), "benchmarks", changes, tracked).matches;

test("repoRoots match repository inputs but keep the runner target under the project", () => {
  const change = "src/function/curry.ts";
  const files = [change, "benchmarks/" + change, "src/functionality/curry.ts", "src/function/curry.spec.ts",
    "src/function/readme.md", "src/function/old/removed.ts", change];
  const filters = { extensions: [".ts"], excludeNameContains: [".spec."] };
  expect(plan({ roots: ["src/function"], ...filters }, files)).toEqual([
    { rule: 1, test: "benchmarks/" + target, files: ["benchmarks/" + change] },
  ]);
  expect(plan({ repoRoots: ["src/function"], ...filters }, files)).toEqual([
    { rule: 1, test: "benchmarks/" + target, files: [change, "src/function/old/removed.ts"] },
  ]);
});

test("both root lists are additive and overlapping paths appear once", () => {
  const paths = ["benchmarks/data/x", "shared/a"];
  expect(plan({ roots: ["data"], repoRoots: ["shared", "benchmarks/data"] }, paths)).toEqual([
    { rule: 1, test: "benchmarks/" + target, files: paths },
  ]);
});

test("validate every declared list and never let repoRoots redirect the test", () => {
  for (const value of [null, false, "src", [], [""], ["/src"], ["../src"], ["a/../b"], ["node_modules"],
    ["src/**"], [".git"], ["C:/src"], ["src/"], [3]]) {
    expect(() => plan({ roots: ["local"], repoRoots: value })).toThrow();
    expect(() => plan({ roots: ["local"], repoFiles: value })).toThrow();
    expect(() => plan({ repoRoots: ["shared"], roots: value })).toThrow();
  }
  for (const test of ["../" + target, "missing.spec.ts"]) {
    expect(() => plan({ test, repoRoots: ["shared"] })).toThrow();
  }
  expect(() => plan({})).toThrow();
});

test("repoFiles match exact paths, including removed files and both sides of moves", () => {
  const old = "src/function/curry.ts", next = "src/compat/curry.ts";
  const changes = [old, next, old, old + ".bak", old + "/child", "benchmarks/" + old, "src/function/negate.ts"];
  expect(plan({ repoFiles: [old, next] }, changes)).toEqual([
    { rule: 1, test: "benchmarks/" + target, files: [next, old] },
  ]);
  expect(plan({ repoFiles: [old] }, changes.slice(3))).toEqual([]);
});

test("exact inputs are always included while directory filters still apply", () => {
  const rule = {
    repoFiles: ["package.json", "src/index.ts"], repoRoots: ["src"], roots: ["data"],
    extensions: [".ts"], excludeNameContains: [".spec."],
  };
  const files = ["benchmarks/data/a.ts", "package.json", "src/index.ts", "src/main.ts"];
  expect(plan(rule, [...files, "src/other.json", "src/a.spec.ts"])).toEqual([
    { rule: 1, test: "benchmarks/" + target, files },
  ]);
  expect(() => plan({ repoFiles: ["package.json"], extensions: [".ts"] })).toThrow();
  expect(() => plan({ repoFiles: ["package.json"], excludeNameContains: ["foo"] })).toThrow();
});

test("explicit rules can target tracked Vitest _test files without relaxing path checks", () => {
  const match = (test: string, trackedTest = test, code = 'import { test } from "vitest";') => directoryMatches(
    JSON.stringify([{ test, repoFiles: ["data.txt"] }]), "pkg", ["data.txt"],
    new Map([["pkg/" + trackedTest, "oid"]]),
    ids => {
      expect(ids).toEqual(["oid"]);
      return [code];
    },
  ).matches;
  for (const test of ["src/test/stream_test.ts", "unit_test.mjs", "view_test.tsx"])
    expect(match(test)).toEqual([{ rule: 1, test: "pkg/" + test, files: ["data.txt"] }]);
  for (const test of ["streamtest.ts", "stream_test.ts.bak", "stream_test.py", "../stream_test.ts",
    "node_modules/x_test.ts", "-x_test.js", "**/x_test.js"])
    expect(() => match(test)).toThrow();
  const file = "unit_test.ts";
  for (const code of ['// import {test} from "vitest"', 'import type {it} from "vitest"',
                      'import {test} from "vitest"; import "node:test";', 'import {test} from "./helper"'])
    expect(() => match(file, file, code)).toThrow("named test or it import");
  expect(match(file, file, 'import { it as check } from "vitest";')).toHaveLength(1);
  expect(() => match("missing_test.ts", "other_test.ts")).toThrow("not tracked");
});

test("custom Vitest imports after helpers respect parser boundaries and competing runners", () => {
  const target = "src/colors_test.ts";
  const check = (code: string) => directoryMatches(
    JSON.stringify([{test: target, repoFiles: ["colors.json"]}]), ".", ["colors.json"],
    new Map([[target, "oid"]]), () => [code],
  ).matches;
  const prefix = "/** license */\nimport helper from './helper'\nimport { red, blue } from './colors';\n";
  const suite = "import { describe, test } from 'vitest';";
  for (const valid of [prefix + suite, prefix + 'import { it } from "vitest"\n',
    prefix + "import {it as run} from 'vitest';", prefix + suite + " // node:test",
    prefix + suite + " const path = '\\\\';"])
    expect(check(valid)).toHaveLength(1);
  for (const invalid of [prefix + "/* " + suite + " */", prefix + "const example = \x60" + suite + "\x60;",
    "/*/ " + suite, prefix + "import { type test } from 'vitest';",
    prefix + suite + "import 'node:test';", prefix + suite + "import 'bun:\\x74est';",
    prefix + suite + "import '@playwright/\\u0074est';", prefix + suite + "import '@jest/globals';",
    "import 'bun:test';" + prefix + suite])
    expect(() => check(invalid)).toThrow("named test or it import");
});
