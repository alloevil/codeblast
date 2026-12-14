import path from "node:path";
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

export function directoryMatches(
  raw: string,
  project: string,
  changed: string[],
  tracked: Map<string, string>,
) {
  const rules: Rule[] = JSON.parse(raw);
  if (!Array.isArray(rules) || !rules.length || rules.length > 256) return invalid();
  const matches: { rule: number; test: string; files: string[] }[] = [];
  for (const [index, r] of rules.entries()) {
    if (
      !r ||
      !safe(r.test) ||
      !/\.(test|spec)\.[cm]?[jt]sx?$/.test(r.test) ||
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
  const result = directoryMatches(raw, project, changes, index.files(head));
  const tests = result.matches.map((m) => m.test);
  plan.paths = [...new Set([...plan.paths, ...tests])].sort();
  plan.eligible = [...new Set([...plan.eligible, ...tests.filter((t) => !plan.manual.includes(t))])].sort();
  return result;
}
