import { expect, test } from "bun:test";
import { workflow, crossDirectory, type ScriptHint } from "../src/ci-policy";
const file = ".github/workflows/test.yml";
const header = "jobs:\n  check:\n    steps:\n";
const run = (text: string) => workflow(file, header + "      - run: " + text);
test("ignore comments, echoes and plain runs", () => {
  expect(
    run("|\n          # vitest --changed\n          echo vitest --changed\n          npx vitest run"),
  ).toEqual([]);
});
test("read YAML directories and conditional full run cues", () => {
  const entries = workflow(
    file,
    header +
      "      - working-directory: frontend\n        run: |\n          if npx vitest run --changed HEAD --passWithNoTests; then\n            exit 0\n          else\n            npx vitest run\n          fi",
  );
  expect(entries[0]).toMatchObject({
    line: 6,
    conditional: true,
    allow_empty: true,
    directory: "frontend",
    other_run: true,
  });
  const candidate = {
    source: "frontend/test/a.test.ts",
    file: "backend/a.py",
    line: 8,
    kind: "file-read" as const,
  };
  expect(crossDirectory(entries, [candidate, { ...candidate, file: "frontend/data.json" }])).toHaveLength(1);
  expect(crossDirectory([{ ...entries[0], directory: "${{ matrix.cwd }}" }], [candidate])).toEqual([]);
});
test("recognize list with optional expansion", () => {
  expect(run('pnpm exec vitest list ${since:+--changed "$since"} --filesOnly')[0].mode).toBe("list");
});
test("script hints preserve uncertainty", () => {
  const scripts: ScriptHint[] = [];
  workflow(file, header + "      - run: npm run instructions:check || true\n      - run: npm run build", scripts);
  expect(scripts).toEqual([{ file, job: "check", line: 4, script: "instructions:check", soft_failure: true }]);
});
test("multiline shards and configuration", () => {
  const lines = [
    "|",
    "          bunx vitest run --config custom.ts " + String.fromCharCode(92),
    "            --shard 1/4 --changed main",
  ];
  expect(run(lines.join("\n"))[0]).toMatchObject({ line: 6, config: true, shard: true });
});
test("invalid workflow is reported", () => expect(() => workflow(file, "jobs: [")).toThrow());
test("variable hints are distinct from direct commands", () => {
  expect(run("bunx vp run -r test\n        env:\n          TEST_AFFECTED_ARGS: --changed main")[0].mode).toBe(
    "variable",
  );
});
