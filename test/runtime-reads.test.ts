import { test, expect } from "bun:test";
import { verifySnapshot, saveSnapshot, applyReads } from "../src/runtime-reads";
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

const dirEdge = { ...edge, file: "app", method: "readdirSync" } as const;
const directory = { ...snapshot, format: "codeblast-reads-v2", edges: [dirEdge] } as const;
test("directory observations require v2 and a safe Git directory", () => {
  expect(() => validate({ ...snapshot, edges: [dirEdge] })).toThrow();
  for (const method of ["readdirSync", "readdir", "promises.readdir"])
    expect(validate({ ...directory, edges: [{ ...dirEdge, method }] }).edges[0].method).toBe(method);
  for (const file of [".", "", "..", "app/de.json", "app/node_modules", "a", "app/../app", "app/missing"])
    expect(() => validate({ ...directory, edges: [{ ...dirEdge, file }] })).toThrow();
  expect(() => validate({ ...directory, edges: [{ ...dirEdge, method: "sync" }] })).toThrow();
  expect(() => validate({ ...directory, edges: [{ ...dirEdge, method: "unknown" }] })).toThrow();
});

test("observed trees match new and deleted descendants only, and respect suite changes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dir-reads-"));
  try {
    const file = path.join(tmp, "base.json");
    fs.writeFileSync(file, JSON.stringify(directory));
    const after = new Map(tracked);
    after.delete(edge.file);
    after.set("app/sub/new.json", "new");
    const index = { files: (sha: string) => sha === "abc" ? tracked : after, sources: () => [] };
    function plan(changes: string[]) {
      const p = { paths: [] as string[], eligible: [] as string[], manual: [] as string[], evidence: [] };
      return { result: applyReads(".", "abc", "tip", "app", file, changes, p, index), p };
    }
    expect(plan(["apple/x", "app2/new", "elsewhere"]).p.paths).toEqual([]);
    for (const changed of ["app/sub/new.json", edge.file]) {
      const { result, p } = plan([changed]);
      expect(p.eligible).toEqual([edge.test]);
      expect(result.evidence).toEqual([{ ...dirEdge, directory: "app", file: changed }]);
    }
    expect(plan([edge.file, "app/sub/new.json"]).p.paths).toEqual([edge.test]);
    after.set(edge.test, "modified");
    expect(plan([edge.file]).p.manual).toEqual([edge.test]);
    after.delete(edge.test);
    expect(plan([edge.file]).result.retired).toEqual([edge.test]);
    expect(plan([edge.file]).p.paths).toEqual([]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
