import path from "node:path";
import ts from "typescript";
import { spawnSync } from "./proc";

export interface Candidate {
  file: string;
  source: string;
  line: number;
  other_runner?: { module: string; line: number };
  kind: "snapshot" | "file-read";
}

/** Recognize hints, not proven dependencies. A miss still needs the full experiment. */
export function references(source: string, code: string, cwd = "."): Candidate[] {
  const tree = ts.createSourceFile(source, code, ts.ScriptTarget.Latest, true);
  const found: Candidate[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ts.isIdentifier(callee)
          ? callee.text
          : "";
      const input = node.arguments[0];
      const snapshot = name === "toMatchFileSnapshot";
      let local = snapshot;
      let arg = input;
      let relative: string | undefined;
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
      if (
        !snapshot &&
        input &&
        ts.isCallExpression(input) &&
        /^(path\.)?(join|resolve)$/.test(input.expression.getText(tree)) &&
        input.arguments.length >= 2 &&
        input.arguments[0].getText(tree) === "__dirname"
      ) {
        // Only fold complete literal paths. A partial prefix can point at
        // an unrelated tracked file, especially for resolve() with an absolute tail.
        const parts = input.arguments.slice(1);
        if (
          parts.every(
            (p): p is ts.StringLiteralLike =>
              ts.isStringLiteralLike(p) && !!p.text && !/^(?:[/]|[a-z]:)|[\\\0]/i.test(p.text),
          )
        ) {
          arg = parts[0];
          relative = parts.map((part) => part.text).join("/");
          local = true;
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
          const file = path.posix.normalize(path.posix.join(local ? path.posix.dirname(source) : cwd, relative ?? arg.text));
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
  for (const stmt of tree.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      stmt.importClause?.isTypeOnly ||
      !ts.isStringLiteral(stmt.moduleSpecifier)
    )
      continue;
    const name = stmt.moduleSpecifier.text;
    if (["node:test", "bun:test", "@playwright/test", "@jest/globals"].includes(name)) {
      for (const c of found)
        c.other_runner = { module: name, line: tree.getLineAndCharacterOfPosition(stmt.getStart(tree)).line + 1 };
      break;
    }
  }
  return found;
}

export function trackedFiles(repo: string, base: string) {
  const list = spawnSync(["git", "ls-tree", "-rz", "--full-tree", base], { cwd: repo });
  if (list.exitCode) throw new Error("cannot read Git tree");
  const tracked = new Map<string, string>();
  for (const row of list.stdout.split("\0")) {
    const match = /^(?:100644|100755) blob ([a-f0-9]+)\t(.+)$/s.exec(row);
    if (match) tracked.set(match[2], match[1]);
  }
  return tracked;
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
