import { trackedFiles } from "./git-tree.ts";
export { trackedFiles } from "./git-tree.ts";
import path from "node:path";
import type ts from "typescript";
import { compiler } from "./compiler.ts";
import { spawnSync } from "./proc.ts";

export interface Candidate {
  file: string;
  source: string;
  line: number;
  other_runner?: { module: string; line: number };
  kind: "snapshot" | "file-read";
}

// Resolve only complete literal paths. Keep constants in their lexical block,
// and hide outer bindings when a nested declaration or parameter shadows them.
function staticPath(input: ts.Expression, source: string, cwd: string, depth = 0): string | undefined {
  const ts = compiler();
  if (depth > 6) return;
  if (ts.isIdentifier(input)) {
    let child: ts.Node = input;
    for (let scope = child.parent; scope; child = scope, scope = scope.parent) {
      if (ts.isFunctionLike(scope) && scope.parameters.some(p => !ts.isIdentifier(p.name) || p.name.text === input.text))
        return;
      if (ts.isCatchClause(scope) || ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope))
        return;
      if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
      for (const stmt of scope.statements) {
        if (!ts.isVariableStatement(stmt)) continue;
        for (const d of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(d.name)) {
            if (d.name.getText().includes(input.text)) return;
            continue;
          }
          if (d.name.text !== input.text) continue;
          if (!(stmt.declarationList.flags & ts.NodeFlags.Const) || !d.initializer || d.end > child.pos) return;
          return staticPath(d.initializer, source, cwd, depth + 1);
        }
      }
    }
    return;
  }
  if (!ts.isCallExpression(input) || !/^(path\.)?(join|resolve)$/.test(input.expression.getText())
      || input.arguments.length < 2) return;
  const [root, ...parts] = input.arguments;
  const base = root.getText() === "__dirname" ? path.posix.dirname(source)
    : root.getText() === "process.cwd()" ? cwd : staticPath(root, source, cwd, depth + 1);
  if (!base || !parts.every((p): p is ts.StringLiteralLike =>
    ts.isStringLiteralLike(p) && !!p.text && !/^(?:[/]|[a-z]:)|[\\\0]/i.test(p.text))) return;
  return path.posix.join(base, ...parts.map(p => p.text));
}

/** Recognize hints, not proven dependencies. A miss still needs the full experiment. */
export function references(source: string, code: string, cwd = "."): Candidate[] {
  return scanReader(source, code, cwd).refs;
}

export function defaultSnapshot(source: string) {
  return path.posix.join(path.posix.dirname(source), "__snapshots__", path.posix.basename(source) + ".snap");
}

// The matching imports and paths belong to the same revision. Return small
// facts together so the file index need not parse or retain a second tree.
export function scanReader(source: string, code: string, cwd: string) {
  const ts = compiler();
  const tree = ts.createSourceFile(source, code, ts.ScriptTarget.Latest, true);
  const found: Candidate[] = [];
  let conventional = false;
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ts.isIdentifier(callee)
          ? callee.text
          : "";
      // All default snapshot keys in a suite share a file. A label passed to
      // the matcher is a key, never a path. Consumers verify Git membership.
      if (!conventional && ts.isPropertyAccessExpression(callee) &&
          ["toMatchSnapshot", "matchSnapshot", "toThrowErrorMatchingSnapshot"].includes(name)) {
        const file = defaultSnapshot(source);
        const line = tree.getLineAndCharacterOfPosition(callee.name.getStart(tree)).line + 1;
        found.push({ file, source, line, kind: "snapshot" });
        conventional = true;
      }
      const input = node.arguments[0];
      const snapshot = name === "toMatchFileSnapshot";
      let local = snapshot;
      let arg = input;
      if (
        !snapshot &&
        input &&
        ts.isNewExpression(input) &&
        input.expression.getText(tree) === "URL" &&
        input.arguments?.length === 2 &&
        input.arguments[1].getText(tree) === "import.meta.url"
      ) {
        arg = input.arguments[0];
        if (!ts.isStringLiteralLike(arg) || /[:?#%]/.test(arg.text)) return;
        local = true;
      }
      if (input && (name === "readFileSync" || name === "readFile") && !ts.isStringLiteralLike(input)) {
        const file = staticPath(input, source, cwd);
        if (file && file !== source && file !== ".." && !file.startsWith("../")) {
          const line = tree.getLineAndCharacterOfPosition(input.getStart(tree)).line + 1;
          found.push({ file, source, line, kind: "file-read" });
        }
      }
      if (
        arg &&
        ts.isStringLiteralLike(arg) &&
        arg.text &&
        !path.posix.isAbsolute(arg.text) &&
        !arg.text.includes("\\")
      ) {
        if (snapshot || name === "readFileSync" || name === "readFile") {
          const file = path.posix.normalize(path.posix.join(local ? path.posix.dirname(source) : cwd, arg.text));
          if (!file.startsWith("../") && file !== ".." && file !== source) {
            const line = tree.getLineAndCharacterOfPosition(arg.getStart(tree)).line + 1;
            found.push({ file, source, line, kind: snapshot ? "snapshot" : "file-read" });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  let vitest = false;
  for (const stmt of tree.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      stmt.importClause?.isTypeOnly ||
      !ts.isStringLiteral(stmt.moduleSpecifier)
    )
      continue;
    const name = stmt.moduleSpecifier.text;
    if (name === "vitest") vitest = true;
    if (["node:test", "bun:test", "@playwright/test", "@jest/globals"].includes(name)) {
      for (const c of found)
        c.other_runner = { module: name, line: tree.getLineAndCharacterOfPosition(stmt.getStart(tree)).line + 1 };
      break;
    }
  }
  return { refs: found, vitest: vitest && found.length > 0 };
}

export function discover(repo: string, base: string, limit: number): Candidate[] {
  const tracked = trackedFiles(repo, base);
  const candidates = new Map<string, Candidate>();
  const isSuite = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\/.*\.[cm]?[jt]sx?$)/;
  for (const [file, oid] of tracked) {
    if (!isSuite.test(file)) continue;
    const blob = spawnSync(["git", "cat-file", "blob", oid], { cwd: repo, maxBuffer: 8 * 1024 * 1024 });
    if (blob.exitCode) throw new Error("cannot read test source within the discovery size limit");
    for (const ref of references(file, blob.stdout)) {
      if (!tracked.has(ref.file) || isSuite.test(ref.file) || candidates.has(ref.file)) continue;
      if (ref.file.split("/").some((s) => s === ".git" || s === "node_modules")) continue;
      candidates.set(ref.file, ref);
      if (candidates.size === limit) return [...candidates.values()];
    }
  }
  return [...candidates.values()];
}
