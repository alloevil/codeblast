import type ts from "typescript";
import { posix as path } from "node:path";
import { compiler, mayEscapeAscii } from "./compiler.ts";

// Bind one virtual source only. No filesystem resolution or project execution.
export function bindSource(file: string, code: string, parsed?: ts.SourceFile) {
  const ts = compiler();
  const opts = { noLib: true, noResolve: true, allowJs: true, target: ts.ScriptTarget.Latest };
  const tree = parsed ?? ts.createSourceFile(file, code, opts.target, true);
  const checker = ts
    .createProgram([file], opts, {
      getSourceFile: (n) => (n === file ? tree : undefined),
      fileExists: (n) => n === file,
      readFile: () => undefined,
      getCurrentDirectory: () => "",
      getDefaultLibFileName: () => "",
      writeFile: () => {},
      getDirectories: () => [],
      getCanonicalFileName: (x) => x,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => "\n",
    })
    .getTypeChecker();
  return { tree, checker };
}

type Read = { helper: string; line: number; dir: string };

// Recognize an exported function reading a single filename relative to its
// own module. Both the fs import and template argument must bind locally.
export function fixtureExports(helper: string, code: string) {
  const readers = new Map<string, Read[]>();
  if (code.length > 128 * 1024 || !code.includes("import.meta.url") ||
      (!code.includes("readFile") && !mayEscapeAscii(code))) return readers;
  const ts = compiler();
  const { tree, checker } = bindSource(helper, code);
  const decl = (n: ts.Node) => checker.getSymbolAtLocation(n)?.declarations?.[0];
  for (const fn of tree.statements) {
    if (!ts.isFunctionDeclaration(fn) || !fn.body || !fn.name ||
        !fn.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const param = fn.parameters[0];
    if (!param || !ts.isIdentifier(param.name) || param.dotDotDotToken) continue;
    const reads: Read[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) return;
      ts.forEachChild(node, visit);
      if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return;
      const d = decl(node.expression);
      if (!d || !ts.isImportSpecifier(d) || d.isTypeOnly || d.parent.parent.isTypeOnly ||
          !["readFile", "readFileSync"].includes((d.propertyName ?? d.name).text)) return;
      const imp = d.parent.parent.parent;
      if (!ts.isImportDeclaration(imp) || !ts.isStringLiteral(imp.moduleSpecifier) ||
          !/^(?:node:)?fs(?:\/promises)?$/.test(imp.moduleSpecifier.text)) return;
      const url = node.arguments[0];
      if (!url || !ts.isNewExpression(url) || !ts.isIdentifier(url.expression) ||
          url.expression.text !== "URL" || decl(url.expression) || url.arguments?.length !== 2 ||
          url.arguments[1].getText(tree) !== "import.meta.url") return;
      const template = url.arguments[0];
      if (!ts.isTemplateExpression(template) || template.templateSpans.length !== 1) return;
      const {expression, literal} = template.templateSpans[0];
      const prefix = template.head.text;
      if (!ts.isIdentifier(expression) || decl(expression) !== param || literal.text ||
          !prefix.endsWith("/") || prefix.startsWith("/") || /[\\?#%:\x00-\x1f]/.test(prefix)) return;
      const dir = path.join(path.dirname(helper), prefix);
      if (dir.startsWith("../") || dir === "..") return;
      reads.push({ helper, line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, dir });
    };
    visit(fn.body);
    if (reads.length) readers.set(fn.name.text, reads);
  }
  return readers;
}

// Match a single-purpose local wrapper, e.g.
// const read = p => readFileSync(resolve(process.cwd(), p), "utf8").
// Bind only when the body has this shape. A name match alone is insufficient.
export function localFileReaders(tree: ts.SourceFile) {
  const ts = compiler();
  if (!tree.text.includes("cwd") && !mayEscapeAscii(tree.text)) return;
  let checker: ts.TypeChecker | undefined;
  const readers = new Set<ts.Declaration>();
  const decl = (node: ts.Node) => checker?.getSymbolAtLocation(node)?.declarations?.[0];
  function imported(id: ts.Expression, module: string, name: string) {
    if (!ts.isIdentifier(id)) return false;
    const d = decl(id);
    if (!d || !ts.isImportSpecifier(d) || d.isTypeOnly || d.parent.parent.isTypeOnly ||
        (d.propertyName ?? d.name).text !== name) return false;
    const imp = d.parent.parent.parent;
    return ts.isImportDeclaration(imp) && ts.isStringLiteral(imp.moduleSpecifier) &&
      [module, "node:" + module].includes(imp.moduleSpecifier.text);
  }
  for (const stmt of tree.statements) {
    if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const variable of stmt.declarationList.declarations) {
      const fn = variable.initializer;
      if (!ts.isIdentifier(variable.name) || !fn || !ts.isArrowFunction(fn) ||
          fn.parameters.length !== 1 || !ts.isCallExpression(fn.body)) continue;
      const param = fn.parameters[0];
      const root = fn.body.arguments[0];
      if (!ts.isIdentifier(param.name) || param.dotDotDotToken || !root ||
          !ts.isCallExpression(root) || root.arguments.length !== 2) continue;
      const [cwd, arg] = root.arguments;
      if (!ts.isIdentifier(arg) || !ts.isCallExpression(cwd) || cwd.arguments.length ||
          !ts.isPropertyAccessExpression(cwd.expression) || cwd.expression.name.text !== "cwd") continue;
      const proc = cwd.expression.expression;
      if (!ts.isIdentifier(proc) || proc.text !== "process") continue;
      checker ??= bindSource(tree.fileName, tree.text, tree).checker;
      if (!decl(proc) && decl(arg) === param && imported(root.expression, "path", "resolve") &&
          imported(fn.body.expression, "fs", "readFileSync")) readers.add(variable);
    }
  }
  if (!readers.size) return;
  return (id: ts.Identifier) => {
    const d = decl(id);
    return !!d && readers.has(d) && d.end < id.getStart(tree);
  };
}
