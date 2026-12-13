import { expect, test } from "bun:test";
import { emptySelection, classify, parseReport, type Run, type Trial } from "../src/audit-result";
import path from "node:path";

const root = path.resolve("fixture");
function run(files: string[], failed: string[] = []): Run {
  return parseReport(
    {
      success: !failed.length,
      numTotalTests: files.length,
      numFailedTests: failed.length,
      numPassedTests: files.length - failed.length,
      testResults: files.map((name) => {
        const status = failed.includes(name) ? "failed" : "passed";
        return { name: path.join(root, name), status, assertionResults: [{ status, fullName: "contract" }] };
      }),
    },
    root,
    +!!failed.length,
  );
}
const a = "left/a.test.ts",
  b = "right/a.test.ts",
  all = [a, b];
const clean = run(all);
const red = run(all, [b]);
const trial: Trial = { baseline: clean, selected: run([a]), full: red, repeat: red, restored: clean };

test("a different path with the same basename is not a hit", () => {
  expect(classify(trial)).toMatchObject({ verdict: "missed", omitted: [b] });
});
test("an explicit successful empty selection can be a miss", () => {
  expect(classify({ ...trial, selected: run([]) }).verdict).toBe("missed");
});
test("no failures do not earn credit", () => {
  expect(classify({ ...trial, full: clean, repeat: clean }).verdict).toBe("no-failure");
});
test("detected vs partial failure", () => {
  const selected = run([b], [b]);
  expect(classify({ ...trial, selected }).verdict).toBe("detected");
  const both = run(all, all);
  expect(classify({ ...trial, selected, full: both, repeat: both })).toMatchObject({
    verdict: "partial",
    omitted: [a],
  });
});
for (const [message, changes] of Object.entries({
  "red baseline": { baseline: red },
  "red restoration": { restored: red },
  "zero baseline": { baseline: run([]) },
  "inventory changed": { full: run([b], [b]), repeat: run([b], [b]) },
  "flaky failure": { repeat: clean },
  "different failing assertion": { repeat: { ...red, failures: "other" } },
  "selected failure disappeared": { selected: run([b]) },
  "selection outside suite": { selected: run(["extra.test.ts"]) },
}))
  test(message + " is inconclusive", () =>
    expect(classify({ ...trial, ...changes }).verdict).toBe("inconclusive"),
  );

test("collection failures have evidence without assertions", () => {
  const r = parseReport(
    {
      success: false,
      numFailedTests: 0,
      numPassedTests: 0,
      numTotalTests: 0,
      testResults: [{ name: a, status: "failed", assertionResults: [] }],
    },
    root,
    1,
  );
  expect(r.failed).toEqual([a]);
});
test("reject malformed, contradictory, duplicate, outside and truncated reports", () => {
  const file = { name: a, status: "passed", assertionResults: [] };
  const valid = { success: true, numFailedTests: 0, numPassedTests: 0, numTotalTests: 0, testResults: [] };
  for (const data of [
    null,
    {},
    { success: true, testResults: [] },
    { ...valid, success: false },
    { ...valid, testResults: [file, file] },
    { ...valid, testResults: [{ ...file, name: "../out" }] },
    { ...valid, numTotalTests: 2 },
    { ...valid, testResults: [{ ...file, status: "failed" }] },
  ])
    expect(() => parseReport(data, root, 0)).toThrow();
  expect(() => parseReport(valid, root, 1)).toThrow();
});

test("only a verified legacy empty selection can omit its report", () => {
  expect(emptySelection("2.1.9", "selected", 0, true).files).toEqual([]);
  expect(() => emptySelection("2.1.9", "selected", 0, false)).toThrow();
  expect(() => emptySelection("2.1.9", "full", 0, true)).toThrow();
  expect(() => emptySelection("2.1.9", "selected", 1, true)).toThrow();
  expect(() => emptySelection("5.1.2", "selected", 0, true)).toThrow();
});
