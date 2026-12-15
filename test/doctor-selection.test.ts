import { test, expect } from "bun:test";
import { selectionMemo } from "../src/doctor-selection";

const first = { base: "base", head: "head", test: "pkg/first.test.ts" };
const next = { ...first, test: "pkg/next.test.ts" };
const ok = { files: ["native.test.ts"], exit: 0, passed: 3, failed: [], skipped: 0, version: "4", failures: "" };

test("doctor reuses only the same revision pair within this invocation", () => {
  const memo = selectionMemo();
  memo.remember(first, ok, ok.files);
  expect(memo.lookup(next)).toEqual({ ...ok, reused_from: first.test });
  expect(memo.lookup({ ...next, head: "other" })).toBeUndefined();
  expect(memo.lookup({ ...next, base: "other" })).toBeUndefined();
  expect(selectionMemo().lookup(next)).toBeUndefined();
});

test("failed, skipped, empty or inactive selections cannot populate the memo", () => {
  const memo = selectionMemo();
  for (const changes of [{ exit: 1 }, { failed: ok.files }, { skipped: 1 },
    { files: [], passed: 0 }, { passed: 0 }, { files: [...ok.files, "inactive.test.ts"] }]) {
    memo.remember(first, { ...ok, ...changes }, ok.files);
    expect(memo.lookup(next)).toBeUndefined();
  }
});
