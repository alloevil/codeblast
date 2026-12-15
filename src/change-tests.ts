import type { Database } from "./db";
import { spawnSync } from "./proc.ts";
import { TEST_RE } from "./pr-silence.ts";

export function changedPaths(repo: string, base: string, head: string) {
  // A move is both a deletion (old consumers) and an addition (new consumers).
  const result = spawnSync(["git", "diff", "--name-only", "--no-renames", "-z", base, head, "--"], { cwd: repo });
  if (result.exitCode) throw new Error(result.stderr || "cannot enumerate changes");
  return result.stdout.split("\0").filter(Boolean);
}

const isTest = (path: string) => TEST_RE.test(path) || /(^|\/)test_[^/]*\.py$|_test\.py$|conftest\.py$/.test(path);

// Seed every node of each changed file, including file-level imports. UNION
// visits a node at most once per revision, independent of the PR display cap.
function reachable(db: Database, files: string[]) {
  const rows = db.prepare(`
    WITH RECURSIVE reach(id) AS (
      SELECT id FROM nodes WHERE file IN (SELECT value FROM json_each(?))
      UNION
      SELECT e.src FROM edges e JOIN reach ON e.dst = reach.id
      WHERE e.kind IN ('calls','imports','implements','extends','contains','tests')
    )
    SELECT DISTINCT file, kind = 'test' AS test FROM nodes JOIN reach USING(id)
  `).all(JSON.stringify(files)) as {file: string; test: number}[];
  const tests = new Set(rows.filter(r => r.test || isTest(r.file)).map(r => r.file));
  const seen = new Set(rows.map(r => r.file));
  const blind = new Set<string>();
  if (rows.length) {
    for (const row of db.prepare("SELECT file, line, reason FROM blind_spots WHERE reason NOT LIKE 'test-global%'").all() as
      {file: string; line: number; reason: string}[]) {
      if (seen.has(row.file)) blind.add(JSON.stringify(row));
      if (isTest(row.file) && /^(dynamic import|subprocess spawn)/.test(row.reason)) tests.add(row.file);
    }
  }
  return { tests, seen, blind };
}

export function changeTests(base: Database, head: Database, changes: string[]) {
  const before = reachable(base, changes);
  const after = reachable(head, changes);
  const exists = head.prepare("SELECT 1 FROM nodes WHERE src_file = ? LIMIT 1");
  const tests = new Set(after.tests);
  for (const file of before.tests) if (exists.get(file)) tests.add(file);
  const unindexed = changes.filter(f => !before.seen.has(f) && !after.seen.has(f) && !/\.(md|mdx|rst)$/i.test(f));
  return {
    paths: [...tests].sort(),
    blind: new Set([...before.blind, ...after.blind]).size,
    unindexed: unindexed.sort(),
  };
}
