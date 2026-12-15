import { expect, test } from "bun:test";
import { directoryMatches } from "../src/directory-rules";

const file = "src/__tests__/collections/arrays.js";
const config = "export default defineConfig({ test: { globals: true } })";
function plan(code: string, settings?: string, target = file, changes = ["input.txt"]) {
  const tree = new Map([["app/" + target, "test"]]);
  if (settings) tree.set("app/vitest.config.ts", "config");
  return directoryMatches(
    JSON.stringify([{ test: target, repoFiles: ["input.txt"] }]), "app", changes, tree,
    ids => ids.map(id => id === "test" ? code : settings!),
  ).matches;
}

test("explicit __tests__ mappings validate Vitest calls in project-relative head blobs", () => {
  for (const [code, settings] of [
    ['import {it as verify} from "vitest"; verify("a", () => {})', undefined],
    ['import { test } from "vitest"; test.each([1])("a", function () {})', undefined],
    ['it("a", async () => {})', config],
    ['describe.each([1])("a", () => test.each([1])("b", () => {}))', config],
  ] as const) {
    expect(plan(code, settings)).toEqual([{rule: 1, test: "app/" + file, files: ["input.txt"]}]);
  }
});

test("a directory name does not authorize helpers, competing runners or disabled globals", () => {
  const call = 'test("a", () => {})';
  for (const source of [
    "// " + call, JSON.stringify(call), 'import {test} from "vitest"; export {test}',
    "const test = () => {}; " + call, "function register(test) { " + call + " }",
    'import {test} from "node:test"; ' + call, 'import {test} from "custom"; ' + call,
    'import {type test} from "vitest"; ' + call, 'const other = require("bun:test"); ' + call,
    'import {test} from "vitest"; import "@jest/globals"; ' + call, 'foo.test("a", () => {})',
  ]) expect(() => plan(source, config, file, [])).toThrow("Vitest test or it");
  for (const settings of [undefined, "export default {test:{globals:false}}",
    "export default {test:{globals:true, ...opts}}", "export default {test:{globals:true}, ...more}",
    "export default {test:{globals:flag}}", "// " + config, "export default {test:{globals:true,globals:false}}"])
    expect(() => plan(call, settings)).toThrow();
});

test("folder rules reject declarations, fixture trees and lookalikes without widening existing paths", () => {
  for (const target of ["__tests__/helper.d.ts", "__tests__/type.d.mts", "__tests__/__fixtures__/a.ts",
    "__tests__/__mocks__/a.ts", "__tests__/__snapshots__/a.js", "not__tests__/a.ts", "__tests__/data.json",
    "__tests__/../lib.ts", "src/a.ts"])
    expect(() => plan('test("a", () => {})', config, target)).toThrow();
  expect(plan("", undefined, "__tests__/a.test.ts")).toHaveLength(1);
});

test("duplicate folder targets read each unique blob once and never consult the working tree", () => {
  const tree = new Map([[file,"source"], ["vitest.config.ts","cfg"]]);
  const rules = JSON.stringify(["a","b"].map(root => ({test:file, roots:[root]})));
  const reads: string[][] = [];
  const result = directoryMatches(rules, ".", ["a/input","b/input"], tree, ids => {
    reads.push(ids);
    return ids.map(id => id === "cfg" ? config : 'it("a", () => {})');
  });
  expect(result.matches).toHaveLength(2);
  expect(reads).toEqual([["source"], ["cfg"]]);
  expect(() => directoryMatches(rules, ".", [], tree)).toThrow();
  tree.set("vitest.config.js", "cfg");
  expect(() => directoryMatches(rules, ".", [], tree, ids => ids.map(() => 'it("a", () => {})'))).toThrow();
});
