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
