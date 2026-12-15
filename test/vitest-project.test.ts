import { expect, test } from "bun:test";
import { checkProjectLabels, namedProject } from "../src/vitest-project.ts";

test("project filters are single literal names", () => {
  expect(namedProject()).toBeUndefined();
  for (const value of ["eager-jit", "@pkg/web", "runtime.vite"])
    expect(namedProject([value])).toBe(value);
  for (const values of [[], ["x", "x"], ...["", "!x", "*", "a?", "a,b", "-h", "x y", "[ab]"].map(n => [n])])
    expect(() => namedProject(values)).toThrow("single simple project");
});

test("optional project evidence must agree across active and skipped rows", () => {
  const check = (projectName: unknown) => checkProjectLabels({
    testResults: [{ projectName: "runtime" }, { status: "skipped", projectName }],
  }, "runtime");
  check(undefined);
  check("runtime");
  for (const value of [null, "", false, "other", "Runtime"])
    expect(() => check(value)).toThrow("different named project");
});
