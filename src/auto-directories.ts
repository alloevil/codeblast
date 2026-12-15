import { bindSource, fixtureExports } from "./fixture-reader.ts";
import { snapshotGlob, snapshotHits } from "./snapshot-glob.ts";
import { compilePatterns, globPatterns, globHit, walkerFilter } from "./scan-patterns.ts";
import type ts from "typescript";
import { compiler, isImportMetaDirname, mayEscapeAscii } from "./compiler.ts";
import { posix as path } from "node:path";
import { selectionIndex } from "./selection-index.ts";
import type { fileImpact } from "./file-impact";

// Only read simple exported directory constants from a single tracked helper.
// Never invoke the target's resolver, import a module or follow re-exports.
function directoryExports(file: string, code: string) {
  const ts = compiler();
  const roots = new Map<string, string>();
  if (code.length > 128 * 1024 || !code.includes("import.meta.dirname")) return roots;
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const paths = new Set<string>();
  for (const stmt of tree.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier) ||
        !["node:path", "path"].includes(stmt.moduleSpecifier.text) || stmt.importClause?.isTypeOnly) continue;
    const bindings = stmt.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const spec of bindings.elements)
      if (!spec.isTypeOnly && ["resolve", "join"].includes((spec.propertyName ?? spec.name).text))
        paths.add(spec.name.text);
  }
  for (const stmt of tree.statements) {
    if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const) ||
        !stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const {name, initializer: init} of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(name) || !init || !ts.isCallExpression(init) ||
          !ts.isIdentifier(init.expression) || !paths.has(init.expression.text)) continue;
      const [dir, ...parts] = init.arguments;
      if (parts.length > 32 || dir?.getText(tree) !== "import.meta.dirname" ||
          !parts.every((p): p is ts.StringLiteralLike =>
            ts.isStringLiteralLike(p) && !/^(?:[/]|[a-z]:)|[\\\0]/i.test(p.text))) continue;
      const root = path.resolve("/repo", path.dirname(file), ...parts.map(p => p.text));
      if (root === "/repo" || root.startsWith("/repo/")) roots.set(name.text, root);
    }
  }
  return roots;
}

type Lookup = (specifier: string, basename?: string) => {
  roots: ReturnType<typeof directoryExports>;
  readers: ReturnType<typeof fixtureExports>;
} | undefined;

