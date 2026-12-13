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
