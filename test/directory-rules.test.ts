import { test, expect } from "bun:test";
import { directoryMatches } from "../src/directory-rules";
const rule = {
  test: "tests/contracts.test.ts",
  roots: ["src/ui", "shared"],
  extensions: [".ts", ".tsx"],
  excludeNameContains: [".test."],
};
const tracked = new Map([["app/tests/contracts.test.ts", "oid"]]);
const plan = (changes: string[], r: unknown = rule) =>
  directoryMatches(JSON.stringify([r]), "app", changes, tracked);
test("includes nested additions and removed paths even if absent at head", () => {
  const rows = plan(["app/src/ui/sub/new.tsx", "app/shared/old.ts", "app/shared/old.ts"]).matches;
  expect(rows).toEqual([
    { rule: 1, test: "app/tests/contracts.test.ts", files: ["app/shared/old.ts", "app/src/ui/sub/new.tsx"] },
  ]);
});
test("respects directories, project boundaries, suffixes and basename exclusions", () => {
  expect(
    plan([
      "app/src/ui2/button.ts",
      "src/ui/a.ts",
      "app/src/ui/a.ts.bak",
      "app/shared/a.test.ts",
      "app/shared/content.md",
    ]).matches,
  ).toEqual([]);
  expect(plan(["app/shared/name.test.dir/a.ts"]).matches.length).toBe(1);
});
test("rejects invalid rules and stale tests even on unrelated diffs", () => {
  for (const bad of [
    { roots: ["../x"] },
    { roots: ["src/*"] },
    { roots: [] },
    { test: "missing.test.ts" },
    { test: "../a.test.ts" },
    { extension: [".ts"] },
    { extensions: [] },
    { excludeNameContains: [""] },
  ])
    expect(() => plan([], { ...rule, ...bad })).toThrow();
});
