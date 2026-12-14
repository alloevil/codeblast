import { defaultSnapshot, scanReader, trackedFiles, type Candidate } from "./audit-discover.ts";
import { posix as path } from "node:path";
import { gitBlobs } from "./proc.ts";
import type { selectionIndex } from "./selection-index";
import { changedPaths } from "./change-tests.ts";

import { gitText } from "./git-tree.ts";
export { gitText, revision } from "./git-tree.ts";

type Reader = { refs: Candidate[]; vitest: boolean };
type Snapshot = { tracked: Map<string, string>; readers: Map<string, Reader> };
export function fileIndex(
  repo: string, project = ".", index?: ReturnType<typeof selectionIndex>,
  needsReader?: (source: string, code: string) => boolean,
) {
  const cache = new Map<string, Reader>();
  const prefix = project === "." ? "" : project + "/";
  return (sha: string): Snapshot => {
    const tracked = index ? index.files(sha) : trackedFiles(repo, sha),
      readers = new Map<string, Reader>();
    const files = [...tracked].filter(
      ([f]) =>
        f.startsWith(prefix) &&
        !/(^|\/)node_modules\//.test(f) &&
        /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\/.*\.[cm]?[jt]sx?$)/.test(f),
    );
    const pending = files.filter(([f, id]) => !cache.has(id + ":" + f));
    for (let i = 0; i < pending.length; i += 64) {
      const group = pending.slice(i, i + 64);
      const ids = group.map(([, id]) => id);
      const blobs = index ? index.sources(ids) : gitBlobs(repo, ids);
      for (const [j, [f, id]] of group.entries()) {
        const code = blobs[j];
        const parse = /readFile|toMatchFileSnapshot|\\u|[mM]atchSnapshot|toThrowErrorMatchingSnapshot/.test(code) &&
          (!needsReader || needsReader(f, code));
        const reader = parse ? scanReader(f, code, project) : { refs: [], vitest: false };
        cache.set(id + ":" + f, reader);
      }
    }
    for (const [f, id] of files) readers.set(f, cache.get(id + ":" + f)!);
    return { tracked, readers };
  };
}

export function matchAssets(before: Snapshot, after: Snapshot, files: string[]) {
  const changed = new Set(files);
  const evidence = [] as (Candidate & { revision: "base" | "head" })[];
  const touched = new Set<string>();
  const tests = new Set<string>();
  for (const [revision, snap] of [
    ["head", after],
    ["base", before],
  ] as const) {
    for (const [source, reader] of snap.readers) {
      if (!after.readers.has(source)) continue;
      for (const ref of reader.refs) {
        if (!changed.has(ref.file) || !snap.tracked.has(ref.file)) continue;
        const key = JSON.stringify([ref.file, source, ref.line, ref.kind]);
        if (touched.has(key)) continue;
        touched.add(key);
        tests.add(source);
        evidence.push({ ...ref, revision });
      }
    }
  }
  const paths = [...tests].sort();
  const eligible = paths.filter((f) => {
    const r = after.readers.get(f)!;
    return r.vitest && !r.refs.some((x) => x.other_runner) && /\.(test|spec)\.[cm]?[jt]sx?$/.test(f);
  });
  return { paths, eligible, manual: paths.filter((f) => !eligible.includes(f)), evidence };
}

// Only rule out plain literal file snapshots when even their basename
// is absent from the diff. Unknown syntax, comments and escapes fall back
// to scanReader. Never use these text matches as evidence for selection.
function mayRead(code: string, names: Set<string>) {
  if (code.includes("readFile")) return true;
  // The supported method names are ASCII. Keep ambiguous escapes and
  // escaped ASCII, but avoid parsing unrelated Unicode samples in tests.
  for (const m of code.matchAll(/\\u(?:([\da-fA-F]{4})|\{([\da-fA-F]{1,6})\})?/g)) {
    const hex = m[1] ?? m[2];
    if (!hex || parseInt(hex, 16) < 128) return true;
  }
  for (const m of code.matchAll(/toMatchFileSnapshot/g)) {
    const rest = code.slice(m.index + m[0].length);
    const literal = /^\s*\(\s*(["'])([.\w/-]+)\1/.exec(rest);
    if (!literal) return true;
    const name = path.basename(literal[2]);
    if (!name || name === "." || name === ".." || names.has(name)) return true;
  }
  return false;
}

export function fileImpact(repo: string, base: string, head: string, files: string[], project = ".", index?: ReturnType<typeof selectionIndex>) {
  // Only prune within a single comparison. A changed suite's new runner
  // can affect eligibility for a read that exists solely at base.
  const changed = new Set(files);
  const names = new Set(files.map(f => path.basename(f)));
  let before: Snapshot | undefined;
  const read = fileIndex(repo, project, index, index && ((source, code) =>
    !!before?.readers.get(source)?.refs.some(ref => changed.has(ref.file)) ||
    changed.has(defaultSnapshot(source)) || mayRead(code, names)
  ));
  before = read(base);
  return matchAssets(before, read(head), files);
}
export function history(repo: string, head: string, count: number, project: string) {
  const commits = gitText(repo, "rev-list", "--first-parent", "--max-count=" + (count + 1), head).split("\n");
  if (commits.length < 2) throw Error("Need at least two commits");
  const read = fileIndex(repo, project),
    pairs = [];
  let after = read(commits[0]);
  for (let i = 1; i < commits.length; i++) {
    const base = commits[i],
      tip = commits[i - 1],
      before = read(base);
    const files = changedPaths(repo, base, tip);
    const result = matchAssets(before, after, files);
    pairs.push({
      base,
      head: tip,
      changed_count: files.length,
      ...result,
      unchanged_tests: result.paths.filter((f) => !files.includes(f)),
    });
    after = before;
  }
  return {
    project,
    requested: count,
    compared: pairs.length,
    matched: pairs.filter((p) => p.paths.length).length,
    pairs,
  };
}
