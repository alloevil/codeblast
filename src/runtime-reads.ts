import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { selectionIndex } from "./selection-index";
import type { fileImpact } from "./file-impact";

type Edge = { file: string; test: string; method: "sync" | "callback" | "promise"; line: number };
type Snapshot = {
  format: "codeblast-reads-v1";
  base: string;
  project: string;
  vitest: string;
  tests: string[];
  edges: Edge[];
};
const limit = 32 * 1024 * 1024;
function clean(s: unknown): s is string {
  return (
    typeof s === "string" &&
    !!s &&
    !/[\x00-\x1f\\:]/.test(s) &&
    s.split("/").every((c) => c && c !== "." && c !== ".." && c !== ".git" && c !== "node_modules")
  );
}
export function validSuite(t: string, project: string) {
  return (
    clean(t) &&
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(t) &&
    (project === "." || t.startsWith(project + "/")) &&
    !path.posix.relative(project, t).startsWith("-")
  );
}
export function checkTests(tests: string[], project: string, tracked: Map<string, string>, cap = 128) {
  if (!Array.isArray(tests) || !tests.length || tests.length > cap || new Set(tests).size !== tests.length)
    throw Error("Supply distinct tracked Vitest test paths (up to " + cap + ")");
  for (const t of tests)
    if (!validSuite(t, project) || !tracked.has(t)) throw Error("Invalid or untracked test in read baseline");
}
export function verifySnapshot(value: unknown, base: string, project: string, tracked: Map<string, string>) {
  const v = value as Snapshot;
  if (
    !v ||
    v.format !== "codeblast-reads-v1" ||
    v.base !== base ||
    v.project !== project ||
    typeof v.vitest !== "string" ||
    !Array.isArray(v.edges) ||
    !v.edges.length ||
    Object.keys(v).some((k) => !["format", "project", "base", "vitest", "tests", "edges"].includes(k))
  )
    throw Error("Invalid reads or baseline mismatch. Record again at the exact base and project.");
  checkTests(v.tests, project, tracked, 4096);
  const tests = new Set(v.tests);
  for (const e of v.edges) {
    if (
      !e ||
      e.test === e.file ||
      !tests.has(e.test) ||
      !clean(e.file) ||
      !tracked.has(e.file) ||
      !Number.isSafeInteger(e.line) ||
      e.line <= 0 ||
      !["sync", "promise", "callback"].includes(e.method) ||
      Object.keys(e).some((k) => !["test", "file", "line", "method"].includes(k))
    )
      throw Error("Invalid read evidence");
  }
  return v;
}
export function instrument(tmp: string, root: string, tests: string[], tracked: Map<string, string>) {
  const config = path.join(tmp, "reads-config.json"),
    output = path.join(tmp, "reads.jsonl");
  const hook = fileURLToPath(new URL("./read-hook.cjs", import.meta.url));
  fs.writeFileSync(
    config,
    JSON.stringify({ root, tests, output, tracked: [...tracked.keys()].filter(clean) }),
  );
  fs.writeFileSync(output, "");
  const env = {
    CODEBLAST_READ_CONFIG: config,
    NODE_OPTIONS: ((process.env.NODE_OPTIONS ?? "") + " --require=" + JSON.stringify(hook)).trim(),
  };
  function finish() {
    if (fs.statSync(output).size > limit) throw Error("Read log exceeds limit");
    return [...new Set(fs.readFileSync(output, "utf8").split("\n").filter(Boolean))]
      .sort()
      .map((line) => JSON.parse(line) as Edge);
  }
  return { env, finish, hook };
}
export function saveSnapshot(filename: string, data: Snapshot, tracked: Map<string, string>) {
  const value = JSON.stringify(verifySnapshot(data, data.base, data.project, tracked)) + "\n";
  if (Buffer.byteLength(value) > limit) throw Error("Read baseline exceeds limit");
  fs.writeFileSync(filename, value, { flag: "wx", mode: 0o600 });
}
export function applyReads(
  repo: string,
  base: string,
  head: string,
  project: string,
  filename: string,
  changes: string[],
  plan: ReturnType<typeof fileImpact>,
  index = selectionIndex(repo),
) {
  const stat = fs.statSync(filename);
  if (!stat.isFile() || stat.size > limit) throw Error("Invalid read baseline size");
  const before = index.files(base);
  const snapshot = verifySnapshot(JSON.parse(fs.readFileSync(filename, "utf8")), base, project, before);
  const current = index.files(head),
    changed = new Set(changes);
  const retired = snapshot.tests.filter((t) => !current.has(t));
  const evidence = snapshot.edges.filter((e) => changed.has(e.file) && current.has(e.test));
  const matched = [...new Set(evidence.map((e) => e.test))].sort();
  const added = matched.filter((t) => !plan.paths.includes(t));
  for (const t of added) {
    plan.paths.push(t);
    (current.get(t) === before.get(t) ? plan.eligible : plan.manual).push(t);
  }
  plan.paths.sort();
  plan.eligible.sort();
  plan.manual.sort();
  const new_files = changes
    .filter((f) => !before.has(f) && current.has(f) && (project === "." || f.startsWith(project + "/")))
    .sort();
  return {
    base,
    new_files,
    recorded_tests: snapshot.tests.length,
    recorded_edges: snapshot.edges.length,
    retired,
    matched,
    added,
    evidence,
  };
}
