import { test, expect } from "bun:test";
import { inferDirectories } from "../src/auto-directories";
import { globHit } from "../src/scan-patterns";

const parse = (arg: string) =>
  inferDirectories(
    "web/test/foo.test.ts",
    `import { it } from "@effect/vitest";const modules=import.meta.glob(${arg}, {eager:true})`,
    "web",
  );
test("recursive and negative Vite globs are resolved relative to the suite", () => {
  const result = parse('["../src/**/*.ts","!../src/**/*.test.ts"]');
  expect(result.vitest).toBe(true);
  const p = result.scans[0].patterns!;
  expect(globHit("web/src/index.ts", p)).toBe(true);
  expect(globHit("web/src/sub/x.ts", p)).toBe(true);
  expect(globHit("web/src/sub/x.test.ts", p)).toBe(false);
  expect(globHit("web/src/sub/x.js", p)).toBe(false);
});
test("project-root glob, shallow wildcard and exact paths", () => {
  const p = parse('["/src/*.ts","../package.json"]').scans[0].patterns!;
  expect(globHit("web/src/x.ts", p)).toBe(true);
  expect(globHit("web/package.json", p)).toBe(true);
  expect(globHit("web/src/sub/x.ts", p)).toBe(false);
});
test("dynamic, unsupported and escaping patterns are visible", () => {
  const p = parse('[dynamic,"../../../x","./*.[jt]s"]').scans[0].patterns!;
  expect(p.partial).toBe(true);
  expect(p.include).toEqual([]);
  expect(inferDirectories("a.test.ts", 'other.glob("./*.ts")', ".").scans).toEqual([]);
});
const walk = (condition: string) =>
  inferDirectories(
    "a.test.ts",
    `
import { readdirSync } from "node:fs";
for (const name of readdirSync(dir)){
 const full=join(dir,name);
 if(statSync(full).isDirectory()) {visit(full)}
 else if(${condition}){acc.push(full)}
}`,
    ".",
  ).scans[0].filter;
test("only narrow supported collection predicates", () => {
  expect(walk('name.endsWith(".tsx") && !name.includes(".test.")')).toEqual({
    suffixes: [".tsx"],
    omit: ".test.",
  });
  expect(walk("/\\.tsx?$/.test(name)")?.suffixes).toEqual([".ts", ".tsx"]);
  expect(walk("name.endsWith(extension)")).toBeUndefined();
  expect(walk('name.endsWith(".ts") || fallback')).toBeUndefined();
});
test("Node globSync resolves cwd and bounded brace groups", () => {
  const r = inferDirectories(
    "app/test/check.test.ts",
    `import {globSync} from "node:fs";
 import {resolve} from "node:path";
 const repo=resolve(__dirname,"../..");
 globSync("app/{ui,lib}/**/*.{ts,tsx}",{cwd:repo});
 globSync("**/*.js",{cwd:dynamic});`,
    "app",
  );
  expect(r.scans[0].patterns!.include.length).toBe(4);
  expect(globHit("app/lib/a.ts", r.scans[0].patterns!)).toBe(true);
  expect(globHit("app/ui/sub/a.tsx", r.scans[0].patterns!)).toBe(true);
  expect(r.scans[1].patterns!.partial).toBe(true);
});

test("globby follows package-relative documentation patterns through a local helper", () => {
  const r = inferDirectories("packages/lib/tests/docs.test.ts", `
    import { test } from "vitest";
    import { globby as collect } from "globby";
    import { fileURLToPath } from "node:url";
    async function examples(patterns: string[]) {
      return collect(patterns, {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        dot: true, absolute: true, onlyFiles: true, unique: true
      });
    }
    examples(["README.md", "docs/**/*.md"]);
  `, "packages/lib");
  expect(r.scans).toHaveLength(1);
  const p = r.scans[0].patterns!;
  expect(p.include).toEqual(["packages/lib/README.md", "packages/lib/docs/**/*.md"]);
  expect(p.partial).toBe(true);
  expect(globHit("packages/lib/docs/README.md", p)).toBe(true);
  expect(globHit("packages/lib/docs/en/setup.md", p)).toBe(true);
  expect(globHit("packages/other/docs/en/setup.md", p)).toBe(false);
});

test("globby keeps unknown roots unresolved and never subtracts unsupported exclusions", () => {
  const r = inferDirectories("pkg/a.test.ts", `
    import { globbySync as scan } from "globby";
    scan(["fixtures/*.txt", "!fixtures/other.txt"]);
    scan("*.md", {cwd: dynamic});
    scan("*.md", {cwd: "docs", ...overrides});
    scan("*.md", {cwd: "../../outside"});
    function f(scan) { scan("fake"); }
  `, "pkg");
  expect(r.scans.map(s => s.patterns?.include)).toEqual([["pkg/fixtures/*.txt"], [], [], []]);
  expect(globHit("pkg/fixtures/other.txt", r.scans[0].patterns!)).toBe(true);
});
