import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { discover } from "../src/audit-discover";

function fixture(check: (repo: string, write: (file: string, code: string) => void, tree: () => string) => void) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "discovery-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args],
    { cwd: repo, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    check(repo, (file, code) => {
      const target = path.join(repo, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, code);
    }, () => {
      git("add", ".");
      return git("write-tree");
    });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

test("discovery keeps Git order, duplicates, escaped identifiers and per-path snapshot roots across batches", () => {
  fixture((repo, write, tree) => {
    for (let i = 0; i < 63; i++) write("a" + i + ".test.ts", "void 0");
    write("b.test.ts", String.raw`\u0072eadFileSync("one"); readFile("two");`);
    write("c.test.ts", String.raw`readFile("two"); o.\u{6d}atchSnapshot();`);
    write("one", "");
    write("two", "");
    write("__snapshots__/c.test.ts.snap", "");
    for (const dir of ["d", "e"]) {
      write(dir + "/x.spec.js", 'x.toMatchFileSnapshot("./data")');
      write(dir + "/data", "");
    }
    write("f.test.ts", "x.toThrowErrorMatchingSnapshot()");
    write("__snapshots__/f.test.ts.snap", "");
    const ref = tree();
    write("b.test.ts", "throw Error()");
    const all = discover(repo, ref, 30);
    expect(all.map(r => r.file)).toEqual(["one", "two", "__snapshots__/c.test.ts.snap",
      "d/data", "e/data", "__snapshots__/f.test.ts.snap"]);
    expect(all[1].source).toBe("b.test.ts");
    expect(discover(repo, ref, 2)).toEqual(all.slice(0, 2));
  });
});

test("an oversized later source fails only when discovery needs to reach it", () => {
  fixture((repo, write, tree) => {
    write("a.test.ts", 'readFile("data")');
    write("data", "");
    write("z.test.ts", " ".repeat(9 * 1024 * 1024));
    const ref = tree();
    expect(discover(repo, ref, 1).map(r => r.file)).toEqual(["data"]);
    expect(() => discover(repo, ref, 2)).toThrow("discovery size limit");
  });
});
