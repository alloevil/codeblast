import { trackedFiles } from "./git-tree.ts";
import { gitBlobs } from "./proc.ts";

// Keep at most two resolved trees, including during a first-parent walk. Never cache mutable
// refs across commands or retain the trees of an entire history walk.
export function selectionIndex(repo: string, maxBytes = 32 * 1024 * 1024) {
  const trees = new Map<string, Map<string, string>>();
  const cache = new Map<string, string>();
  let used = 0;
  function files(sha: string) {
    let files = trees.get(sha);
    if (!files) {
      files = trackedFiles(repo, sha);
      if (trees.size === 2) trees.delete(trees.keys().next().value!);
      trees.set(sha, files);
    }
    return files;
  }

  // Share only the permissively decoded test and helper sources. Projection
  // checks must continue to decode their own input with fatal UTF-8 errors.
  function sources(ids: string[]) {
    const missing = [...new Set(ids.filter((id) => !cache.has(id)))];
    const fetched = gitBlobs(repo, missing);
    const batch = new Map<string, string>();
    for (const [i, id] of missing.entries()) {
      const code = fetched[i];
      const cost = 2 * code.length + 128;
      if (used + cost <= maxBytes) {
        cache.set(id, code);
        used += cost;
      } else batch.set(id, code);
    }
    return ids.map((id) => cache.get(id) ?? batch.get(id)!);
  }
  return { files, sources };
}
