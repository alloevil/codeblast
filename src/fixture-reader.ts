import type ts from "typescript";
import { posix as path } from "node:path";
import { compiler, mayEscapeAscii } from "./compiler.ts";

// Bind one virtual source only. No filesystem resolution or project execution.
export function bindSource(file: string, code: string) {
  const ts = compiler();
  const opts = { noLib: true, noResolve: true, allowJs: true, target: ts.ScriptTarget.Latest };
  const tree = ts.createSourceFile(file, code, opts.target, true);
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
