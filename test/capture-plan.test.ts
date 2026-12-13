import { test, expect } from "bun:test";
import { firstRead, suites, classify } from "../src/capture-plan";
test("preview identifies direct Node file API aliases with source lines", () => {
  for (const [input, method] of [
    ["import {readFileSync as read} from 'node:fs';\nread(dynamic)", "readFileSync"],
    ["import * as fs from 'fs';\nfs.promises.readFile(file)", "readFile"],
    ["import {promises as f} from 'fs';\nf.readFile(file)", "readFile"],
    ["import fs from 'fs/promises';\nfs.readFile(file)", "readFile"],
    ["import {readFile} from 'node:fs/promises';\nreadFile(file)", "readFile"],
  ])
    expect(firstRead("a.test.ts", input)).toEqual({ test: "a.test.ts", method, line: 2 });
});
test("preview ignores comments, unrelated libraries and type-only imports", () => {
  for (const input of [
    "import {readFile} from 'other'; readFile('foo')",
    "import {readFile} from 'fs'; // readFile(foo)",
    "import type {readFile} from 'fs'; readFile(foo)",
    "import {type readFile} from 'fs'; readFile(foo)",
    "fake.readFileSync('a')",
  ])
    expect(firstRead("a.test.ts", input)).toBeUndefined();
});
test("candidate source set is limited to supported tracked project tests", () => {
  const files = [
    "app/a.test.ts",
    "app/sub/b.spec.mjs",
    "app/node_modules/c.test.ts",
    "other/a.spec.js",
    "app/a.ts",
    "app/-bad.test.ts",
  ];
  expect(suites(new Map(files.map((f) => [f, "oid"])), "app")).toEqual(files.slice(0, 2));
});
test("only fully passing suites can contribute read evidence", () => {
  const r = classify(
    [
      { file: "a", statuses: ["passed"] },
      { file: "b", statuses: ["passed", "skipped"] },
      { file: "c", statuses: [] },
      { file: "sibling", statuses: ["passed"] },
    ],
    ["a", "b", "c"],
  );
  expect([...r.eligible]).toEqual(["a"]);
  expect(r.inactive).toEqual(["b", "c", "sibling"]);
});
