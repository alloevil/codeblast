import type { Run } from "./audit-result";

type Key = { base: string; head: string; test: string };
type Summary = Run & { version: string };

// Each doctor invocation has one repository, project and runner configuration.
// Keep only completed native selections. Never cache target-specific executions.
export function selectionMemo() {
  const completed = new Map<string, { source: string; summary: Summary }>();
  const key = (t: Key) => t.base + ":" + t.head;
  return {
    lookup(t: Key) {
      const hit = completed.get(key(t));
      return hit && { ...hit.summary, reused_from: hit.source };
    },
    remember(t: Key, summary: Summary, active: string[]) {
      if (summary.exit || summary.failed.length || summary.skipped || !summary.passed ||
          !summary.files.length || active.length !== summary.files.length) return;
      completed.set(key(t), { source: t.test, summary });
    },
  };
}
