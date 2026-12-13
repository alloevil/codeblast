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
