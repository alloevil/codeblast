import { expect, test } from "bun:test";
import { reportCoverage } from "../src/report-coverage";
import path from "node:path";

const root = path.resolve("fixture");
const tracked = new Map(["ui/ok.ts", "ui/mixed.ts", "ui/empty.ts", "lib/other.ts"].map(f => [f, "blob"]));
function row(name: string, ...states: string[]) {
  return { name, status: "passed", assertionResults: states.map(status => ({status, fullName: name})) };
}
const report = {
  success: true, numTotalTests: 4, numPassedTests: 3, numFailedTests: 0,
  testResults: [row(path.join(root,"ui","ok.ts"),"passed"), row("mixed.ts","passed","pending"),
    row("empty.ts"), row("../lib/other.ts","passed")],
};
const coverage = (data: unknown) => reportCoverage(data, root, "ui", tracked);

test("only fully active files in the requested project count", () => {
  const result = coverage(report);
  expect([...result.paths]).toEqual(["ok.ts"]);
  expect(result.inactive).toEqual(["ui/empty.ts","ui/mixed.ts"]);
  expect(result.siblings).toEqual(["lib/other.ts"]);
  expect(result.skipped).toBe(1);
});
test("reject failed, duplicate, inconsistent and foreign results", () => {
  for (const patch of [{success:false}, {numFailedTestSuites:1}, {numPassedTests:2},
    ...["./ok.ts","unknown.ts","../../other.ts"].map(name => ({
      testResults: [...report.testResults.slice(0,3),row(name,"passed")],
    }))]) expect(() => coverage({...report,...patch})).toThrow();
});
test("a successful empty report contributes no overlap", () => {
  const result = coverage({...report,testResults:[],numTotalTests:0,numPassedTests:0});
  expect(result.paths.size).toBe(0);
});
