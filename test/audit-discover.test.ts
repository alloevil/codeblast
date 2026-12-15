import { test, expect } from "bun:test";
import { references } from "../src/audit-discover";
test("snapshots resolve against the test and literal reads against the repo", () => {
  const refs = references(
    "tests/a.test.ts",
    [
      '// readFileSync("ignored")',
      'await expect(value).toMatchFileSnapshot("./__snapshots__/a.json5");',
      'const text = fs.readFileSync("data/file with spaces.txt", "utf8");',
      "readFile(`fixture.json`);",
    ].join("\n"),
  );
  expect(refs).toEqual([
    { file: "tests/__snapshots__/a.json5", source: "tests/a.test.ts", line: 2, kind: "snapshot" },
    { file: "data/file with spaces.txt", source: "tests/a.test.ts", line: 3, kind: "file-read" },
    { file: "fixture.json", source: "tests/a.test.ts", line: 4, kind: "file-read" },
  ]);
});
test("computed names, outside paths, absolute paths and self references are ignored", () => {
  expect(
    references(
      "tests/b.test.ts",
      [
        "readFileSync(path.join(root, name));",
        'readFileSync("/outside");',
        'readFileSync("../outside");',
        'readFileSync("tests/b.test.ts");',
        'expect(x).toMatchFileSnapshot("../../outside");',
        "expect(x).toMatchFileSnapshot(`data/${name}`);",
      ].join("\n"),
    ),
  ).toEqual([]);
});
test("test-local URL and dirname references are relative to the test file", () => {
  const refs = references(
    "src/a.test.ts",
    `
    readFileSync(new URL('./file.txt', import.meta.url));
    fs.readFile(path.join(__dirname, '../data/a.txt'));
    readFile(resolve(__dirname, 'b.txt'));
    readFile(new URL('https://example.org', import.meta.url));
    readFile(path.join(__dirname, 'nested', name));
    readFile(new URL('../secret', other));
    readFile(new URL('./bad%20name', import.meta.url));
  `,
  );
  expect(refs.map((x) => x.file)).toEqual(["src/file.txt", "data/a.txt", "src/b.txt"]);
});
test("alternate test runner imports are evidence, not exclusions", () => {
  const refs = references("a.test.ts", 'import { it } from "node:test";\nreadFileSync("data.txt")');
  expect(refs[0].other_runner).toEqual({ module: "node:test", line: 1 });
  expect(
    references("a.test.ts", '// import "node:test"\nreadFileSync("data.txt")')[0].other_runner,
  ).toBeUndefined();
});
test("literal dirname paths compose all segments from the suite directory", () => {
  const refs = references(
    "frontend/src/styles/a.test.ts",
    [
      "readFileSync(",
      '  join(__dirname, "..", "..", "index.html"), "utf-8");',
      'fs.readFile(path.resolve(__dirname, "..", "fixtures", "item.json"));',
      'readFile(resolve(__dirname, "a", "../b", `file.txt`));',
    ].join("\n"),
    "frontend",
  );
  expect(refs.map(({ file, line }) => [file, line])).toEqual([
    ["frontend/index.html", 2],
    ["frontend/src/fixtures/item.json", 3],
    ["frontend/src/styles/b/file.txt", 4],
  ]);
});
test("do not fold a prefix when any path component is unsupported", () => {
  const refs = references(
    "ui/test/a.test.ts",
    [
      'readFileSync(join(__dirname, "../file", dynamic));',
      'readFileSync(resolve(__dirname, "a", "/absolute"));',
      'readFileSync(path.join(__dirname, "..", "..", "..", "outside"));',
      'readFileSync(join(__dirname, "a", "C:/root"));',
      'readFileSync(resolve(__dirname, "a", "..\\\\b"));',
      'readFileSync(join(__dirname, "a", ...parts));',
    ].join("\n"),
  );
  expect(refs).toEqual([]);
});

