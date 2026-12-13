import { createRequire } from "node:module";

// Static external imports are hoisted even out of dynamically routed commands
// in the single-file Node build. Resolve from this package, never the target.
const load = createRequire(import.meta.url);
let cached: typeof import("typescript") | undefined;
export function compiler(): typeof import("typescript") {
  return cached ??= load("typescript");
}
