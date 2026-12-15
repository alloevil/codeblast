type FileRef = { file: string };
type Evidence = {
  reads: FileRef[];
  direct: FileRef[];
  directories: { files: string[]; filter_candidates: string[] }[];
};

// Rank within an evidence class and revision. Never discard a broad match.
export function priority(c: Evidence, references: FileRef[]) {
  const kind: "observed" | "direct" | "directory" = c.reads.length ? "observed" : c.direct.length ? "direct" : "directory";
  const files = kind === "directory"
    ? c.directories.flatMap(d => d.files.filter(f => !d.filter_candidates.includes(f)))
    : (kind === "observed" ? c.reads : c.direct).map(r => r.file);
  const hits = new Set(files);
  const external = [...hits].filter(f => !/\.[cm]?[jt]sx?$/i.test(f)).length;
  const total = kind === "direct" ? new Set([...references.map(r => r.file), ...hits]).size : hits.size;
  return { kind, external, hits: hits.size, total } as const;
}

type Choice = { age: number; priority: ReturnType<typeof priority> };
export function byPriority(a: Choice, b: Choice) {
  const x = a.priority, y = b.priority;
  const order = { observed: 0, direct: 1, directory: 2 };
  return order[x.kind] - order[y.kind] || a.age - b.age ||
    Number(y.external > 0) - Number(x.external > 0) ||
    y.hits * x.total - x.hits * y.total || y.hits - x.hits;
}

export function replayBudget(seconds: number, now = () => performance.now()) {
  const deadline = now() + seconds * 1000;
  return {
    exhausted: () => now() >= deadline,
    remainingMs: (timeout: number) => Math.max(0, Math.min(timeout * 1000, deadline - now())),
  };
}
