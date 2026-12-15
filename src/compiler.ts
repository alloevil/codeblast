import { createRequire } from "node:module";

// Static external imports are hoisted even out of dynamically routed commands
// in the single-file Node build. Resolve from this package, never the target.
const load = createRequire(import.meta.url);
let cached: typeof import("typescript") | undefined;
export function compiler(): typeof import("typescript") {
  return cached ??= load("typescript");
}

// Reader API names are ASCII. A Unicode sample in a test cannot hide
// one of these names unless an escape can spell ASCII. Keep ambiguous
// forms for the TypeScript parser.
export function mayEscapeAscii(code: string): boolean {
  for (const m of code.matchAll(/\\u(?:([\da-fA-F]{4})|\{([\da-fA-F]{1,6})\})?/g)) {
    const hex = m[1] ?? m[2];
    if (!hex || parseInt(hex, 16) < 128) return true;
  }
  return false;
}

export function isImportMetaDirname(node: import("typescript").Expression): boolean {
  const ts = compiler();
  return ts.isPropertyAccessExpression(node) && !node.questionDotToken && node.name.text === "dirname" &&
    ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.expression.name.text === "meta";
}
