import { test, expect } from "bun:test";
import { verifySnapshot, saveSnapshot } from "../src/runtime-reads";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tracked = new Map([
  ["app/t.test.ts", "t"],
  ["app/de.json", "d"],
  ["outside.test.ts", "o"],
]);
const edge = { test: "app/t.test.ts", file: "app/de.json", line: 4, method: "promise" } as const;
const snapshot = {
  format: "codeblast-reads-v1" as const,
  base: "abc",
  project: "app",
  vitest: "5.0.0",
  tests: [edge.test],
  edges: [edge],
};
const validate = (v: unknown) => verifySnapshot(v, "abc", "app", tracked);
test("runtime reads require exact base, tracked test in project and a nonempty schema", () => {
  expect(validate(snapshot)).toEqual(snapshot);
  for (const bad of [
    { format: "v0" },
    { project: "." },
    { base: "xyz" },
    { tests: ["outside.test.ts"] },
    { tests: [edge.test, edge.test] },
    { edges: [] },
    { vitest: null },
    { payload: "oops" },
  ]) {
    expect(() => validate({ ...snapshot, ...bad })).toThrow();
  }
});
test("reject invalid runtime evidence", () => {
  for (const bad of [
    { line: -1 },
    { line: 1.5 },
    { test: "outside.test.ts" },
    { file: "/tmp/secret" },
    { file: "app/../de.json" },
    { file: "app/untracked" },
    { file: edge.test },
    { content: "secret" },
    { method: "stream" },
  ]) {
    expect(() => validate({ ...snapshot, edges: [{ ...edge, ...bad }] })).toThrow();
  }
});
test("runtime baseline cannot replace an existing file", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reads-"));
  try {
    const file = path.join(tmp, "reads.json");
    saveSnapshot(file, snapshot, tracked);
    expect(() => saveSnapshot(file, snapshot, tracked)).toThrow();
    expect(validate(JSON.parse(fs.readFileSync(file, "utf8")))).toEqual(snapshot);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
