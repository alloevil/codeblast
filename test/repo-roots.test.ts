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
    expect(() => plan({ repoRoots: ["shared"], roots: value })).toThrow();
  }
  for (const test of ["../" + target, "missing.spec.ts"]) {
    expect(() => plan({ test, repoRoots: ["shared"] })).toThrow();
  }
  expect(() => plan({})).toThrow();
});
