import { test, expect } from "bun:test";
import { matchAssets, fileImpact } from "../src/file-impact";
import { references, type Candidate } from "../src/audit-discover";
const model = "backend/model.py";
const a = "web/a.test.ts",
  b = "web/b.spec.ts";
function snapshot(files: string[], tests: string[], runner = true) {
  const tracked = new Map([...files, ...tests].map((f) => [f, "id"]));
  const readers = new Map(
    tests.map((source) => [
      source,
      { refs: [{ source, file: model, line: 8, kind: "file-read" } as Candidate], vitest: runner },
    ]),
  );
  return { tracked, readers };
}
test("deletion follows old reader while dropping removed test", () => {
  const r = matchAssets(snapshot([model], [a, b]), snapshot([], [a]), [model, b]);
  expect(r.paths).toEqual([a]);
  expect(r.evidence[0].revision).toBe("base");
});
test("retain multiple readers and prefer head evidence", () => {
  const s = snapshot([model], [b, a]);
  const r = matchAssets(s, s, [model]);
  expect(r.eligible).toEqual([a, b]);
  expect(r.evidence.map((e) => e.revision)).toEqual(["head", "head"]);
});
test("manual readers stay visible", () => {
  const s = snapshot([model], [a], false);
  const r = matchAssets(s, s, [model]);
  expect(r.eligible).toEqual([]);
  expect(r.manual).toEqual([a]);
});
test("ignore unrelated changes and absent assets", () => {
  const s = snapshot([], [a]);
  expect(matchAssets(s, s, [model]).paths).toEqual([]);
  const u = snapshot([model], [a]);
  expect(matchAssets(u, u, ["docs.md"]).paths).toEqual([]);
});
test("base project changes literal cwd without altering test-local paths", () => {
  const refs = references(
    "web/tests/a.test.ts",
    'readFileSync("../backend/model.py");readFileSync(new URL("./data.json",import.meta.url));readFileSync("../../escape");',
    "web",
  );
  expect(refs.map((x) => x.file)).toEqual([model, "web/tests/data.json"]);
});

test("unchanged snapshot owners follow additions and deletions in either scan order", () => {
  const suite = "pkg/tests/a.spec.ts", asset = "pkg/tests/__snapshots__/a.spec.ts.snap";
  const plain = new Map([[suite, "suite"]]);
  const withSnap = new Map([...plain, [asset, "asset"] as [string, string]]);
  const index = {
    files: (sha: string) => sha === "with" ? withSnap : plain,
    sources: (ids: string[]) => ids.map(() => 'import { expect } from "vitest";\nexpect(x).toMatchSnapshot();'),
  };
  for (const [base, head] of [["with", "without"], ["without", "with"]]) {
    const plan = fileImpact(".", base, head, [asset], "pkg", index);
    expect(plan.eligible).toEqual([suite]);
    expect(plan.evidence).toEqual([{ file: asset, source: suite, kind: "snapshot", line: 2,
      revision: head === "with" ? "head" : "base" }]);
    expect(fileImpact(".", base, head, ["other/" + asset], "pkg", index).paths).toEqual([]);
  }
});

test("one scan retains the first competing runner and ignores type-only imports", () => {
  const run = (imports: string) => {
    const index = {
      files: () => new Map([[a, "test"], [model, "asset"]]),
      sources: () => [imports + '\nreadFileSync("backend/model.py")'],
    };
    return fileImpact(".", "base", "head", [model], ".", index);
  };
  expect(run('import type { Test } from "vitest"').manual).toEqual([a]);
  expect(run('import type { Test } from "bun:test"; import { test } from "vitest"').eligible).toEqual([a]);
  for (const v of ['import "vitest";\n', '']) {
    const mixed = run(v + 'import "node:test";\nimport "bun:test";\nimport "vitest"');
    expect(mixed.manual).toEqual([a]);
    expect(mixed.evidence[0].other_runner).toEqual({ module: "node:test", line: v ? 2 : 1 });
  }
});

test("a removed read does not turn a surviving reader into an automatic run", () => {
  const index = {
    files: (sha: string) => new Map([[a, sha], [model, "asset"]]),
    sources: (ids: string[]) => ids.map(id => 'import "vitest";' +
      (id === "base" ? 'readFileSync("backend/model.py")' : "readFileSync(dynamic)")),
  };
  expect(fileImpact(".", "base", "head", [model], ".", index).manual).toEqual([a]);
});

test("a replacement snapshot matcher still supplies runner evidence for a base-only read", () => {
  for (const runner of ["vitest", "node:test"]) {
    const index = {
      files: (sha: string) => new Map([[a, sha], [model, "asset"]]),
      sources: (ids: string[]) => ids.map(id => id === "base"
        ? 'import "vitest"; readFileSync("backend/model.py")'
        : `import "${runner}"; expect(value).toMatchSnapshot()`),
    };
    const plan = fileImpact(".", "base", "head", [model], ".", index);
    expect(plan.evidence[0].revision).toBe("base");
    expect(runner === "vitest" ? plan.eligible : plan.manual).toEqual([a]);
  }
});

test("custom snapshots and escaped reads remain visible alongside unrelated default snapshots", () => {
  const files = new Map([[a, "suite"], [model, "asset"], ["web/result.txt", "custom"]]);
  const index = {
    files: () => files,
    sources: () => [String.raw`import "vitest";
      expect(value).toMatchSnapshot();
      expect(value).toMatchFileSnapshot("result.txt");
      read\u0046ileSync("backend/model.py");`],
  };
  const plan = fileImpact(".", "base", "head", [model, "web/result.txt"], ".", index);
  expect(plan.evidence.map(e => e.file).sort()).toEqual([model, "web/result.txt"]);
  expect(plan.eligible).toEqual([a]);
});

test("a deleted native source still selects its local Vitest wrapper reader", () => {
  const suite = "web/tests/ui.test.ts", asset = "web/src/tray.rs";
  const code = [
    'import { it } from "vitest";',
    'import { readFileSync } from "node:fs";',
    'import { resolve } from "node:path";',
    'const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");',
    'it("tray", () => read("src/tray.rs"));',
  ].join("\n");
  const index = {
    files: (sha: string) => {
      const files = new Map([[suite, "id"]]);
      if (sha === "before") files.set(asset, "source");
      return files;
    },
    sources: (ids: string[]) => ids.map(() => code),
  };
  const plan = fileImpact(".", "before", "after", [asset], "web", index);
  expect(plan.eligible).toEqual([suite]);
  expect(plan.evidence).toEqual([{ source: suite, file: asset, line: 5, kind: "file-read", revision: "base" }]);
});
