import { workflow } from "./ci-policy";
import { gitBlobs } from "./proc";

type Analysis = { entries: ReturnType<typeof workflow>; unreadable: string[] };

export function summarizeCI({ entries, unreadable }: Analysis) {
  const scope = unreadable.length ? "unknown"
    : !entries.length ? "no-direct-step"
    : entries.every(e => e.mode === "input") ? "reusable-input"
    : entries.some(e => e.event_hint === "pr-trigger") ? "pr-trigger"
    : entries.every(e => e.event_hint === "push-only") ? "push-only"
    : "unknown";
  return { scope, entries, unreadable };
}

// Cache parsed hints (never raw workflow text) by path and immutable Git object.
export function historicalCI(repo: string) {
  const cache = new Map<string, Analysis>();
  return (tracked: Map<string, string>) => {
    const entries: Analysis["entries"] = [], unreadable: string[] = [];
    for (const [file, id] of tracked) {
      if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) continue;
      const key = id + ":" + file;
      let analysis = cache.get(key);
      if (!analysis) {
        try {
          const [text] = gitBlobs(repo, [id], true);
          if (Buffer.byteLength(text) > 1024 * 1024) throw Error("Workflow exceeds size limit");
          analysis = { entries: workflow(file, text), unreadable: [] };
        } catch {
          analysis = { entries: [], unreadable: [file] };
        }
        cache.set(key, analysis);
      }
      entries.push(...analysis.entries);
      unreadable.push(...analysis.unreadable);
    }
    return summarizeCI({ entries, unreadable });
  };
}
