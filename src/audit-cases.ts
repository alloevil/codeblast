/** Small programs with one edit each. A runner upgrade may legitimately fix a miss. */
const sum = "export function sum(a:number,b:number){return a+b}\n";
const test = (body: string) => "import {test,expect} from 'vitest';\n" + body + "\n";

export const demoFiles: Record<string, string> = {
  "package.json": '{"private":true,"type":"module"}',
  "tsconfig.json": '{"compilerOptions":{"target":"ESNext","module":"ESNext","moduleResolution":"Bundler"}}',
  "vitest.config.ts":
    'export default {resolve:{alias:{"@answer":new URL("./alias.ts",import.meta.url).pathname}}}',
  "data/one.txt": "ONE",
  "data/two.txt": "TWO",
  "value.txt": "OK",
  "sum.ts": sum,
  "api.ts": "export const answer=42",
  "alias.ts": "export const aliased=7",
  "constants.ts": "export const code=100",
  "barrel.ts": "export {code} from './constants'",
  "lazy.ts": "export default 9",
  "payload.json": '{"label":"ok"}',
  "unrelated.txt": "unused",
  "glob.test.ts": test(
    "const files=import.meta.glob('./data/*.txt'); test('count',()=>expect(Object.keys(files)).toHaveLength(2))",
  ),
  "file.test.ts": test(
    "import {readFileSync} from 'node:fs'; test('file',()=>expect(readFileSync('value.txt','utf8')).toBe('OK'))",
  ),
  "body.test.ts": test("import {sum} from './sum'; test('add',()=>expect(sum(1,2)).toBe(3))"),
  "api.test.ts": test("import {answer} from './api'; test('answer',()=>expect(answer).toBe(42))"),
  "alias.test.ts": test("import {aliased} from '@answer'; test('alias',()=>expect(aliased).toBe(7))"),
  "barrel.test.ts": test("import {code} from './barrel'; test('re-export',()=>expect(code).toBe(100))"),
  "async.test.ts": test("test('lazy',async()=>expect((await import('./lazy')).default).toBe(9))"),
  "json.test.ts": test("import payload from './payload.json'; test('data',()=>expect(payload.label).toBe('ok'))"),
  "control.test.ts": test("test('unchanged',()=>expect(3).toBe(3))"),
};

export const cases: Record<string, [string, string | null]> = {
  body: ["sum.ts", sum.replace("a+b", "a-b")],
  "deleted-import": ["api.ts", null],
  "deleted-glob": ["data/two.txt", null],
  "runtime-file": ["value.txt", "NO"],
  nonbreaking: ["sum.ts", sum.replace("a+b", "b+a")],
  "added-glob": ["data/three.txt", "THREE"],
  "deleted-runtime": ["value.txt", null],
  alias: ["alias.ts", "export const aliased=8"],
  barrel: ["constants.ts", "export const code=101"],
  dynamic: ["lazy.ts", "export default 10"],
  json: ["payload.json", '{"label":"changed"}'],
  unrelated: ["unrelated.txt", "still unused"],
};
