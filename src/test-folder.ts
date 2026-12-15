import path from "node:path";
import type { Node, Expression, ObjectLiteralExpression } from "typescript";
import { compiler } from "./compiler.ts";
import type { selectionIndex } from "./selection-index.ts";

type Sources = ReturnType<typeof selectionIndex>["sources"];

export function testFolderPath(file: string) {
  return /(?:^|\/)__tests__\/.+\.[cm]?[jt]sx?$/.test(file) &&
    !/\.d\.[cm]?ts$/.test(file) && !/(?:^|\/)__(?:snapshots|fixtures|mocks)__\//.test(file);
}

// Only read a single project-local config at head. Never evaluate user code
// or guess which overrides in a computed or merged config will take effect.
function globalsEnabled(project: string, tracked: Map<string, string>, sources: Sources) {
  const configs = ["ts", "js", "mts", "mjs", "cts", "cjs"]
    .map(ext => path.posix.join(project, "vitest.config." + ext)).filter(f => tracked.has(f));
  if (configs.length !== 1) return false;
  const ts = compiler();
  const tree = ts.createSourceFile(configs[0], sources([tracked.get(configs[0])!])[0], ts.ScriptTarget.Latest);
  function field(obj: ObjectLiteralExpression, key: string) {
    let value: Expression | undefined;
    for (const p of obj.properties) {
      if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return;
      if (p.name.text !== key) continue;
      if (value) return;
      value = p.initializer;
    }
    return value;
  }
  const exp = tree.statements.find(ts.isExportAssignment);
  if (!exp || exp.isExportEquals) return false;
  let obj = exp.expression;
  if (ts.isCallExpression(obj) && ts.isIdentifier(obj.expression) &&
      obj.expression.text === "defineConfig" && obj.arguments.length === 1)
    obj = obj.arguments[0];
  const test = ts.isObjectLiteralExpression(obj) && field(obj, "test");
  return !!test && ts.isObjectLiteralExpression(test) && field(test, "globals")?.kind === ts.SyntaxKind.TrueKeyword;
}

// A directory name or an import alone is not a test declaration. Recognize
// direct calls and parameterized cases with inline callbacks. Execution still
// checks the actual active files returned by the installed runner.
function declaresTest(file: string, code: string, globals: () => boolean) {
  const ts = compiler();
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest);
  const imports = new Set<string>(), blocked = new Set<string>(), calls = new Set<string>();
  const competing = new Set(["node:test", "bun:test", "@playwright/test", "@jest/globals", "mocha", "ava"]);
  let mixed = false;
  function visit(node: Node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (competing.has(mod)) mixed = true;
      const clause = node.importClause;
      if (clause?.name) blocked.add(clause.name.text);
      const names = clause?.namedBindings;
      if (names && ts.isNamespaceImport(names)) blocked.add(names.name.text);
      if (names && ts.isNamedImports(names)) for (const e of names.elements) {
        const name = (e.propertyName ?? e.name).text;
        if (mod === "vitest" && !clause?.isTypeOnly && !e.isTypeOnly && (name === "it" || name === "test"))
          imports.add(e.name.text);
        else blocked.add(e.name.text);
      }
    }
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) ||
         ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name && ts.isIdentifier(node.name))
      blocked.add(node.name.text);
    if (ts.isCallExpression(node)) {
      const [first, callback] = node.arguments;
      let fn = node.expression;
      if (first && ts.isStringLiteral(first) && competing.has(first.text) &&
          ((ts.isIdentifier(fn) && fn.text === "require") || fn.kind === ts.SyntaxKind.ImportKeyword)) mixed = true;
      if (ts.isCallExpression(fn) && ts.isPropertyAccessExpression(fn.expression) && fn.expression.name.text === "each")
        fn = fn.expression.expression;
      if (ts.isIdentifier(fn) && callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)))
        calls.add(fn.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  if (mixed) return false;
  for (const name of calls)
    if (!blocked.has(name) && (imports.has(name) || ((name === "it" || name === "test") && globals()))) return true;
  return false;
}

export function checkFolderTests(tests: Set<string>, project: string, tracked: Map<string, string>, sources?: Sources) {
  if (!tests.size) return;
  if (!sources) throw Error("Missing head sources for __tests__ rules");
  let enabled: boolean | undefined;
  const globals = () => enabled ??= globalsEnabled(project, tracked, sources);
  const files = [...tests];
  const blobs = sources(files.map(f => tracked.get(f)!));
  for (const [i, file] of files.entries())
    if (!declaresTest(file, blobs[i], globals))
      throw Error("Expected a Vitest test or it declaration in " + file + ". Check imports and Vitest globals.");
}
