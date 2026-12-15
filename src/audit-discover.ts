import { trackedFiles } from "./git-tree.ts";
export { trackedFiles } from "./git-tree.ts";
import { localFileReaders } from "./fixture-reader.ts";
import path from "node:path";
import type ts from "typescript";
import { compiler, isImportMetaDirname, mayEscapeAscii } from "./compiler.ts";
import { gitBlobs, spawnSync } from "./proc.ts";

export interface Candidate {
  file: string;
  source: string;
  line: number;
  other_runner?: { module: string; line: number };
  kind: "snapshot" | "file-read";
}

// Resolve only complete literal paths. Keep constants in their lexical block,
// and hide outer bindings when a nested declaration or parameter shadows them.
function staticPath(
  input: ts.Expression, source: string, cwd: string, depth = 0,
  accept: "read" | "path" | "url" = "read",
): string | undefined {
  const ts = compiler();
  if (depth > 6) return;
  if (accept === "path" && isImportMetaDirname(input)) return path.posix.dirname(source);
  if (ts.isIdentifier(input)) {
    let child: ts.Node = input;
    for (let scope = child.parent; scope; child = scope, scope = scope.parent) {
      if (ts.isFunctionLike(scope) && scope.parameters.some(p => !ts.isIdentifier(p.name) || p.name.text === input.text))
        return;
      // A table-driven test can close over an outer const. Cross only a
      // simple, distinct loop binding. Destructuring may hide the name.
      if (ts.isForOfStatement(scope)) {
        const init = scope.initializer;
        if (!ts.isVariableDeclarationList(init) || !(init.flags & ts.NodeFlags.Const) ||
            init.declarations.length !== 1) return;
        const binding = init.declarations[0].name;
        if (!ts.isIdentifier(binding) || binding.text === input.text) return;
      }
      if (ts.isCatchClause(scope) || ts.isForStatement(scope) || ts.isForInStatement(scope))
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
          return staticPath(d.initializer, source, cwd, depth + 1, accept);
        }
      }
    }
    return;
  }
  // A read accepts a URL object or a filesystem path. Path helpers require
  // conversion first. Keep this distinction through every const binding.
  if (ts.isNewExpression(input) && input.expression.getText() === "URL") {
    if (accept === "path" || input.arguments?.length !== 2 ||
        input.arguments[1].getText() !== "import.meta.url") return;
    const rel = input.arguments[0];
    if (!ts.isStringLiteralLike(rel) || !rel.text || rel.text.startsWith("/") ||
        /[:?#%\\\0]/.test(rel.text)) return;
    return path.posix.join(path.posix.dirname(source), rel.text);
  }
  if (accept === "url") return input.getText() === "import.meta.url" ? source : undefined;
  if (!ts.isCallExpression(input)) return;
  const op = input.expression.getText();
  if (op === "fileURLToPath" && input.arguments.length === 1)
    return staticPath(input.arguments[0], source, cwd, depth + 1, "url");
  if ((op === "dirname" || op === "path.dirname") && input.arguments.length === 1) {
    const file = staticPath(input.arguments[0], source, cwd, depth + 1, "path");
    // The synthetic repo root has no known parent.
    if (!file || file === "." || file === ".." || file.startsWith("../")) return;
    return path.posix.dirname(file);
  }
  if (!/^(path\.)?(join|resolve)$/.test(op) || input.arguments.length < 2) return;
  const [root, ...parts] = input.arguments;
  const base = root.getText() === "__dirname" ? path.posix.dirname(source)
    : root.getText() === "process.cwd()" ? cwd : staticPath(root, source, cwd, depth + 1, "path");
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
  const localReader = localFileReaders(tree);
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
      if (input && (name === "readFileSync" || name === "readFile") && !ts.isStringLiteralLike(input)) {
        const file = staticPath(input, source, cwd);
        if (file && file !== source && file !== ".." && !file.startsWith("../")) {
          const evidence = ts.isNewExpression(input) ? input.arguments?.[0] ?? input : input;
          const line = tree.getLineAndCharacterOfPosition(evidence.getStart(tree)).line + 1;
          found.push({ file, source, line, kind: "file-read" });
        }
      }
      if (
        input &&
        ts.isStringLiteralLike(input) &&
        input.text &&
        !path.posix.isAbsolute(input.text) &&
        !input.text.includes("\\")
      ) {
        const wrapped = node.arguments.length === 1 && !/^[a-z]:/i.test(input.text) &&
          !input.text.includes("\0") && ts.isIdentifier(callee) && localReader?.(callee);
        if (wrapped || snapshot || name === "readFileSync" || name === "readFile") {
          const file = path.posix.normalize(path.posix.join(snapshot ? path.posix.dirname(source) : cwd, input.text));
          if (!file.startsWith("../") && file !== ".." && file !== source) {
            const line = tree.getLineAndCharacterOfPosition(input.getStart(tree)).line + 1;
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

// Speculative reads after the requested limit must not turn a successful
// plan into an error. On a rejected batch, resume the original lazy reads
// in Git order, with the same per-file limit.
function* suiteSources(repo: string, tracked: Map<string, string>, isSuite: RegExp) {
  const suites = [...tracked].filter(([file]) => isSuite.test(file));
  for (let i = 0; i < suites.length; i += 64) {
    const batch = suites.slice(i, i + 64);
    let blobs: string[] | undefined;
    try {
      blobs = gitBlobs(repo, batch.map(([, oid]) => oid));
    } catch {
      // A later oversized or missing blob might never be needed.
    }
    for (const [index, [file, oid]] of batch.entries()) {
      if (blobs) yield { file, code: blobs[index] };
      else {
        const blob = spawnSync(["git", "cat-file", "blob", oid], { cwd: repo, maxBuffer: 8 * 1024 * 1024 });
        if (blob.exitCode) throw new Error("cannot read test source within the discovery size limit");
        yield { file, code: blob.stdout };
      }
    }
  }
}

export function discover(repo: string, base: string, limit: number): Candidate[] {
  const tracked = trackedFiles(repo, base);
  const candidates = new Map<string, Candidate>();
  const isSuite = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\/.*\.[cm]?[jt]sx?$)/;
  for (const { file, code } of suiteSources(repo, tracked, isSuite)) {
    // Only rule out impossible sources. The AST remains the sole source of
    // candidates, including for escaped identifiers and ambiguous escapes.
    if (!/readFile|toMatchFileSnapshot|[mM]atchSnapshot|toThrowErrorMatchingSnapshot/.test(code) &&
        !mayEscapeAscii(code)) continue;
    for (const ref of references(file, code)) {
      if (!tracked.has(ref.file) || isSuite.test(ref.file) || candidates.has(ref.file)) continue;
      if (ref.file.split("/").some((s) => s === ".git" || s === "node_modules")) continue;
      candidates.set(ref.file, ref);
      if (candidates.size === limit) return [...candidates.values()];
    }
  }
  return [...candidates.values()];
}
