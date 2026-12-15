import { checkFolderTests, testFolderPath } from "./test-folder.ts";
import path from "node:path";
import { compiler } from "./compiler.ts";
import { createHash } from "node:crypto";
import { selectionIndex } from "./selection-index.ts";
import type { fileImpact } from "./file-impact";

type Rule = {
  test: string;
  roots?: string[];
  repoRoots?: string[];
  repoFiles?: string[];
  extensions?: string[];
  excludeNameContains?: string[];
};
const invalid = () => {
  throw Error("Invalid directory rules. Expected a nonempty JSON array of rules with a project-relative test and roots, repoRoots or repoFiles.");
};
function safe(s: unknown): s is string {
  return (
    typeof s === "string" &&
    !s.startsWith("-") &&
    !/[\x00-\x1f\\:*?\[\]{}]/.test(s) &&
    s.split("/").every((p) => p && ![".", "..", ".git", "node_modules"].includes(p))
  );
}
function strings(x: unknown, ok: (s: string) => boolean) {
  return Array.isArray(x) && x.length > 0 && x.every((s) => typeof s === "string" && ok(s));
}

const otherRunners = ["node:test", "bun:test", "@playwright/test", "@jest/globals"];
const testName = (name: string) => name === "test" || name === "it";

// Accept only an uninterrupted prefix of plain imports. Never search inside
// arbitrary code for declarations. An escaped or competing specifier anywhere
// needs the parser, including after an otherwise conclusive Vitest import.
function plainVitestImport(code: string): boolean {
  if (code.includes("\\") || otherRunners.some(name => code.includes(name))) return false;
  const header = /^\s*\/\*/.exec(code);
  const decl = /\s*import(?:\s*\{([\w$,\s]{1,256})\}\s*|\s+[a-zA-Z_$][\w$]*\s+)from\s*(['"])([\w@./:-]+)\2[ \t]*(?:;|[\r\n]|$)/y;
  if (header) {
    const end = code.indexOf("*/", header[0].length);
    if (end < 0) return false;
    decl.lastIndex = end + 2;
  }
  for (let i = 0; i < 8; i++) {
    const match = decl.exec(code);
    if (!match) return false;
    if (!match[1]) continue;
    const names = match[1].split(",").map(name => name.trim());
    if (!names.every(name => /^[a-zA-Z_$][\w$]*$/.test(name))) return false;
    if (match[3] === "vitest" && names.some(testName)) return true;
  }
  return false;
}

// Only explicit rules may nominate suites with custom Vitest include patterns.
// Check the head blob, never a possibly dirty file in the caller's checkout.
function importsVitestTest(file: string, code: string) {
  if (plainVitestImport(code)) return true;
  const ts = compiler();
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest);
  let suite = false;
  for (const stmt of tree.statements) {
    if (!ts.isImportDeclaration(stmt) || stmt.importClause?.isTypeOnly ||
        !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const name = stmt.moduleSpecifier.text;
    if (otherRunners.includes(name)) return false;
    const bindings = stmt.importClause?.namedBindings;
    if (name === "vitest" && bindings && ts.isNamedImports(bindings) &&
        bindings.elements.some(e => !e.isTypeOnly && testName((e.propertyName ?? e.name).text)))
      suite = true;
  }
  return suite;
}

export function directoryMatches(
  raw: string,
  project: string,
  changed: string[],
  tracked: Map<string, string>,
  sources?: ReturnType<typeof selectionIndex>["sources"],
) {
  const rules: Rule[] = JSON.parse(raw);
  if (!Array.isArray(rules) || !rules.length || rules.length > 256) return invalid();
  const matches: { rule: number; test: string; files: string[] }[] = [];
  const custom = new Set<string>();
  const folderTests = new Set<string>();
  for (const [index, r] of rules.entries()) {
    if (
      !r ||
      !safe(r.test) ||
      Object.keys(r).some((k) => !["test", "roots", "repoRoots", "repoFiles", "extensions", "excludeNameContains"].includes(k)) ||
      (r.roots === undefined && r.repoRoots === undefined &&
        (r.repoFiles === undefined || r.extensions !== undefined || r.excludeNameContains !== undefined)) ||
      (r.repoFiles !== undefined && !strings(r.repoFiles, safe)) ||
      (r.roots !== undefined && !strings(r.roots, safe)) ||
      (r.repoRoots !== undefined && !strings(r.repoRoots, safe)) ||
      (r.extensions !== undefined && !strings(r.extensions, (s) => /^\.[a-z0-9]+$/i.test(s))) ||
      (r.excludeNameContains !== undefined && !strings(r.excludeNameContains, (s) => !!s && !s.includes("/")))
    )
      return invalid();
    const test = path.posix.join(project, r.test);
    if (!tracked.has(test)) throw Error("Directory rule target not tracked at head: " + test);
    if (!/\.(test|spec)\.[cm]?[jt]sx?$/.test(r.test) && testFolderPath(r.test)) folderTests.add(test);
    else if (!/\.(test|spec)\.[cm]?[jt]sx?$/.test(r.test)) {
      if (!/_test\.[cm]?[jt]sx?$/.test(r.test)) return invalid();
      custom.add(test);
    }
    // Input paths only filter the repository diff. Never rebase a test target.
    const roots = [
      ...(r.roots ?? []).map((dir) => path.posix.join(project, dir) + "/"),
      ...(r.repoRoots ?? []).map((dir) => dir + "/"),
    ];
    // Explicit file inputs are additive. Filters apply only to scanned directories.
    const exact = new Set(r.repoFiles);
    const files = changed.filter((f) => {
      if (exact.has(f)) return true;
      return (
        roots.some((dir) => f.startsWith(dir)) &&
        (!r.extensions || r.extensions.some((ext) => f.endsWith(ext))) &&
        !r.excludeNameContains?.some((token) => path.posix.basename(f).includes(token))
      );
    });
    if (files.length) matches.push({ rule: index + 1, test, files: [...new Set(files)].sort() });
  }
  if (custom.size) {
    if (!sources) return invalid();
    const tests = [...custom];
    const blobs = sources(tests.map(test => tracked.get(test)!));
    for (const [i, test] of tests.entries())
      if (!importsVitestTest(test, blobs[i]))
        throw Error("Expected a named test or it import from Vitest without a competing runner in " + test);
  }
  checkFolderTests(folderTests, project, tracked, sources);
  return { sha256: createHash("sha256").update(raw).digest("hex"), matches };
}

export function addRules(
  repo: string,
  head: string,
  project: string,
  raw: string,
  changes: string[],
  plan: ReturnType<typeof fileImpact>,
  index = selectionIndex(repo),
) {
  const result = directoryMatches(raw, project, changes, index.files(head), index.sources);
  const tests = result.matches.map((m) => m.test);
  plan.paths = [...new Set([...plan.paths, ...tests])].sort();
  plan.eligible = [...new Set([...plan.eligible, ...tests.filter((t) => !plan.manual.includes(t))])].sort();
  return result;
}
