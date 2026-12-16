import fs from "node:fs";

/** Stable traversal order across filesystems and JavaScript runtimes. */
export function readDirentsSorted(dir: string): fs.Dirent[] {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
}
