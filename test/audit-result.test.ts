import { expect, test } from "bun:test";
import { auditTiming, emptySelection, classify, parseReport, type Run, type Trial } from "../src/audit-result";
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
  expect(r.failure_evidence).toEqual([{ file: a, failed_tests: 0 }]);
  const baseline = run([a]);
  const attempt = { baseline, restored: baseline, full: r, repeat: r };
  for (const selected of [r, run([]), run([a], [a])])
    expect(classify({ ...attempt, selected }).verdict).toBe("inconclusive");
});

test("a suite error cannot mask a different file's test failure", () => {
  const full = parseReport({
    success: false, numFailedTests: 1, numPassedTests: 0, numTotalTests: 1,
    testResults: [
      { name: b, status: "failed", assertionResults: [{ status: "failed", fullName: "contract" }] },
      { name: a, status: "failed", assertionResults: [] },
    ],
  }, root, 1);
  expect(full.failure_evidence).toEqual([
    { file: a, failed_tests: 0 },
    { file: b, failed_tests: 1, digest: red.failures },
  ]);
  expect(classify({ ...trial, full, repeat: full, selected: run([b], [b]) }).verdict).toBe("inconclusive");
});

test("failed test identity matters even for a partial selection", () => {
  const selected = parseReport({
    success: false, numFailedTests: 1, numPassedTests: 0, numTotalTests: 1,
    testResults: [{ name: b, status: "failed", assertionResults: [{ status: "failed", fullName: "private-title" }] }],
  }, root, 1);
  expect(JSON.stringify(selected)).not.toContain("private-title");
  for (const full of [red, run(all, all)])
    expect(classify({ ...trial, full, repeat: full, selected }).verdict).toBe("inconclusive");
  expect(classify({ ...trial, selected: { ...red, failure_evidence: undefined } }).verdict).toBe("inconclusive");
});

test("failure evidence is stable across worker and assertion order", () => {
  const report = (titles: string[]) => parseReport({
    success: false, numFailedTests: titles.length, numPassedTests: 0, numTotalTests: titles.length,
    testResults: [{ name: b, status: "failed", assertionResults: titles.map(fullName => ({ status: "failed", fullName })) }],
  }, root, 1);
  expect(report(["first", "second"])).toEqual(report(["second", "first"]));
  expect(run([b, a], all)).toEqual(run(all, all));
  expect(clean).not.toHaveProperty("failure_evidence");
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

test("scoped controls need exact file membership, changed runs may be a subset", () => {
  const files = new Set(all);
  const report = (names: string[]) => ({
    success: true, numTotalTests: names.length, numFailedTests: 0, numPassedTests: names.length,
    testResults: names.map(name => ({
      name, status: "passed", assertionResults: [{ status: "passed", fullName: "active" }],
    })),
  });
  for (const names of [[], [a]]) {
    expect(() => parseReport(report(names), root, 0, { files, selected: false })).toThrow("every --test");
    expect(parseReport(report(names), root, 0, { files, selected: true }).files).toEqual(names);
  }
  for (const selected of [false, true]) {
    expect(() => parseReport(report([a, "nested/" + b]), root, 0, { files, selected })).toThrow("outside");
    const inactive = report(all);
    inactive.numPassedTests--;
    inactive.testResults[1].assertionResults[0].status = "pending";
    expect(() => parseReport(inactive, root, 0, { files, selected })).toThrow("no active tests");
  }
  expect(parseReport(report([b, a]), root, 0, { files, selected: false })).toEqual(clean);
});

test("timing shows signed headroom for both head controls without changing the verdict", () => {
  const runner = { baseline: 700, selected: 40, full: 60, repeat: 50, restored: 600 };
  const measure = (extra?: number) => auditTiming("no-failure", clean, runner, 1600, extra);
  expect(measure().headroom).toEqual({ min: 10, max: 20 });
  expect(measure().overhead).toBeUndefined();
  expect(measure(0).overhead).toBe(0);
  expect(measure(15).headroom).toEqual({ min: -5, max: 5 });
  expect(measure(25).headroom).toEqual({ min: -15, max: -5 });
  expect(auditTiming("no-failure", run([]), runner, 1600).headroom).toBeUndefined();
  for (const verdict of ["detected", "partial", "missed", "inconclusive"] as const)
    expect(auditTiming(verdict, clean, runner, 1600).headroom).toBeUndefined();
});