test("project cwd, local constants and chained roots use the reader line", () => {
  const refs = references("web/test/a.test.ts", [
    'const root = path.resolve(__dirname, "..");',
    'const dir = join(root, "data");',
    'function f() {',
    '  const css = join(process.cwd(), "styles.css");',
    '  readFileSync(css);',
    '  readFileSync(join(dir, "a.json"));',
    '  readFile(resolve(process.cwd(), "src", "b.py"));',
    '}',
  ].join("\n"), "web");
  expect(refs.map(r => [r.file, r.line])).toEqual([
    ["web/styles.css", 5], ["web/data/a.json", 6], ["web/src/b.py", 7],
  ]);
});
test("dynamic, shadowed, mutable and out-of-repo paths stay unresolved", () => {
  expect(references("a.test.ts", [
    'const root = join(process.cwd(), "src");',
    'function f(root) { readFile(join(root, "bad")); }',
    '{ const root = unknown(); readFile(join(root, "bad")); }',
    'let mutable = join(process.cwd(), "bad"); readFile(mutable);',
    'readFile(join(process.cwd(), "..", "outside"));',
    'readFile(join(root, name));',
    'readFile(join(process.cwd(), "/absolute"));',
  ].join("\n"))).toEqual([]);
});

test("standard snapshot matchers share a suite-local path and keep the first line", () => {
  const source = "pkg/__tests__/tab view.test.tsx";
  for (const method of ["toMatchSnapshot", "matchSnapshot", "toThrowErrorMatchingSnapshot"]) {
    const code = `// expect(x).toMatchSnapshot()
expect(a)
  .${method}("a label, not a filename")
expect(b).toMatchSnapshot()`;
    expect(references(source, code, "pkg")).toEqual([
      { source, file: "pkg/__tests__/__snapshots__/tab view.test.tsx.snap", line: 3, kind: "snapshot" },
    ]);
  }
});

test("inline matchers and strings never imply an external snapshot", () => {
  expect(references("a.test.ts", `
    expect(a).toMatchInlineSnapshot("a");
    expect(b).toThrowErrorMatchingInlineSnapshot();
    matchSnapshot("plain function");
    const example = "expect(x).toMatchSnapshot()";
    expect(c).toMatchFileSnapshot(dynamicPath);
  `)).toEqual([]);
});

test("conventional snapshots retain competing runner evidence", () => {
  const [ref] = references("a.spec.mts", 'import { expect } from "@jest/globals";\nexpect(x).toMatchSnapshot();');
  expect(ref.file).toBe("__snapshots__/a.spec.mts.snap");
  expect(ref.other_runner).toEqual({ module: "@jest/globals", line: 1 });
});

test("ESM file reads resolve relative to the reader, including const roots", () => {
  const refs = references("web/src/tests/readme.spec.ts", [
    'const here = import.meta.dirname;',
    'const fixture = join(here, "data", "x.txt");',
    'fs.readFileSync(path.resolve(import.meta.dirname, "../../README.md"), "utf8");',
    'readFile(fixture);',
    'readFile(join(import.meta.url, "no"));',
    'readFile(join(obj.import.meta.dirname, "no"));',
    'readFile(join(here, dynamic));',
    'readFile(resolve(here, "../../../../outside"));',
    'function run(here) { readFile(join(here, "shadowed")); }',
    'readFile(here);',
  ].join("\n"), "web");
  expect(refs.map(r => [r.file, r.line])).toEqual([
    ["web/README.md", 3], ["web/src/tests/data/x.txt", 4],
  ]);
});

const helper = [
  'import {readFileSync as load} from "node:fs";',
  'import {resolve as at} from "node:path";',
  'const read = (p: string) => load(at(process.cwd(), p), "utf8");',
].join("\n");

