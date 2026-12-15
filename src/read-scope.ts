import type ts from "typescript";
import { compiler } from "./compiler.ts";
import { gitBlobs } from "./proc.ts";
import { selectionIndex } from "./selection-index.ts";
import type { fileImpact } from "./file-impact";

// Only interpret the small AST forms below. Never run repository expressions.
type Scope =
  | { kind: "section"; start: string; end: string }
  | { kind: "class"; name: string }
  | { kind: "json"; keys: string[] };
function uses(tree: ts.SourceFile, name: string) {
  const ts = compiler();
  const found: ts.Identifier[] = [];
  function visit(node: ts.Node) {
    if (ts.isIdentifier(node) && node.text === name) found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return found;
}
function binding(node: ts.Node) {
  const ts = compiler();
  const d = node.parent;
  return ts.isVariableDeclaration(d) &&
    d.initializer === node &&
    ts.isIdentifier(d.name) &&
    ts.isVariableDeclarationList(d.parent) &&
    d.parent.flags & ts.NodeFlags.Const &&
    ts.isVariableStatement(d.parent.parent) &&
    !d.parent.parent.modifiers?.length
    ? d.name
    : undefined;
}
function splitIndex(node: ts.Node, index: string) {
  const ts = compiler();
  const prop = node.parent,
    call = prop.parent,
    access = call.parent;
  if (
    !ts.isPropertyAccessExpression(prop) ||
    prop.expression !== node ||
    prop.name.text !== "split" ||
    !ts.isCallExpression(call) ||
    call.expression !== prop ||
    call.arguments.length !== 1 ||
    !ts.isStringLiteral(call.arguments[0]) ||
    !call.arguments[0].text ||
    !ts.isElementAccessExpression(access) ||
    access.expression !== call ||
    access.argumentExpression.getText() !== index
  )
    return;
  return { access, delimiter: call.arguments[0].text };
}
function jsonPath(node: ts.CallExpression): Scope | undefined {
  const ts = compiler();
  const parse = node.parent;
  if (
    !ts.isCallExpression(parse) ||
    parse.expression.getText() !== "JSON.parse" ||
    parse.arguments.length !== 1 ||
    parse.arguments[0] !== node
  )
    return;
  let expr: ts.Node = parse;
  const keys: string[] = [];
  while (ts.isPropertyAccessExpression(expr.parent) && expr.parent.expression === expr) {
    keys.push(expr.parent.name.text);
    expr = expr.parent;
  }
  if (keys.length) return { kind: "json", keys };
}
export function inferScope(file: string, code: string, line: number): Scope | undefined {
  const ts = compiler();
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  if ((tree as ts.SourceFile & { parseDiagnostics?: unknown[] }).parseDiagnostics?.length) return;
  const calls: ts.CallExpression[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && /(?:^|\.)readFile(?:Sync)?$/.test(node.expression.getText()))
      calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  if (calls.length !== 1 || /\beval\b|\bFunction\b/.test(code)) return;
  const call = calls[0],
    enc = call.arguments[1];
  if (
    call.arguments.length !== 2 ||
    !ts.isStringLiteral(enc) ||
    !/^utf-?8$/i.test(enc.text) ||
    tree.getLineAndCharacterOfPosition(call.arguments[0].getStart()).line + 1 !== line
  )
    return;
  const name = call.expression.getText();
  const imported = tree.statements.some((s) => {
    if (
      !ts.isImportDeclaration(s) ||
      !ts.isStringLiteral(s.moduleSpecifier) ||
      !["fs", "node:fs"].includes(s.moduleSpecifier.text) ||
      s.importClause?.isTypeOnly
    )
      return false;
    const bindings = s.importClause?.namedBindings;
    if (name === "readFileSync")
      return (
        bindings &&
        ts.isNamedImports(bindings) &&
        bindings.elements.some((e) => e.name.text === name && !e.propertyName && !e.isTypeOnly)
      );
    return s.importClause?.name && name === s.importClause.name.text + ".readFileSync";
  });
  if (!imported) return;
  const json = jsonPath(call);
  if (json) return json;
  const id = binding(call);
  if (!id) return;
  const refs = uses(tree, id.text).filter((x) => x !== id);
  if (refs.length !== 1) return;
  const input = refs[0],
    first = splitIndex(input, "1");
  if (first) {
    const second = splitIndex(first.access, "0");
    if (second) return { kind: "section", start: first.delimiter, end: second.delimiter };
  }
  const exec = input.parent;
  if (
    !ts.isCallExpression(exec) ||
    exec.arguments[0] !== input ||
    exec.arguments.length !== 1 ||
    !ts.isPropertyAccessExpression(exec.expression) ||
    exec.expression.name.text !== "exec" ||
    !ts.isRegularExpressionLiteral(exec.expression.expression)
  )
    return;
  const pattern = exec.expression.expression.getText();
  const prefix = "/class ",
    suffix = String.raw`\b[\s\S]*?(?=\nclass |\n@|$)/`;
  if (!pattern.startsWith(prefix) || !pattern.endsWith(suffix)) return;
  const className = pattern.slice(prefix.length, -suffix.length);
  if (!/^[A-Za-z_]\w*$/.test(className)) return;
  const result = binding(exec);
  if (!result) return;
  for (const ref of uses(tree, result.text)) {
    const p = ref.parent;
    if (
      ref === result ||
      (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken) ||
      (ts.isElementAccessExpression(p) && p.expression === ref && p.argumentExpression.getText() === "0")
    )
      continue;
    return;
  }
  return { kind: "class", name: className };
}
function value(s: Scope, text: string) {
  if (text.includes("\0")) return;
  if (s.kind === "json") {
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch {
      return;
    }
    for (const k of s.keys) {
      if (!v || typeof v !== "object" || Array.isArray(v) || !Object.hasOwn(v, k)) return;
      v = (v as Record<string, unknown>)[k];
    }
    if (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return v;
    return;
  }
  if (s.kind === "section") {
    const at = text.indexOf(s.start);
    if (at < 0 || at !== text.lastIndexOf(s.start)) return;
    const a = at + s.start.length,
      b = text.indexOf(s.end, a);
    return b > a ? text.slice(a, b) : undefined;
  }
  const token = "class " + s.name;
  const start = text.indexOf(token);
  if (start < 0 || start !== text.lastIndexOf(token) || (start > 0 && text[start - 1] !== "\n")) return;
  const tail = text.slice(start);
  if (!/^class [A-Za-z_]\w*[(:]/.test(tail) || !["(", ":"].includes(tail[token.length])) return;
  const stop = tail.search(/\nclass |\n@/);
  return stop < 0 ? tail : tail.slice(0, stop);
}
export function equivalent(scope: Scope, old: string, current: string) {
  const a = value(scope, old),
    b = value(scope, current);
  return a !== undefined && b !== undefined && Object.is(a, b);
}
export function assess(repo: string, base: string, head: string, plan: ReturnType<typeof fileImpact>, index = selectionIndex(repo)) {
  const findings = [];
  if (!plan.eligible.length) return [];
  const before = index.files(base),
    after = index.files(head);
  const cache = new Map<string, string>();
  function read(id: string) {
    if (!cache.has(id)) cache.set(id, gitBlobs(repo, [id], true)[0]);
    return cache.get(id)!;
  }
  for (const source of plan.eligible) {
    const refs = plan.evidence.filter((r) => r.source === source);
    const oid = after.get(source);
    if (refs.length !== 1 || refs[0].kind !== "file-read" || !oid || oid !== before.get(source)) continue;
    const { file, line } = refs[0];
    const a = before.get(file),
      b = after.get(file);
    if (!a || !b || a === b) continue;
    try {
      const scope = inferScope(source, read(oid), line);
      if (scope)
        findings.push({
          source,
          file,
          line,
          kind: scope.kind,
          unchanged: equivalent(scope, read(a), read(b)),
          before: a,
          after: b,
        });
    } catch {
      /* Failed interpretation always keeps the file-level test. */
    }
  }
  return findings;
}
