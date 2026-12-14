import { test } from "bun:test";

test("offline Vitest evidence still classifies historical failures and controlled replays separately", async () => {
  // The verifier only reads committed observations and runs the production classifier.
  await import("../eval/vitest-history/check");
});
