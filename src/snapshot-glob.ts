import { posix as path } from "node:path";
import type ts from "typescript";
import { compiler } from "./compiler.ts";

// Follow the key's declaration rather than its spelling, including nested callbacks.
function entrySource(key: ts.Expression, checker: ts.TypeChecker) {
  const ts = compiler();
  if (!ts.isIdentifier(key)) return;
  const declaration = (id: ts.Identifier) => checker.getSymbolAtLocation(id)?.declarations?.[0];
  const d = declaration(key);
  if (!d || !ts.isBindingElement(d) || d.dotDotDotToken || !ts.isArrayBindingPattern(d.parent) ||
      d.parent.elements[0] !== d || !ts.isIdentifier(d.name)) return;
  const owner = d.parent.parent;
  let entries: ts.Expression;
  if (ts.isVariableDeclaration(owner) && ts.isVariableDeclarationList(owner.parent) &&
      (owner.parent.flags & ts.NodeFlags.Const) && ts.isForOfStatement(owner.parent.parent)) {
    entries = owner.parent.parent.expression;
  } else {
    if (!ts.isParameter(owner)) return;
    const fn = owner.parent;
    if (!(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || fn.parameters[0] !== owner ||
        !ts.isCallExpression(fn.parent) || fn.parent.arguments[0] !== fn) return;
    const method = fn.parent.expression;
    if (!ts.isPropertyAccessExpression(method) || method.name.text !== "forEach") return;
    entries = method.expression;
  }
  if (!ts.isCallExpression(entries) || entries.arguments.length !== 1 ||
      !ts.isPropertyAccessExpression(entries.expression) || entries.expression.name.text !== "entries") return;
  const obj = entries.expression.expression;
  if (!ts.isIdentifier(obj) || obj.text !== "Object" || declaration(obj)) return;
  const source = entries.arguments[0];
  if (!ts.isIdentifier(source)) return source;
  const binding = declaration(source);
  if (binding && ts.isVariableDeclaration(binding) && ts.isIdentifier(binding.name) &&
      ts.isVariableDeclarationList(binding.parent) && binding.parent.flags & ts.NodeFlags.Const)
    return binding.initializer;
}

// Accept resolve(testDir, key, '..', 'output', [variant,] basename(key)).
// Only enumerate explicit object keys. Never expand an unknown segment to a wildcard.
function basenameMapping(expr: ts.Expression, checker: ts.TypeChecker, builtin: (e: ts.Expression) => string,
                         isTestDir: (e: ts.Expression) => boolean) {
  const ts = compiler();
  if (!ts.isCallExpression(expr) || !["path.resolve", "pathe.resolve"].includes(builtin(expr.expression)) ||
      (expr.arguments.length !== 5 && expr.arguments.length !== 6)) return;
  const [dir, key, up, out, variant] = expr.arguments;
  const last = expr.arguments[expr.arguments.length - 1];
  if (!ts.isIdentifier(key) || !ts.isStringLiteralLike(up) || !/^\.\.(?:\/\.\.)*$/.test(up.text) ||
      up.text.length > 128 || !ts.isStringLiteralLike(out) || !/^[\w-]+$/.test(out.text) ||
      !ts.isCallExpression(last) || !["path.basename", "pathe.basename"].includes(builtin(last.expression)) ||
      last.arguments.length !== 1 || !ts.isIdentifier(last.arguments[0]) ||
      checker.getSymbolAtLocation(last.arguments[0]) !== checker.getSymbolAtLocation(key) || !isTestDir(dir)) return;
  const folders = [];
  if (expr.arguments.length === 5) folders.push(out.text);
  else {
    const source = entrySource(variant, checker);
    if (!source || !ts.isObjectLiteralExpression(source) || !source.properties.length || source.properties.length > 32) return;
    for (const prop of source.properties) {
      if (!ts.isPropertyAssignment(prop) || !(ts.isStringLiteral(prop.name) || ts.isIdentifier(prop.name)) ||
          !/^[\w-]+$/.test(prop.name.text) || prop.name.text === "__proto__") return;
      folders.push(path.join(out.text, prop.name.text));
    }
  }
  return { key, levels: up.text.split("/").length, folders: [...new Set(folders)] };
}

export function snapshotGlob(call: ts.CallExpression, checker: ts.TypeChecker, builtin: (e: ts.Expression) => string,
                             isTestDir: (e: ts.Expression) => boolean) {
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
  const layout = replacements.length ? undefined : basenameMapping(key, checker, builtin, isTestDir);
  if (!layout && !replacements.length) return;
  const glob = entrySource(layout?.key ?? key, checker);
  if (!glob) return;
  if (!ts.isCallExpression(glob) || glob.expression.getText() !== "import.meta.glob" ||
      !glob.arguments.length || glob.arguments.length > 2) return;
  const [pattern, options] = glob.arguments;
  // Keep the key spelling unambiguous. A custom Vite base can rewrite glob keys.
  if (!ts.isStringLiteralLike(pattern) || pattern.text.length > 512 ||
      !/^\.\/(?:[\w-]+\/)*\*(?:\.[\w.-]+)?$/.test(pattern.text)) return;
  if (options && (!ts.isObjectLiteralExpression(options) || options.properties.some(
    p => !ts.isPropertyAssignment(p) || !["query", "eager", "import", "as"].includes(p.name.getText()),
  ))) return;
  const line = (node: ts.Node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const common = { line: line(call.expression.name), glob_line: line(glob), pattern: pattern.text, replacements };
  if (!layout) return { ...common, basename_dirs: undefined };
  // The first .. removes the input filename. Stay below the test directory.
  const parts = pattern.text.slice(2).split("/");
  if (layout.levels > parts.length) return;
  const prefix = parts.slice(0, -layout.levels);
  return { ...common, basename_dirs: layout.folders.map(f => path.join(...prefix, f)) };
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
    if (mapping.basename_dirs) {
      for (const dir of mapping.basename_dirs) {
        const file = path.join(parent, dir, path.basename(input));
        if (file !== input && changes.has(file)) result.push({ input, file });
      }
      continue;
    }
    let key = "./" + path.relative(parent, input);
    for (const [from, to] of mapping.replacements) key = key.replace(from, to);
    if (!key.startsWith("./") || key.split("/").includes("..") || /[\\\x00-\x1f]/.test(key)) continue;
    const file = path.join(parent, key);
    if (file !== input && changes.has(file)) result.push({ input, file });
  }
  return result;
}
