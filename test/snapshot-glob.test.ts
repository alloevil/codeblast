import { expect, test } from "bun:test";
import { inferDirectories } from "../src/auto-directories";
import { snapshotHits } from "../src/snapshot-glob";

const file = "web/test/fixtures.test.ts";
const example = `
import { expect, it } from 'vitest'
const files = import.meta.glob<string>('./input/*.md', { query: '?raw', eager: true, import: 'default' })
Object.entries(files).forEach(([path, content]) => {
  it(path, async () => {
    await expect(content).toMatchFileSnapshot(path.replace('input','output').replace('.md','.html'))
  })
})`;
function mapping(code = example) {
  return inferDirectories(file, code, "web").scans.find(s => s.snapshot)?.snapshot;
}

test("maps only actual sibling fixtures and records both locations", () => {
  const map = mapping()!;
  expect(map.line).toBe(6);
  expect(map.glob_line).toBe(3);
  const inputs = ["a.md", "sub/a.md", "x.css", ".hidden.md", "other.md"].map(f => "web/test/input/" + f);
  const outputs = new Set(["a.html","sub/a.html","x.css",".hidden.html","absent.html"].map(f => "web/test/output/" + f));
  expect(snapshotHits(file, map, inputs, outputs)).toEqual([{ input: inputs[0], file: "web/test/output/a.html" }]);
});
test("honors first occurrence replacements in order, without regex evaluation", () => {
  const input = "web/test/input/file.md.md";
  const output = "web/test/output/file.html.md";
  expect(snapshotHits(file, mapping()!, [input], new Set([output]))).toEqual([{ input, file: output }]);
  const escape = mapping(example.replace("'output'", "'../../../outside'"))!;
  expect(snapshotHits(file, escape, [input], new Set(["../outside/file.html.md"]))).toEqual([]);
});
test("does not associate a different binding, mutable glob, unknown base or dynamic rewrite", () => {
  for (const [before, after] of [
    ["async ()", "async (path)"],
    ["const files", "let files"],
    ["[path, content]", "[content, path]"],
    ["Object.entries", "custom.entries"],
    ["Object.entries", "const Object = shim; Object.entries"],
    ["query: '?raw'", "base: './test'"],
    ["query: '?raw'", "...options"],
    ["'output'", "folder"],
    ["'input'", "/input/"],
    ["'output'", "'$1'"],
    ["./input/*.md", "../input/*.md"],
    ["./input/*.md", "./input/**/*.md"],
  ]) expect(mapping(example.replace(before, after))).toBeUndefined();
});

const variants = `
import { expect, it } from 'vitest'
import { resolve } from 'pathe'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
const dir = fileURLToPath(new URL('.', import.meta.url))
const parsers = { default: {}, 'parser-b': {} }
Object.entries(parsers).forEach(([mode]) => {
  const files = import.meta.glob('./cases/input/*', { query: '?raw', import: 'default' })
  for (const [key, read] of Object.entries(files)) {
    it(key, async () => {
      await expect(await read()).toMatchFileSnapshot(resolve(dir, key, '../..', 'out', mode, basename(key)))
    })
  }
})`;

test("matches basenames from the same glob key in known output variants", () => {
  const m = mapping(variants)!;
  const input = "web/test/cases/input/widget.js";
  const fileA = "web/test/cases/out/default/widget.js";
  const fileB = "web/test/cases/out/parser-b/widget.js";
  const changed = new Set([fileB, fileA, "web/test/cases/out/unknown/widget.js", "web/test/cases/out/default/absent.js"]);
  expect(snapshotHits(file, m, [input, input.replace("input/", "input/sub/")], changed))
    .toEqual([{ input, file: fileA }, { input, file: fileB }]);
});

test("handles fixed output directories with an extension filter", () => {
  const code = variants.replace("input/*", "input/*.js").replace("mode, basename", "basename");
  const dir = "web/test/cases/";
  expect(snapshotHits(file, mapping(code)!, [dir+"input/a.js", dir+"input/b.md"],
    new Set([dir+"out/a.js", dir+"out/b.md"]))).toEqual([{ input: dir+"input/a.js", file: dir+"out/a.js" }]);
});

test("rejects unrelated keys, shadowed helpers, unknown roots, and dynamic output variants", () => {
  for (const [before, after] of [
    ["basename(key)", "basename(read)"], ["basename(key)", "basename(key, '.js')"],
    ["'node:path'", "'helpers'"], ["'pathe'", "'other'"], ["async ()", "async (basename)"],
    ["async ()", "async (key)"], ["'../..'", "'../../../..'"], ["'out'", "'../out'"],
    ["const parsers", "let parsers"], ["default: {}", "...computed"], ["'parser-b'", "'../bad'"],
    ["new URL('.',", "new URL('../',"], ["const [key", "let [key"], ["Object.entries(files)", "other.entries(files)"],
  ]) expect(mapping(variants.replace(before, after))).toBeUndefined();
});
