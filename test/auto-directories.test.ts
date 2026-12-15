import { expect, test } from "bun:test";
import { addAuto, directoryContribution, inferDirectories } from "../src/auto-directories";

const scan = (source: string) => inferDirectories("web/tests/case.test.ts", source, "web");
const imports = `import { readdirSync as list } from "node:fs";
import {join, dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {test} from "vitest";`;
test("resolves recursive walkers with constant roots and nested calls", () => {
  const result = scan(
    imports +
      `
    const folder=dirname(fileURLToPath(import.meta.url));
    const roots=["docs","ui"] as const;
    const walk=(dir:string)=>{for(const entry of list(dir)) walk(join(dir,entry))};
    for(const root of roots) walk(join(folder,"..",root));`,
  );
  expect(result.scans[0].roots).toEqual(["web/docs", "web/ui"]);
  expect(result.vitest).toBe(true);
});
test("distinguishes nested symbols and ignores fake fs methods", () => {
  const result = scan(
    imports +
      `
    const name="docs"; {const name="assets"; list(name)}; list(name);
    function fake(list){list("bogus")}; mock.readdirSync("bogus");`,
  );
  expect(result.scans.map((s) => s.roots)).toEqual([["web/assets"], ["web/docs"]]);
});
test("unknown, outside, root and cyclic directories stay unresolved", () => {
  const result = scan(
    imports +
      `
    const a=b; const b=a; list(a); list(user); list("../../x"); list(process.cwd());`,
  );
  expect(result.scans.map((s) => s.roots)).toEqual([[], [], [], []]);
});
test("namespace imports, promises and test-local URLs", () => {
  const result = scan(`import * as fs from "fs/promises"; import test from "node:test";
    fs.readdir(new URL("../../shared/", import.meta.url))`);
  expect(result.scans[0].roots).toEqual(["shared"]);
  expect(result.vitest).toBe(false);
});

test("counts only remaining directory readers, once per test and input", () => {
  const result = directoryContribution([
    { test: "shared", files: ["b", "b"] },
    { test: "shared", files: ["a", "b"] },
    { test: "solo", files: ["b"] },
    { test: "solo", files: ["b"] },
    { test: "other", files: ["a"] },
    { test: "covered", files: ["c"] },
    { test: "manual", files: ["c"] },
    { test: "empty", files: [] },
  ], ["solo", "shared", "other", "empty"], new Set(["other"]));
  expect(result).toEqual({
    only_remaining: ["shared", "solo"],
    by_file: [{ file: "b", tests: 2, exclusive: 1 }, { file: "a", tests: 1, exclusive: 0 }],
  });
});

test("follows literal array callbacks, including aliases and spread roots", () => {
  const result = scan(imports + `
    const publicDir = join(process.cwd(), "app", "(public)");
    const shared = ["tools", "home"] as const;
    const roots = [publicDir, ...shared];
    function walk(dir: string) { list(dir); walk(join(dir, "sub")); }
    roots.flatMap((root) => walk(root));
    ["posts", "pages"].forEach(function (kind) { list(join("content", kind)); });
    shared.map(dir => list(dir));
  `);
  expect(result.scans.map(s => s.roots)).toEqual([
    ["web/app/(public)", "web/app/(public)/sub", "web/home", "web/home/sub", "web/tools", "web/tools/sub"],
    ["web/content/pages", "web/content/posts"],
    ["web/home", "web/tools"],
  ]);
});

test("uses a literal array position and defaults only on omitted arguments", () => {
  const result = scan(imports + `
    const roots = ["src", "assets"] as const;
    const alias = roots;
    function walk(dir = "docs") { list(dir); }
    walk(alias[0]!); walk();
    function explicit(dir = "ignored") { list(dir); }
    explicit(roots[1]);
  `);
  expect(result.scans.map(s => s.roots)).toEqual([["web/docs", "web/src"], ["web/assets"]]);
});