export function inferDirectories(file: string, code: string, project: string, lookup?: Lookup) {
  const ts = compiler();
  const {tree, checker} = bindSource(file, code);
  const calls: ts.CallExpression[] = [];
  function visit(n: ts.Node) {
    if (ts.isCallExpression(n)) calls.push(n);
    ts.forEachChild(n, visit);
  }
  visit(tree);
  const sym = (n: ts.Node) => checker.getSymbolAtLocation(n);
  const decl = (n: ts.Node) => sym(n)?.declarations?.[0];
  function builtin(expr: ts.Expression) {
    const member = ts.isPropertyAccessExpression(expr);
    const id = member ? expr.expression : expr;
    if (!ts.isIdentifier(id)) return "";
    const d = decl(id);
    if (!d) return "";
    let name = "";
    if (member && (ts.isNamespaceImport(d) || ts.isImportClause(d))) name = expr.name.text;
    if (!member && ts.isImportSpecifier(d)) name = (d.propertyName ?? d.name).text;
    let p: ts.Node = d;
    while (p.parent && !ts.isImportDeclaration(p)) p = p.parent;
    return name &&
      ts.isImportDeclaration(p) &&
      !p.importClause?.isTypeOnly &&
      ts.isStringLiteral(p.moduleSpecifier)
      ? p.moduleSpecifier.text.replace(/^node:/, "") + "." + name
      : "";
  }
  const cwd = "/repo/" + (project === "." ? "" : project);
  const local = "/repo/" + file;
  const active = new Set<ts.Node>();
  let budget = 0;
  function values(n?: ts.Expression): string[] {
    if (!n || active.has(n) || active.size > 24 || ++budget > 2000) return [];
    active.add(n);
    try {
      return [...new Set(evaluate(n))].filter((x) => x.length < 4096).slice(0, 64);
    } finally {
      active.delete(n);
    }
  }
  // Follow literal arrays only. A string or an arbitrary object with a method
  // called map cannot establish which directory the callback receives.
  function arrayLiteral(n: ts.Expression, depth = 0): ts.ArrayLiteralExpression | undefined {
    if (depth > 16 || ++budget > 2000) return;
    if (ts.isArrayLiteralExpression(n)) return n;
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n))
      return arrayLiteral(n.expression, depth + 1);
    if (!ts.isIdentifier(n)) return;
    const d = decl(n);
    if (d && ts.isVariableDeclaration(d) &&
        ts.isIdentifier(d.name) && d.initializer && ts.isVariableDeclarationList(d.parent) &&
        d.parent.flags & ts.NodeFlags.Const)
      return arrayLiteral(d.initializer, depth + 1);
  }
  let expandRoots = false;
  let sawImport = false, followImports = false;
  function evaluate(n: ts.Expression): string[] {
    if (expandRoots) {
      if (ts.isNonNullExpression(n)) return values(n.expression);
      if (ts.isSpreadElement(n) && ts.isArrayLiteralExpression(n.parent))
        return values(arrayLiteral(n.expression));
      if (ts.isElementAccessExpression(n) && ts.isNumericLiteral(n.argumentExpression)) {
        const array = arrayLiteral(n.expression);
        const index = Number(n.argumentExpression.text);
        // A preceding spread changes positions. Never index the deduplicated values.
        if (!array || !Number.isInteger(index) || index >= array.elements.length ||
            array.elements.slice(0, index + 1).some(ts.isSpreadElement)) return [];
        return values(array.elements[index]);
      }
    }
    if (ts.isStringLiteralLike(n)) return /[\\\0]/.test(n.text) || n.text.startsWith("/") ? [] : [n.text];
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n))
      return values(n.expression);
    if (ts.isArrayLiteralExpression(n)) return n.elements.flatMap((x) => values(x));
    if (isImportMetaDirname(n)) return [path.dirname(local)];
    if (ts.isIdentifier(n)) {
      const d = decl(n);
      if (d && ts.isImportSpecifier(d) && !d.isTypeOnly && !d.parent.parent.isTypeOnly) {
        sawImport = true;
        if (!followImports) return [];
        const imp = d.parent.parent.parent;
        if (ts.isImportDeclaration(imp) && ts.isStringLiteral(imp.moduleSpecifier)) {
          const root = lookup?.(imp.moduleSpecifier.text)?.roots.get((d.propertyName ?? d.name).text);
          if (root) return [root];
        }
      }
      if (!d && n.text === "__dirname") return [path.dirname(local)];
      if (!d && n.text === "__filename") return [local];
      if (
        d &&
        ts.isVariableDeclaration(d) &&
        ts.isVariableDeclarationList(d.parent) &&
        d.parent.flags & ts.NodeFlags.Const
      ) {
        return values(ts.isForOfStatement(d.parent.parent) ? d.parent.parent.expression : d.initializer);
      }
      if (d && ts.isParameter(d)) {
        const fn = d.parent;
        if (expandRoots && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
            fn.parameters[0] === d && ts.isIdentifier(d.name) && !d.dotDotDotToken &&
            ts.isCallExpression(fn.parent) && fn.parent.arguments[0] === fn) {
          const method = fn.parent.expression;
          if (ts.isPropertyAccessExpression(method) && ["flatMap", "map", "forEach"].includes(method.name.text))
            return values(arrayLiteral(method.expression));
        }
        const name = ts.isFunctionDeclaration(fn)
          ? fn.name
          : (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(fn.parent)
            ? fn.parent.name
            : undefined;
        if (!name || !ts.isIdentifier(name) || !sym(name)) return [];
        const index = fn.parameters.indexOf(d);
        return calls
          .filter((c) => ts.isIdentifier(c.expression) && sym(c.expression) === sym(name))
          .flatMap((c) => values(c.arguments[index] ?? (expandRoots ? d.initializer : undefined)));
      }
    }
    if (
      ts.isNewExpression(n) &&
      n.expression.getText(tree) === "URL" &&
      n.arguments?.[1]?.getText(tree) === "import.meta.url"
    )
      return values(n.arguments[0])
        .filter((s) => !/[?#%:]/.test(s))
        .map((s) => path.resolve(path.dirname(local), s));
    if (!ts.isCallExpression(n)) return [];
    const op = builtin(n.expression);
    if (n.expression.getText(tree) === "process.cwd" && !n.arguments.length) return [cwd];
    if (op === "url.fileURLToPath")
      return n.arguments[0]?.getText(tree) === "import.meta.url" ? [local] : values(n.arguments[0]);
    if (op === "path.dirname") return values(n.arguments[0]).map((x) => path.dirname(x));
    if (op === "path.join" || op === "path.resolve") {
      let result = op === "path.join" ? [""] : [cwd];
      for (const arg of n.arguments) {
        const parts = values(arg);
        if (!parts.length || parts.length * result.length > 64) return [];
        result = result.flatMap((a) =>
          parts
            .map((b) => (op === "path.join" ? path.join(a, b) : path.resolve(a, b)))
            .filter((x) => x.length < 4096),
        );
      }
      return result;
    }
    return [];
  }
  const scans = [];
  // Use the caller's binding, but resolve the URL next to the helper.
  // Only a literal filename can select an exact input, never its siblings.
  function fixtures(call: ts.CallExpression) {
    const arg = call.arguments[0];
    if (!lookup || !ts.isIdentifier(call.expression) || !arg || !ts.isStringLiteralLike(arg) ||
        !arg.text || /[/\\?#%:\x00-\x1f]/.test(arg.text) || /^\.{1,2}$/.test(arg.text)) return;
    const d = decl(call.expression);
    if (!d || !ts.isImportSpecifier(d) || d.isTypeOnly || d.parent.parent.isTypeOnly) return;
    const imp = d.parent.parent.parent;
    if (!ts.isImportDeclaration(imp) || !ts.isStringLiteral(imp.moduleSpecifier)) return;
    const readers = lookup(imp.moduleSpecifier.text, arg.text)?.readers.get((d.propertyName ?? d.name).text);
    return readers?.map(({helper, line, dir}) => ({helper, line, file: path.join(dir, arg.text)}));
  }
  for (const call of calls) {
    for (const fixture of fixtures(call) ?? []) {
      scans.push({ test: file, line: tree.getLineAndCharacterOfPosition(call.getStart()).line + 1,
        roots: [] as string[], fixture });
    }
    const snapshot = snapshotGlob(call, checker, builtin, (dir) => {
      const roots = values(dir);
      return roots.length === 1 && roots[0] === path.dirname(local);
    });
    if (snapshot) {
      scans.push({ test: file, line: snapshot.line, roots: [] as string[], snapshot });
      continue;
    }
    if (
      ts.isPropertyAccessExpression(call.expression) &&
      call.expression.name.text === "glob" &&
      ts.isMetaProperty(call.expression.expression) &&
      call.expression.expression.getText(tree) === "import.meta"
    ) {
      const patterns = globPatterns(call, file, project);
      scans.push({
        test: file,
        line: tree.getLineAndCharacterOfPosition(call.getStart()).line + 1,
        roots: [] as string[],
        patterns,
      });
      continue;
    }
    const target = builtin(call.expression);
    const globby = target === "globby.globby" || target === "globby.globbySync";
    if (globby || ["fs.globSync", "fs.glob", "fs/promises.glob"].includes(target)) {
      budget = 0;
      const options = call.arguments[1];
      let dirs = [project];
      if (options && !ts.isArrowFunction(options) && !ts.isFunctionExpression(options)) {
        dirs = [];
        if (ts.isObjectLiteralExpression(options)) {
          const props = options.properties;
          const simple = globby && props.every(p => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) &&
            ["cwd", "dot", "absolute", "onlyFiles", "unique"].includes(p.name.text));
          const roots = props.filter(p => ts.isPropertyAssignment(p) && p.name.getText() === "cwd");
          if (simple && !roots.length) dirs = [project];
          if ((simple || props.length === 1) && roots.length === 1 && ts.isPropertyAssignment(roots[0])) {
            const prop = roots[0];
            dirs = values(prop.initializer)
              .map((v) => path.resolve(cwd, v))
              .filter((v) => v === "/repo" || v.startsWith("/repo/"))
              .map((v) => v.slice(6) || ".");
          }
        }
      }
      scans.push({
        test: file,
        line: tree.getLineAndCharacterOfPosition(call.getStart()).line + 1,
        roots: [] as string[],
        // globby has its own expansion and exclusion semantics. Discover positive
        // hints only, including patterns passed through local helper parameters.
        patterns: globby
          ? { ...compilePatterns(values(call.arguments[0]), file, project, dirs), partial: true }
          : globPatterns(call, file, project, dirs),
      });
      continue;
    }
    if (!["fs.readdirSync", "fs.readdir", "fs/promises.readdir"].includes(target)) continue;
    budget = 0;
    sawImport = false;
    const direct = values(call.arguments[0]);
    // Give array expansion a separate budget so it cannot displace existing
    // roots at a fan-out or traversal limit.
    expandRoots = true;
    budget = 0;
    const expanded = values(call.arguments[0]);
    // A third pass preserves all previous matches even at the fan-out limit.
    budget = 0;
    followImports = true;
    const imported = lookup && sawImport ? values(call.arguments[0]) : [];
    followImports = false;
    expandRoots = false;
    const roots = [...direct, ...expanded, ...imported]
      .map((s) => path.resolve(cwd, s))
      .filter((s) => s.startsWith("/repo/") && s !== path.resolve(cwd))
      .map((s) => s.slice(6));
    scans.push({
      test: file,
      line: tree.getLineAndCharacterOfPosition(call.getStart()).line + 1,
      roots: [...new Set(roots)].sort(),
      filter: walkerFilter(call),
    });
  }
  const modules = tree.statements
    .filter(ts.isImportDeclaration)
    .filter((s) => !s.importClause?.isTypeOnly)
    .map((s) => s.moduleSpecifier.getText(tree).slice(1, -1));
  return {
    scans,
    vitest:
      (modules.includes("vitest") || modules.includes("@effect/vitest")) &&
      !modules.some((m) => ["node:test", "bun:test", "@playwright/test", "@jest/globals"].includes(m)),
  };
}

// Only a literal first argument can be a fixture basename. Look at
// each call independently so quotes in comments cannot hide a candidate.
// Let TypeScript handle comments before the argument and escaped text.
function mayCallFixture(code: string, names: Set<string>, chars: Set<string>, asciiOnly: boolean) {
  if (!names.size || !code.includes("import") || !code.includes("from")) return false;
  for (const match of code.matchAll(/\(\s*(["'\x60]|\/[*/])/g)) {
    const quote = match[1];
    if (quote.length > 1) return true;
    const start = match.index + match[0].length;
    for (let i = start; i < code.length; i++) {
      const c = code[i];
      if (c === quote) {
        if (names.has(code.slice(start, i))) return true;
        break;
      }
      if (c === "\\") {
        // Numeric escapes and line continuations need the parser. Other
        // escapes give the next character or an ineligible control code.
        const next = code[i + 1];
        // mayEscapeAscii already handled Unicode escapes that can yield ASCII.
        if (next === "u" && asciiOnly) break;
        if ("\\nrtbfv".includes(next)) break;
        if (!next || /[xu0-9\r\n\u2028\u2029]/.test(next) || chars.has(next)) return true;
        break;
      }
      if (!chars.has(c)) break;
    }
  }
  return false;
}

export function addAuto(
  repo: string,
  project: string,
  base: string,
  head: string,
  changes: string[],
  plan: ReturnType<typeof fileImpact>,
  narrow = false,
  index = selectionIndex(repo),
) {
  const current = index.files(head);
  const changed = new Set(changes);
  // Include inputs removed at head.
  let tracked: Set<string> | undefined;
  // A test blob may stay identical while an imported root moves or disappears.
  const cache = new Map<string, Map<string, string | undefined>>();
  const helpers = new Map<string, NonNullable<ReturnType<Lookup>>>();
  const names = new Set(changes.map(c => path.basename(c)));
  // Match the UTF-16 units used by string indexing, including surrogate pairs.
  const asciiOnly = changes.every(file => !/[^\x00-\x7f]/.test(path.basename(file)));
  const chars = new Set<string>();
  for (const name of names) for (let i = 0; i < name.length; i++) chars.add(name[i]);
  const evidence = [];
  const prefix = project === "." ? "" : project + "/";
  const forced = new Set<string>();
  for (const [revision, files] of [
    ["head", current],
    ["base", index.files(base)],
  ] as const) {
    const entries = [...files].filter(
      ([f]) =>
        current.has(f) &&
        f.startsWith(prefix) &&
        !/(^|\/)node_modules\//.test(f) &&
        /\.(test|spec)\.[cm]?[jt]sx?$/.test(f),
    );
    for (let i = 0; i < entries.length; i += 64) {
      const part = entries.slice(i, i + 64).filter(([f, id]) => {
        const deps = cache.get(id + ":" + f);
        return !deps || [...deps].some(([name, blob]) => files.get(name) !== blob);
      });
      const sources = index.sources(part.map(([, id]) => id));
      for (const [j, [f, id]] of part.entries()) {
        const code = sources[j];
        const deps = new Map<string, string | undefined>();
        function lookup(spec: string, basename?: string) {
          if (basename && !names.has(basename)) return;
          if (!/^\.{1,2}\//.test(spec) || /[\\?#:\0]/.test(spec)) return;
          const stem = path.join(path.dirname(f), spec);
          if (stem === ".." || stem.startsWith("../") || /(^|\/)node_modules\//.test(stem)) return;
          // Prefer an exact .js file. When missing, remember that absence
          // and check for the corresponding TypeScript source.
          const candidates = stem.endsWith(".js") && !files.has(stem)
            ? [stem, stem.slice(0, -3) + ".ts"]
            : path.extname(stem) ? [stem] : [stem + ".ts", stem + ".js"];
          const matches = candidates.filter(file => {
            deps.set(file, files.get(file));
            return files.has(file);
          });
          if (matches.length !== 1 || !/\.[cm]?[jt]s$/.test(matches[0])) return;
          const file = matches[0], blob = files.get(file)!;
          const key = blob + ":" + file;
          let facts = helpers.get(key);
          if (!facts) {
            const [source] = index.sources([blob]);
            facts = { roots: directoryExports(file, source), readers: fixtureExports(file, source) };
            helpers.set(key, facts);
          }
          return facts;
        }
        const result = /readdir|glob(?!al)/.test(code) || mayEscapeAscii(code) ||
          mayCallFixture(code, names, chars, asciiOnly)
          ? inferDirectories(f, code, project, lookup)
          : { vitest: false, scans: [] };
        cache.set(id + ":" + f, deps);
        for (const scan of result.scans) {
          if (scan.fixture) {
            if (!changed.has(scan.fixture.file)) continue;
            // A deletion can leave both the caller and helper unchanged.
            if (!files.has(scan.fixture.file)) {
              deps.set(scan.fixture.file, undefined);
              continue;
            }
          }
          const pairs = scan.snapshot
            ? snapshotHits(f, scan.snapshot, tracked ??= new Set([...current.keys(), ...index.files(base).keys()]), changed)
            : undefined;
          const filesInScope = scan.fixture ? [scan.fixture.file] : pairs ? [...new Set(pairs.map(p => p.file))].sort() : changes.filter((c) =>
            scan.patterns ? globHit(c, scan.patterns) : scan.roots.some((r) => c.startsWith(r + "/")),
          );
          const filter = scan.filter;
          const excluded = filter
            ? filesInScope.filter(
                (c) =>
                  !filter.suffixes.some((s) => c.endsWith(s)) ||
                  !!(filter.omit && path.basename(c).includes(filter.omit)),
              )
            : [];
          const hits = narrow ? filesInScope.filter((c) => !excluded.includes(c)) : filesInScope;
          const eligible = result.vitest && current.get(f) === id && !plan.manual.includes(f);
          evidence.push({ ...scan, ...(pairs ? { pairs } : {}), revision, files: hits, eligible, filter_candidates: excluded });
          if (!hits.length) continue;
          forced.add(f);
          if (!plan.paths.includes(f)) {
            plan.paths.push(f);
            (eligible ? plan.eligible : plan.manual).push(f);
          }
        }
      }
    }
  }
  plan.paths.sort();
  plan.eligible.sort();
  plan.manual.sort();
  return { evidence, forced: [...forced].sort() };
}

// Explain the actual remaining plan without changing selection. One test can
// match multiple revisions, scan sites, and changed files.
export function directoryContribution(
  evidence: readonly { test: string; files: readonly string[] }[],
  remaining: readonly string[],
  otherReaders: ReadonlySet<string>,
) {
  const candidates = new Set(remaining.filter(test => !otherReaders.has(test)));
  const inputs = new Map<string, Set<string>>();
  for (const { test, files } of evidence) {
    if (!candidates.has(test) || !files.length) continue;
    const unique = inputs.get(test) ?? new Set<string>();
    for (const file of files) unique.add(file);
    inputs.set(test, unique);
  }
  const counts = new Map<string, { file: string; tests: number; exclusive: number }>();
  for (const files of inputs.values()) {
    for (const file of files) {
      const row = counts.get(file) ?? { file, tests: 0, exclusive: 0 };
      row.tests++;
      if (files.size === 1) row.exclusive++;
      counts.set(file, row);
    }
  }
  return {
    only_remaining: [...inputs.keys()].sort(),
    by_file: [...counts.values()].sort((a, b) =>
      b.exclusive - a.exclusive || b.tests - a.tests || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)),
  };
}
