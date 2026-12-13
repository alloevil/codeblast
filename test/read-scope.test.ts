import { test, expect } from "bun:test";
import { inferScope, equivalent } from "../src/read-scope";
const pre = "import {readFileSync} from 'node:fs';\n";
const read = "readFileSync('model','utf8')";
const init = "const src=" + read + ";";
const split = "const part=src.split('start')[1]?.split('end')[0] ?? '';";
const block = String.raw`const m=/class Stage\b[\s\S]*?(?=\nclass |\n@|$)/.exec(src); if(!m)throw Error(); const result=m[0];`;
const parse = (body: string) => inferScope("a.test.ts", pre + body, 2);
test("section changes and unrelated edits", () => {
  const s = parse(init + split)!;
  expect(s).toEqual({ kind: "section", start: "start", end: "end" });
  expect(equivalent(s, "start one end", "� start one end tail")).toBe(true);
  expect(equivalent(s, "start one end", "start two end")).toBe(false);
});
test("missing or ambiguous boundaries cannot suppress a test", () => {
  const s = parse(init + split)!;
  for (const text of ["", "start a", "start a end start a end", "startend", "start a end\0"])
    expect(equivalent(s, text, text)).toBe(false);
});
test("reject extra reads and whole-file uses", () => {
  for (const code of [
    init + split + "src.length;",
    init + split + read,
    init + split + "eval('src')",
    init + split.replace("'start'", "prefix"),
    init + split.replace("[1]", "[2]"),
    init.replace("const", "let") + split,
    init + split + "(",
  ])
    expect(parse(code)).toBeUndefined();
  expect(inferScope("a.test.ts", init + split, 1)).toBeUndefined();
});
test("class block changes, duplicate declarations and regex match escapes", () => {
  const s = parse(init + block)!;
  expect(s).toEqual({ kind: "class", name: "Stage" });
  const text = "class Stage(str):\n X='x'\nclass Other:\n pass";
  expect(equivalent(s, text, text + "\n# note")).toBe(true);
  expect(equivalent(s, text, text.replace("X=", "Z="))).toBe(false);
  expect(equivalent(s, text, text + "\nclass Stage:")).toBe(false);
  expect(parse(init + block + "m.input;")).toBeUndefined();
  expect(parse(init + block + "m.index;")).toBeUndefined();
  expect(parse(init + block.replace("Stage", "St.*"))).toBeUndefined();
});
test("literal JSON object chains only, including falsy values", () => {
  const s = parse("const flag=JSON.parse(" + read + ").ui.enabled")!;
  expect(s).toEqual({ kind: "json", keys: ["ui", "enabled"] });
  const old = '{"ui":{"enabled":false}}';
  expect(equivalent(s, old, '{"v":2,"ui":{"enabled":false}}')).toBe(true);
  expect(equivalent(s, old, old.replace("false", "true"))).toBe(false);
  for (const bad of [
    "{}",
    "null",
    "broken",
    old.replace("false", "null"),
    old.replace("false", "{}"),
    old.replace("false", "[]"),
  ])
    expect(equivalent(s, bad, bad)).toBe(false);
  expect(parse("const flag=JSON.parse(" + read + ")[key]")).toBeUndefined();
});