test("keeps array scopes local and ignores ambiguous indexes and callback positions", () => {
  const result = scan(imports + `
    const roots = ["elsewhere"];
    { const roots = ["here"]; roots.flatMap(dir => list(dir)); }
    roots.map((dir, index) => list(index));
    roots.filter(dir => list(dir));
    const cycle = [...cycle]; cycle.flatMap(dir => list(dir));
    const other = getRoots(); other.map(dir => list(dir));
    list(roots[i]); list([...unknown, "wrong"][0]); list(roots[9]);
    let mutable = ["unknown"]; mutable.forEach(dir => list(dir));
  `);
  expect(result.scans.map(s => s.roots)).toEqual([["web/here"], [], [], [], [], [], [], [], []]);
});

test("array expansion never displaces a previously resolved root at the value limit", () => {
  const many = JSON.stringify(Array.from({ length: 65 }, (_, i) => "item" + i));
  const result = scan(imports + `
    function walk(dir: string) { list(dir); }
    ${many}.flatMap(root => walk(root));
    walk("existing");
  `);
  expect(result.scans[0].roots).toContain("web/existing");
  expect(result.scans[0].roots).toContain("web/item0");
});

const helper = (dir: string) => `
  import { resolve as at } from "node:path";
  export const repo = at(import.meta.dirname, "../..", "${dir}");`;
function imported(head: string, base = head, extra = "", ambiguous = false) {
  const test = "web/tests/check.test.ts";
  const sources = new Map([
    ["test", imports + `
      import { repo as root } from "./helpers/root";
      const dirs = ["docs", "ideas"];
      for (const d of dirs) list(join(root, d));
      ${extra}`],
    ["base", base], ["head", head],
  ]);
  const index = {
    files(sha: string) {
      const files = new Map([[test, "test"]]);
      if (sources.get(sha)) files.set("web/tests/helpers/root.ts", head === base ? "head" : sha);
      if (ambiguous) files.set("web/tests/helpers/root.js", "head");
      return files;
    },
    sources(ids: string[]) { return ids.map(id => sources.get(id)!); },
  };
  return addAuto(".", "web", "base", "head", ["web/old/ideas/gone.md", "web/new/docs/file.md"],
    { paths: [], eligible: [], manual: [], evidence: [] }, false, index);
}

test("directory scans follow named roots in tracked helpers and preserve deleted inputs", () => {
  const result = imported(helper("new"), helper("old"));
  expect(result.forced).toEqual(["web/tests/check.test.ts"]);
  expect(result.evidence.map(e => [e.revision, e.files, e.eligible])).toEqual([
    ["head", ["web/new/docs/file.md"], true], ["base", ["web/old/ideas/gone.md"], true],
  ]);
  expect(imported("", helper("old")).evidence[1].files).toEqual(["web/old/ideas/gone.md"]);
  expect(imported(helper("new")).evidence).toHaveLength(1);
});

test("helper resolution respects shadowing, boundaries, type-only imports and ambiguity", () => {
  const valid = helper("new");
  const extra = `function shadow(root: string) { list(join(root, "private")); }`;
  expect(imported(valid, valid, extra).evidence[1].roots).toEqual([]);
  expect(imported(valid, valid, "", true).forced).toEqual([]);
  for (const code of [valid.replace("node:path", "custom"), valid.replace("const", "let"),
    valid.replace("export", ""), valid.replace("import", "import type"),
    valid.replace('"new"', "getDir()"), helper("../../outside"), 'export {repo} from "./other"']) {
    expect(imported(code).evidence[0].roots).toEqual([]);
  }
});

const loader = [
  'import { readFileSync as read } from "node:fs";',
  'export function load<T>(name: string) {',
  '  return JSON.parse(read(new URL(`../../fixtures/${name}`, import.meta.url), "utf8")) as T;',
  '}',
].join("\n");
const caller = [
  'import {test} from "vitest";',
  'import {load as input} from "../fixtures.js";',
  "test('reader', () => input<string>('parse.json'));",
].join("\n");
const suite = "ts/tests/sub/parser.test.ts", asset = "fixtures/parse.json", helperFile = "ts/tests/fixtures.ts";

function fixturePlan(code = caller, source = loader, previous = source, deleted = false, file = asset) {
  const index = {
    files(sha: string) {
      const files = new Map([[suite, "test"], [helperFile, source === previous ? "head" : sha]]);
      if (!deleted || sha === "base") files.set(file, "data");
      files.set("other/parse.json", "other");
      return files;
    },
    sources(ids: string[]) {
      return ids.map(id => id === "test" ? code : id === "head" ? source : previous);
    },
  };
  const plan = { paths: [] as string[], eligible: [] as string[], manual: [] as string[], evidence: [] };
  const inferred = addAuto(".", "ts", "base", "head", [file, "other/parse.json"], plan, true, index);
  return { ...plan, ...inferred };
}