test("local file readers use the bound helper and the caller's line", () => {
  const code = [helper, 'read("src/app.rs");',
    'function nested() { read(`../shared/x.txt`); }',
    'function shadow(read) { read("wrong"); }',
    'read(dynamic); read("/abs"); read("../../escape"); read("C:/outside");',
    'read("bad\\\\name"); read(""); read("a", "b"); read(`src/${id}`);',
    'import {test} from "bun:test";',
  ].join("\n");
  const refs = references("app/tests/check.test.ts", code, "app");
  expect(refs.map(r => [r.file, r.line, r.other_runner?.module])).toEqual([
    ["app/src/app.rs", 4, "bun:test"], ["shared/x.txt", 5, "bun:test"],
  ]);
});

test("unsupported or unrelated local readers do not establish file reads", () => {
  for (const code of [
    helper.replace("node:fs", "./fs"), helper.replace("node:path", "./path"),
    helper.replace("const read", "let read"), helper.replace("(), p", "(), other"),
    helper.replace("(), p", "(), p + suffix"), helper.replace("resolve", "relative"),
    helper.replace("import {read", "import type {read"),
    "const process = other;\n" + helper, helper.replace("cwd()", "cwd(1)"),
    helper.replace("p: string", "...p: string[]"),
  ]) expect(references("check.test.ts", code + '\nread("data.txt");')).toEqual([]);
  expect(references("check.test.ts", 'read("early");\n' + helper)).toEqual([]);
});

test("ESM URL aliases and converted paths are relative to the reader", () => {
  const refs = references("web/site/a.test.ts", [
    'const target = new URL("./controls.ts", import.meta.url);',
    'const here = dirname(fileURLToPath(import.meta.url));',
    'const root = path.dirname(here);',
    'const shared = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "data");',
    'readFileSync(target);',
    'readFile(fileURLToPath(target));',
    'readFileSync(join(here, "zip.test.ts"));',
    'readFile(path.join(root, "package.json"));',
    'readFileSync(join(shared, "a.txt"));',
  ].join("\n"), "web");
  expect(refs.map(r => [r.file, r.line])).toEqual([
    ["web/site/controls.ts", 5], ["web/site/controls.ts", 6],
    ["web/site/zip.test.ts", 7], ["web/package.json", 8], ["web/data/a.txt", 9],
  ]);
});

test("URL conversion rejects ambiguous paths and invalid path operations", () => {
  expect(references("pkg/a.test.ts", [
    'const href = new URL("./x.txt", import.meta.url);',
    'function f(href) { readFile(href); }',
    'let file = href; readFile(file);',
    'readFile(join(href, "wrong"));',
    'readFile(fileURLToPath(new URL("../x%20y", import.meta.url)));',
    'readFile(fileURLToPath(new URL("../x?q", import.meta.url)));',
    'readFile(fileURLToPath(new URL("/abs", import.meta.url)));',
    'readFile(fileURLToPath(new URL("../ok", other)));',
    'readFile(fileURLToPath(new URL("../../escape", import.meta.url)));',
    'readFile(fileURLToPath(href, options));',
    'readFile(join(dirname(fileURLToPath(import.meta.url)), dynamic));',
    'readFile(join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), "outside"));',
    'readFile(fileURLToPath(import.meta.url));',
  ].join("\n"))).toEqual([]);
});

test("an unsupported outer URL does not suppress a nested file read", () => {
  const refs = references("src/a.test.ts",
    'readFile(new URL(readFileSync("input.txt", "utf8"), import.meta.url))');
  expect(refs.map(r => r.file)).toEqual(["input.txt"]);
});

test("a table-driven reader can close over a URL unless the loop shadows it", () => {
  const refs = references("site/a.test.ts", [
    'const subject = new URL("./a.ts", import.meta.url);',
    'for (const row of cases) { it(row.name, () => readFileSync(subject)); }',
    'for (const subject of cases) { readFileSync(subject); }',
    'for (const {subject} of cases) { readFileSync(subject); }',
    'for (const row of cases) { const subject = row.url; readFileSync(subject); }',
  ].join("\n"));
  expect(refs.map(r => [r.file, r.line])).toEqual([["site/a.ts", 2]]);
});
