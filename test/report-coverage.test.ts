import { expect, test } from "bun:test";
import { fullyPassed, producerExits, readReports, reportCoverage } from "../src/report-coverage";
import fs from "node:fs";
import os from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";

const root = path.resolve("fixture");
const tracked = new Map(["ui/ok.ts", "ui/mixed.ts", "ui/empty.ts", "lib/other.ts"].map(f => [f, "blob"]));
function row(name: string, ...states: string[]) {
  return { name, status: "passed", assertionResults: states.map(status => ({status, fullName: name})) };
}
test("live and imported reuse require a nonempty, entirely passed file", () => {
  expect(fullyPassed(row("test.ts", "passed"))).toBe(true);
  expect(fullyPassed(row("test.ts"))).toBe(false);
  for (const status of ["pending", "skipped", "todo", "disabled", "failed"]) {
    expect(fullyPassed(row("test.ts", "passed", status))).toBe(false);
    expect(fullyPassed({ ...row("test.ts", "passed"), status })).toBe(false);
  }
});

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

test("disjoint shards preserve digests, project scope and partial skips", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-reports-"));
  try {
    const files = ["first", "second"].map(name => path.join(tmp, name));
    const read = () => readReports(files, "head", root, "ui", tracked);
    fs.writeFileSync(files[0], JSON.stringify(report));
    const next = (name: string) => fs.writeFileSync(files[1], JSON.stringify({
      ...report, numTotalTests: 1, numPassedTests: 1, testResults: [row(name, "passed")],
    }));
    for (const name of ["./mixed.ts", "../lib/other.ts", "empty.ts", "./ok.ts"]) {
      next(name);
      expect(read).toThrow("Overlapping");
    }
    next("new.ts");
    const result = readReports(files, "head", root, "ui", new Map([...tracked, ["ui/new.ts", "blob"]]));
    expect([...result.paths].sort()).toEqual(["new.ts", "ok.ts"]);
    const artifacts = files.map(f => createHash("sha256").update(fs.readFileSync(f)).digest("hex"));
    expect(result.receipt).toEqual({
      head: "head", artifacts, passed: 4, skipped: 1, inactive: ["ui/empty.ts", "ui/mixed.ts"],
      siblings: ["lib/other.ts"], sha256: createHash("sha256").update(JSON.stringify(artifacts)).digest("hex"),
    });
    fs.truncateSync(files[1], 64 * 1024 * 1024);
    expect(read).toThrow("size");
    expect(() => readReports(Array(65).fill(files[0]), "head", root, "ui", tracked)).toThrow("64");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("named project reuse rejects conflicting labels even on inactive files", () => {
  const scoped = (projectName: unknown) => reportCoverage({
    ...report,
    testResults: report.testResults.map((r, i) => ({ ...r, projectName: i === 1 ? projectName : "runtime" })),
  }, root, "ui", tracked, "runtime");
  expect([...scoped("runtime").paths]).toEqual(["ok.ts"]);
  expect([...scoped(undefined).paths]).toEqual(["ok.ts"]);
  for (const label of ["types", "Runtime", "", null])
    expect(() => scoped(label)).toThrow("different named project");
});

test("declared producer outcomes must be complete, literal and successful", () => {
  const files = ["a", "b"];
  expect(producerExits(files)).toBeUndefined();
  expect(producerExits(files, ["0", "0"])).toEqual([0, 0]);
  expect(() => producerExits(undefined, ["0"])).toThrow();
  for (const exits of [[], ["0"], ["0", "0", "0"]])
    expect(() => producerExits(files, exits)).toThrow("one --report-exit");
  for (const value of ["1", "127", "137", "00", "", " ", "0.0", "+0", "0x0", "success"])
    expect(() => producerExits(files, ["0", value])).toThrow(/exit 0.*report 2/);
});

test("a failed external report cannot imply an observed process exit", () => {
  expect(() => coverage({ ...report, success: false })).toThrow("Expected a successful Vitest JSON report");
});
