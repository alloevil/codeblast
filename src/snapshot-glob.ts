import { posix as path } from "node:path";
import type ts from "typescript";
import { compiler } from "./compiler";

// Follow the actual key binding through Object.entries(glob).forEach(([key]) => ...).
// Do not infer output directories from naming conventions or execute user code.
export function snapshotGlob(call: ts.CallExpression, checker: ts.TypeChecker) {
  const ts = compiler();
  if (!ts.isPropertyAccessExpression(call.expression) ||
      call.expression.name.text !== "toMatchFileSnapshot" || !call.arguments.length) return;
  let key = call.arguments[0];
  const replacements: [string, string][] = [];
  while (ts.isCallExpression(key) && ts.isPropertyAccessExpression(key.expression) &&
         key.expression.name.text === "replace") {
    const [from, to] = key.arguments;
    if (key.arguments.length !== 2 || !ts.isStringLiteralLike(from) || !ts.isStringLiteralLike(to) ||
        !from.text || replacements.length >= 4 || /[\\$\x00-\x1f]/.test(from.text + to.text) ||
        from.text.length + to.text.length > 256) return;
    replacements.unshift([from.text, to.text]);
    key = key.expression.expression;
  }
  if (!ts.isIdentifier(key) || !replacements.length) return;
  const declaration = (id: ts.Identifier) => checker.getSymbolAtLocation(id)?.valueDeclaration;
  const d = declaration(key);
  if (!d || !ts.isBindingElement(d) || d.dotDotDotToken || !ts.isArrayBindingPattern(d.parent) ||
      d.parent.elements[0] !== d || !ts.isParameter(d.parent.parent)) return;
  const parameter = d.parent.parent;
  const fn = parameter.parent;
  if (!(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || fn.parameters[0] !== parameter ||
      !ts.isCallExpression(fn.parent) || fn.parent.arguments[0] !== fn) return;
  const method = fn.parent.expression;
  if (!ts.isPropertyAccessExpression(method) || method.name.text !== "forEach") return;
  const entries = method.expression;
  if (!ts.isCallExpression(entries) || entries.arguments.length !== 1 ||
      !ts.isPropertyAccessExpression(entries.expression) || entries.expression.name.text !== "entries") return;
  const obj = entries.expression.expression;
  if (!ts.isIdentifier(obj) || obj.text !== "Object" || declaration(obj)) return;
  let glob = entries.arguments[0];
  if (ts.isIdentifier(glob)) {
    const binding = declaration(glob);
    if (!binding || !ts.isVariableDeclaration(binding) || !binding.initializer ||
        !(binding.parent.flags & ts.NodeFlags.Const)) return;
    glob = binding.initializer;
  }
  if (!ts.isCallExpression(glob) || glob.expression.getText() !== "import.meta.glob" ||
      !glob.arguments.length || glob.arguments.length > 2) return;
  const [pattern, options] = glob.arguments;
  // Keep the key spelling unambiguous. A custom Vite base can rewrite glob keys.
  if (!ts.isStringLiteralLike(pattern) || pattern.text.length > 512 ||
      !/^\.\/(?:[\w-]+\/)*\*\.[\w.-]+$/.test(pattern.text)) return;
  if (options && (!ts.isObjectLiteralExpression(options) || options.properties.some(
    p => !ts.isPropertyAssignment(p) || !["query", "eager", "import", "as"].includes(p.name.getText()),
  ))) return;
  const line = (node: ts.Node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
  return { line: line(call.expression.name), glob_line: line(glob), pattern: pattern.text, replacements };
}

export function snapshotHits(
  test: string, mapping: NonNullable<ReturnType<typeof snapshotGlob>>,
  inputs: Iterable<string>, changes: Set<string>,
) {
  const parent = path.dirname(test);
  const folder = path.join(parent, path.dirname(mapping.pattern));
  const suffix = path.basename(mapping.pattern).slice(1);
  const result = [];
  for (const input of inputs) {
    if (!input.endsWith(suffix) || path.dirname(input) !== folder || path.basename(input).startsWith(".")) continue;
    let key = "./" + path.relative(parent, input);
    for (const [from, to] of mapping.replacements) key = key.replace(from, to);
    if (!key.startsWith("./") || key.split("/").includes("..") || /[\\\x00-\x1f]/.test(key)) continue;
    const file = path.join(parent, key);
    if (file !== input && changes.has(file)) result.push({ input, file });
  }
  return result;
}