test("an imported reader resolves the exact URL relative to its helper across project boundaries", () => {
  const result = fixturePlan();
  expect(result.eligible).toEqual([suite]);
  expect(result.evidence).toHaveLength(1);
  expect(result.evidence[0]).toMatchObject({
    test: suite, line: 3, files: [asset], revision: "head",
    fixture: { helper: helperFile, line: 3, file: asset },
  });
  expect(fixturePlan(caller.replace("../fixtures.js", "../fixtures")).forced).toEqual([suite]);
  expect(fixturePlan(caller + '\nimport "node:test"').manual).toEqual([suite]);
});

test("unchanged callers keep base evidence across helper changes and asset deletions", () => {
  for (const result of [fixturePlan(caller, "", loader), fixturePlan(caller, loader, loader, true)]) {
    expect(result.forced).toEqual([suite]);
    expect(result.evidence[0].revision).toBe("base");
  }
});

test("ambiguous or dynamic fixture inputs do not imply file reads", () => {
  for (const code of [
    caller.replace("import {load", "import type {load"),
    caller.replace("() =>", "(input) =>"),
    caller.replace("'parse.json'", "name"),
    caller.replace("parse.json", "../parse.json"),
    caller.replace("../fixtures.js", "fixtures"),
  ]) expect(fixturePlan(code).forced).toEqual([]);
  for (const code of [
    loader.replace("node:fs", "other"), loader.replace("export ", ""),
    loader.replace("return", "const URL = custom; return"),
    loader.replace("return", "const read = custom; return"),
    loader.replace("return", "const nested = (name: string) =>"),
    loader.replace("../../fixtures", "../../../fixtures"),
    loader.replace("fixtures/", "fixtures/#"), loader.replace("import.meta.url", "other"),
  ]) expect(fixturePlan(caller, code).forced).toEqual([]);
});

test("fixture prefilter defers escaped basenames and identifiers to the parser", () => {
  for (const literal of [
    '"parse\\x2ejson"', "'\\x70arse.json'", "'par\\u{73}e.json'", "\x60parse\\x2ejson\x60",
    "/* which file? */ 'parse.json'", "'pa\\\nrse.json'",
  ]) {
    const result = fixturePlan(caller.replace("'parse.json'", literal));
    expect(result.eligible).toEqual([suite]);
    expect(result.evidence[0].files).toEqual([asset]);
  }
  expect(fixturePlan(caller, loader.replace("readFile", "re\\u0061dFile")).forced).toEqual([suite]);
  const emoji = caller.replace("parse.json", "\\u{1F33F}.json");
  expect(fixturePlan(emoji, loader, loader, false, "fixtures/🌿.json").forced).toEqual([suite]);
  for (const name of ["it's.json", "🌿.json", 'say"hi.json']) {
    const code = caller.replace("'parse.json'", JSON.stringify(name));
    expect(fixturePlan(code, loader, loader, false, "fixtures/" + name).forced).toEqual([suite]);
  }
});

test("escaped paths, dynamic names and unrelated literals cannot select a fixture", () => {
  for (const literal of ["'..\\x2fparse.json'", "'parse\\x23json'", "'other\\x2ejson'", "name", "'parse' + '.json'"]) {
    const code = caller.replace("'parse.json'", literal);
    expect(fixturePlan(code).forced).toEqual([]);
  }
});

test("ESM directory scans anchor local joins at the test module", () => {
  const result = scan(imports + `
    const here = import.meta.dirname;
    list(join(import.meta.dirname, "fixtures"), {recursive:true});
    list(join(here, "..", "cases"));
    list(join(other.import.meta.dirname, "fixtures"));
    list(join(here, name));
    list(join(here, "../../../outside"));`);
  expect(result.scans.map(s => s.roots)).toEqual([
    ["web/tests/fixtures"], ["web/cases"], [], [], [],
  ]);
});
