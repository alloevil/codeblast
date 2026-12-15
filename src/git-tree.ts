import { spawnSync } from "./proc.ts";

export function gitText(repo: string, ...args: string[]) {
  const r = spawnSync(["git", ...args], { cwd: repo });
  if (r.exitCode) throw Error("Git " + args[0] + " failed. Check the ref and available history.");
  return r.stdout.trim();
}
export const revision = (repo: string, ref: string) =>
  gitText(repo, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}");

export function trackedFiles(repo: string, base: string) {
  const list = spawnSync(["git", "ls-tree", "-rz", "--full-tree", base], { cwd: repo });
  if (list.exitCode) throw new Error("cannot read Git tree");
  const tracked = new Map<string, string>();
  for (const row of list.stdout.split("\0")) {
    const match = /^(?:100644|100755) blob ([a-f0-9]+)\t(.+)$/s.exec(row);
    if (match) tracked.set(match[2], match[1]);
  }
  return tracked;
}
