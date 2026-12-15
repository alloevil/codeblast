import type ts from "typescript";
import { compiler } from "./compiler";
import { gitBlobs } from "./proc";
import { validSuite } from "./runtime-reads";

export function suites(tracked: Map<string, string>, project: string) {
  return [...tracked.keys()].filter((t) => validSuite(t, project)).sort();
}
export function classify(files: { file: string; statuses: string[] }[], tests: string[]) {
  const known = new Set(tests),
    eligible = new Set<string>(),
    inactive: string[] = [];
  for (const { file, statuses } of files) {
    if (known.has(file) && statuses.length && statuses.every((s) => s === "passed")) eligible.add(file);
    else inactive.push(file);
  }
  return { eligible, inactive: inactive.sort() };
}
// Informational only. Actual capture accepts reads through helpers as well.
export function firstRead(file: string, source: string) {
  if (!/readFile/.test(source)) return;
  const ts = compiler();
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const names = new Map<string, string>(),
    modules = new Set<string>();
  for (const s of tree.statements) {
    if (
      !ts.isImportDeclaration(s) ||
      !ts.isStringLiteral(s.moduleSpecifier) ||
      !/^(node:)?fs(\/promises)?$/.test(s.moduleSpecifier.text) ||
      s.importClause?.isTypeOnly
    )
      continue;
    const bindings = s.importClause?.namedBindings;
    if (s.importClause?.name) modules.add(s.importClause.name.text);
    if (bindings && ts.isNamespaceImport(bindings)) modules.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings))
      for (const item of bindings.elements) {
        const method = (item.propertyName ?? item.name).text;
        if (!item.isTypeOnly && /^(readFile|readFileSync)$/.test(method)) names.set(item.name.text, method);
        if (method === "promises") modules.add(item.name.text);
      }
  }
  function visit(n: ts.Node): { test: string; line: number; method: string } | undefined {
    if (ts.isCallExpression(n)) {
      const x = n.expression;
      let method = ts.isIdentifier(x) ? names.get(x.text) : undefined;
      if (ts.isPropertyAccessExpression(x) && /^(readFile|readFileSync)$/.test(x.name.text)) {
        const obj = x.expression;
        const mod = ts.isPropertyAccessExpression(obj) && obj.name.text === "promises" ? obj.expression : obj;
        if (ts.isIdentifier(mod) && modules.has(mod.text)) method = x.name.text;
      }
      if (method)
        return { test: file, line: tree.getLineAndCharacterOfPosition(n.getStart(tree)).line + 1, method };
    }
    return ts.forEachChild(n, visit);
  }
  return visit(tree);
}
export function previewReaders(repo: string, tests: string[], tracked: Map<string, string>) {
  const results = [];
  for (let i = 0; i < tests.length; i += 64) {
    const group = tests.slice(i, i + 64);
    const blobs = gitBlobs(
      repo,
      group.map((t) => tracked.get(t)!),
    );
    for (const [index, test] of group.entries()) {
      const hint = firstRead(test, blobs[index]);
      if (hint) results.push(hint);
    }
  }
  return results;
}
