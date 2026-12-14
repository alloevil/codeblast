import fs from "node:fs";
import path from "node:path";
import { gitText } from "./git-tree.ts";
import { spawnSync } from "./proc.ts";

// A shallow source can make Git ignore --shared. Retry only when the
// requested commit was left out of the disposable clone. Never fetch
// from the source's remote or change refs in the source checkout.
export function checkoutReplay(repo: string, tree: string, sha: string, checkout: () => void) {
  try {
    checkout();
  } catch (error) {
    if (
      !fs.existsSync(path.join(tree, ".git", "shallow")) ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) ||
      spawnSync(["git", "cat-file", "-e", sha + "^{commit}"], { cwd: tree }).exitCode === 0
    ) throw error;
    gitText(
      tree,
      "-c", "core.hooksPath=/dev/null",
      "-c", "protocol.allow=never",
      "-c", "protocol.file.allow=always",
      "fetch", "-q", "--no-tags", "--no-recurse-submodules", "--", path.resolve(repo), sha,
    );
    checkout();
  }
}
