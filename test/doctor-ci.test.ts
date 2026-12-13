import { expect, test } from "bun:test";
import { workflow } from "../src/ci-policy";
import { summarizeCI } from "../src/doctor-ci";

function entry(on: string, job = "", step = "") {
  return workflow(".github/workflows/test.yml", [
    "on: " + on, "jobs:", "  test:", job, "    steps:", "      - run: pnpm vitest run --changed HEAD", step,
  ].join("\n"))[0];
}
test("workflow and job routing distinguish push guards from PR triggers", () => {
  expect(entry("push").event_basis).toBe("workflow-push");
  expect(entry("[push, pull_request]").event_hint).toBe("pr-trigger");
  expect(entry("\n  pull_request_target:\n  push:").event_hint).toBe("pr-trigger");
  expect(entry("workflow_call").event_hint).toBe("unknown");
  const job = "    if: github.event_name == 'push' && github.ref == 'refs/heads/main'";
  expect(entry("[push, pull_request]", job).event_basis).toBe("job-push");
  expect(entry("[push, pull_request]", job + " || always()").event_hint).toBe("pr-trigger");
  expect(entry("[push, pull_request]", "", "        if: ${{ github.event_name == 'push' }}").event_basis)
    .toBe("step-push");
});
test("job flag hints require an exact positive test with no step override", () => {
  const job = "    env:\n      QUICK: ${{ github.event_name == 'push' && !inputs.release }}";
  const step = "        if: env.QUICK == 'true'";
  const check = (s: string) => entry("[push, pull_request]", job, s).event_hint;
  expect(check(step)).toBe("push-only");
  expect(check(step + "\n        env:\n          BEFORE: main")).toBe("push-only");
  expect(check(step + "\n        env:\n          quick: false")).toBe("pr-trigger");
  expect(check(step + "\n        env:\n          QUICK: true")).toBe("pr-trigger");
  expect(check(step + " || github.event_name == 'pull_request'")).toBe("pr-trigger");
  expect(check("        if: env.QUICK != 'true'")).toBe("pr-trigger");
});
test("missing, unreadable and mixed signals do not imply push-only scope", () => {
  const push = entry("push"), pr = entry("pull_request");
  expect(summarizeCI({ entries: [], unreadable: [] }).scope).toBe("no-direct-step");
  expect(summarizeCI({ entries: [push], unreadable: ["bad.yml"] }).scope).toBe("unknown");
  expect(summarizeCI({ entries: [push, pr], unreadable: [] }).scope).toBe("pr-trigger");
  expect(summarizeCI({ entries: [push, entry("workflow_call")], unreadable: [] }).scope).toBe("unknown");
});

test("reusable inputs preserve source locations without copying command values", () => {
  const entries = workflow(".github/workflows/bridge.yml", [
    "on: workflow_call", "jobs:", "  shared:", "    uses: org/common/.github/workflows/ci.yml@main",
    "    with:", "      test-command: pnpm test", "      affected-test-command: >-",
    "        pnpm vitest run --changed $BASE --passWithNoTests &&", "        pnpm run private-value",
  ].join("\n"));
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ mode: "input", input: "affected-test-command", step: null, line: 8,
    directory: "unknown", allow_empty: true });
  expect(entries[0].alternatives[0]).toMatchObject({ line: 6, kind: "package-test", relation: "other-input", input: "test-command" });
  expect(summarizeCI({entries, unreadable: []}).scope).toBe("reusable-input");
  expect(JSON.stringify(entries)).not.toContain("private-value");
});

test("reusable hints require commands, not prose, echo, or ordinary action inputs", () => {
  const lines = ["on: push", "jobs:", "  shared:", "    uses: ./.github/workflows/ci.yml",
    "    with:", "      description: vitest run --changed main", "      test-command: echo vitest run --changed main",
    "  local:", "    steps:", "      - uses: org/action@v1", "        with:", "          command: vitest run --changed main"];
  expect(workflow("ci.yml", lines.join("\n"))).toHaveLength(0);
});

test("only same-directory test commands are associated and a shard stays explicit", () => {
  const entries = workflow("ci.yml", [
    "on: push", "jobs:", "  tests:", "    steps:", "      - run: |",
    "          if test -n $BASE; then", "            npm exec --no -- vitest run --changed $BASE",
    "          else", "            npm exec --no -- vitest run --shard=${{ matrix.shard }}/4",
    "          fi", "      - run: vitest run test/unit", "      - run: pnpm test",
    "        working-directory: other", "      - run: vitest run --config custom",
    "      - run: npm test", "        if: always()",
  ].join("\n"));
  expect(entries[0].alternatives).toEqual([
    { kind: "vitest-run", line: 9, relation: "shell-else", conditional: true, shard: true },
    { kind: "package-test", line: 15, relation: "same-job", conditional: true, shard: false },
  ]);
});

test("opposite step conditions differ from unrelated conditional checks", () => {
  const find = (a: string, b: string) => workflow("ci.yml", [
    "on: pull_request", "jobs:", "  test:", "    steps:",
    "      - run: vitest run --changed main", "        if: " + a,
    "      - run: vitest run --passWithNoTests", "        if: " + b,
  ].join("\n"))[0].alternatives[0].relation;
  expect(find("${{ !env.FULL }}", "${{ env.FULL }}")).toBe("opposite-if");
  expect(find("env.QUICK == 'true'", "env.QUICK != 'true'")).toBe("opposite-if");
  expect(find("env.QUICK == 'true'", "env.QUICK != 'false'")).toBe("same-job");
  expect(find("env.QUICK == 'true'", "always()")).toBe("same-job");
});
