import type ts from "typescript";
import { compiler } from "./compiler.ts";
import { posix as path } from "node:path";

function expand(pattern: string): string[] {
  let parts = [""];
  for (const token of pattern.split(/(\{[^{}]+\})/)) {
    const group = token.startsWith("{") && token.endsWith("}");
    const values = group ? token.slice(1, -1).split(",") : [token];
    if (group && (values.length < 2 || values.some((v) => !/^[-.a-z0-9_]+$/i.test(v)))) return [];
    if (values.length * parts.length > 32) return [];
    parts = parts.flatMap((p) => values.map((v) => p + v));
  }
  return parts.some((p) => /[{}]/.test(p)) ? [] : parts;
}
export function globPatterns(call: ts.CallExpression, file: string, project: string, cwd?: string[]) {
  const ts = compiler();
  const arg = call.arguments[0];
  const inputs = arg && ts.isArrayLiteralExpression(arg) ? [...arg.elements] : [arg];
  return compilePatterns(inputs.map(v => v && ts.isStringLiteralLike(v) ? v.text : undefined), file, project, cwd);
}

export function compilePatterns(inputs: (string | undefined)[], file: string, project: string, cwd?: string[]) {
  const include: string[] = [],
    exclude: string[] = [];
  let partial = false;
  for (const v of inputs) {
    if (!v) {
      partial = true;
      continue;
    }
    const neg = !cwd && v.startsWith("!");
    const raw = neg ? v.slice(1) : v;
    if (
      (cwd ? !cwd.length || raw.startsWith("/") || raw.startsWith("!") : !/^(?:\.\.?\/|\/)/.test(raw)) ||
      /[\\\[\]()!\x00]/.test(raw) ||
      raw.length > 512 ||
      raw.split("/").some((s) => s.includes("**") && s !== "**")
    ) {
      partial = true;
      continue;
    }
    const alternatives = expand(raw);
    if (!alternatives.length) partial = true;
    for (const alt of alternatives) {
      const bases = cwd ?? [alt.startsWith("/") ? project : path.dirname(file)];
      for (const base of bases) {
        const normalized = path.join(base, alt);
        if (normalized.startsWith("../") || normalized === ".." || !alt) {
          partial = true;
          continue;
        }
        (neg ? exclude : include).push(normalized);
      }
    }
  }
  return { include, exclude, partial: partial || !include.length };
}

export function globHit(file: string, patterns: ReturnType<typeof globPatterns>) {
  const hit = (pattern: string) => path.matchesGlob(file, pattern);
  return patterns.include.some(hit) && !patterns.exclude.some(hit);
}

// Restrict hints to simple synchronous walkers with a single file-collection branch.
// Never compile or evaluate a regex from the test.
export function walkerFilter(call: ts.CallExpression) {
  const ts = compiler();
  const loop = call.parent;
  if (
    !ts.isForOfStatement(loop) ||
    loop.expression !== call ||
    !ts.isBlock(loop.statement) ||
    !ts.isVariableDeclarationList(loop.initializer)
  )
    return;
  const entry = loop.initializer.declarations[0]?.name;
  if (!entry || !ts.isIdentifier(entry)) return;
  const stmts = loop.statement.statements;
  if (stmts.length !== 2 || !ts.isVariableStatement(stmts[0]) || !ts.isIfStatement(stmts[1])) return;
  const variable = stmts[0].declarationList.declarations[0];
  if (!ts.isIdentifier(variable.name) || !variable.initializer || !ts.isCallExpression(variable.initializer))
    return;
  const join = variable.initializer;
  if (
    !/^(path\.)?join$/.test(join.expression.getText()) ||
    join.arguments.length !== 2 ||
    join.arguments[1].getText() !== entry.text ||
    join.arguments[0].getText() !== call.arguments[0]?.getText()
  )
    return;
  const branch = stmts[1],
    other = branch.elseStatement;
  if (
    branch.expression.getText() !== "statSync(" + variable.name.text + ").isDirectory()" ||
    !other ||
    !ts.isIfStatement(other) ||
    other.elseStatement
  )
    return;
  const body = other.thenStatement;
  if (!ts.isBlock(body) || body.statements.length !== 1 || !ts.isExpressionStatement(body.statements[0]))
    return;
  const push = body.statements[0].expression;
  if (
    !ts.isCallExpression(push) ||
    !ts.isPropertyAccessExpression(push.expression) ||
    push.expression.name.text !== "push" ||
    push.arguments.length !== 1 ||
    push.arguments[0].getText() !== variable.name.text
  )
    return;
  function literal(n: ts.Expression, op: string) {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === op &&
      n.expression.expression.getText() === entry.getText() &&
      n.arguments.length === 1 &&
      ts.isStringLiteralLike(n.arguments[0])
    )
      return n.arguments[0].text;
  }
  let cond = other.expression;
  let omit: string | undefined;
  if (ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    if (ts.isPrefixUnaryExpression(cond.right) && cond.right.operator === ts.SyntaxKind.ExclamationToken)
      omit = literal(cond.right.operand, "includes");
    if (!omit) return;
    cond = cond.left;
  }
  const suffix = literal(cond, "endsWith");
  if (suffix) return { suffixes: [suffix], omit };
  if (
    ts.isCallExpression(cond) &&
    cond.expression.getText() === "/\\.tsx?$/.test" &&
    cond.arguments.length === 1 &&
    cond.arguments[0].getText() === entry.text
  )
    return { suffixes: [".ts", ".tsx"], omit };
}
