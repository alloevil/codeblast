/**
 * L0/L1 提取器 — tsc API。
 *
 * 精度纪律（intent.md）：
 * - 调用边优先用 TypeChecker 精确解析（confidence=exact）。
 * - 接口/抽象方法调用：解析到声明后全连所有已知实现（confidence=conservative）。宁误报不漏报。
 * - 解析失败的调用（any、动态属性访问、eval 类）：写入 blind_spots，绝不静默丢弃。
 */
import type TS from "typescript";
import { compiler } from "./compiler";
import path from "node:path";
import fs from "node:fs";
import type { Confidence, EdgeRow, NodeRow, BlindSpotRow } from "./schema";
import type { ImportBindingRow } from "./schema";

export interface ExtractResult {
  nodes: NodeRow[];
  edges: EdgeRow[];
  blindSpots: BlindSpotRow[];
  bindings: ImportBindingRow[];
}

const ts = compiler();
const TEST_FILE_RE = /\.(test|spec)\.[cm]?[jt]sx?$|__tests__\//;
/** node_modules 未链接时，把 workspace 包名映射注入 compilerOptions.paths，让 checker 可跨包解析。 */
function injectWorkspacePaths(base: TS.CompilerOptions, pkgs: Map<string, string>, rootDir: string): TS.CompilerOptions {
  if (pkgs.size === 0) return base;
  const options: TS.CompilerOptions = { ...base, baseUrl: base.baseUrl ?? rootDir, paths: { ...base.paths } };
  for (const [name, dir] of pkgs) {
    const rel = path.relative(options.baseUrl!, dir) || ".";
    options.paths![name] ??= [`${rel}/src/index.ts`, `${rel}/index.ts`];
    options.paths![`${name}/*`] ??= [`${rel}/src/*`, `${rel}/*`];
  }
  return options;
}
/** 根 package.json 的 workspaces 字段（数组或 {packages:[]}），只支持尾部 `*` 通配（`packages/loaders/*`）。 */
function workspaceGlobs(repoRoot: string): string[] {
  try {
    const pj = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { workspaces?: string[] | { packages?: string[] } };
    const ws = Array.isArray(pj.workspaces) ? pj.workspaces : pj.workspaces?.packages;
    return Array.isArray(ws) ? ws.filter((w): w is string => typeof w === "string" && !w.startsWith("!")) : [];
  } catch { return []; }
}
/**
 * workspace 包名 → 目录。优先根 package.json workspaces（graphql-tools `packages/loaders/*` 三层深,盲扫两层漏掉
 * code-file-loader → jest 变异漏报）;再盲扫一级/二级目录兜底（无 workspaces 字段的 yarn/pnpm 仓）。
 */
function discoverWorkspacePackages(repoRoot: string): Map<string, string> {
  const out = new Map<string, string>();
  const tryAdd = (dir: string) => {
    const pj = path.join(dir, "package.json");
    if (!fs.existsSync(pj)) return;
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(pj, "utf8"));
      if (parsed && typeof parsed === "object" && "name" in parsed && typeof parsed.name === "string") {
        out.set(parsed.name, dir);
      }
    } catch { /* 坏 package.json 忽略 */ }
  };
  for (const g of workspaceGlobs(repoRoot)) {
    const star = g.endsWith("/*");
    const base = path.join(repoRoot, star ? g.slice(0, -2) : g);
    if (!fs.existsSync(base)) continue;
    if (!star) { tryAdd(base); continue; }
    for (const sub of fs.readdirSync(base, { withFileTypes: true })) if (sub.isDirectory()) tryAdd(path.join(base, sub.name));
  }
  for (const entry of fs.readdirSync(repoRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const dir = path.join(repoRoot, entry.name);
    tryAdd(dir);
    for (const sub of ["packages", "apps", "libs"].includes(entry.name) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      if (sub.isDirectory()) tryAdd(path.join(dir, sub.name));
    }
  }
  return out;
}

export class Extractor {
  private program!: TS.Program;
  private checker!: TS.TypeChecker;
  private parsedConfig: TS.ParsedCommandLine;
  private programBuilt = false;
  private rootDir: string;
  /** workspace 包名 → 包内入口目录（node_modules 未链接时的兜底解析）。 */
  private workspacePkgs = new Map<string, string>();
  /** interface/abstract 声明 id → 实现节点 id 列表（保守全连用），全仓收集。 */
  private implementers = new Map<string, string[]>();
  /** 当前文件的 import 绑定聚合（extractFile 期间使用后清空）。 */
  private pendingBindings = new Map<string, { star: boolean; names: Set<string> }>();

  constructor(tsconfigPath: string, repoRoot?: string) {
    const configFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
    if (configFile.error) throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n"));
    // Preserve the config filename so TypeScript resolves implicit type roots
    // from the analyzed project instead of the Codeblast process directory.
    const parsed = ts.parseJsonConfigFileContent(
      configFile.config, ts.sys, path.dirname(tsconfigPath), undefined, tsconfigPath,
    );
    this.rootDir = repoRoot ?? path.dirname(path.resolve(tsconfigPath));
    this.workspacePkgs = discoverWorkspacePackages(this.rootDir);
    this.parsedConfig = parsed;
  }

  /** 廉价预检：不建 program,列出该 config 覆盖的文件（增量跳过判断用）。 */
  fileNames(): string[] {
    // .d.ts 与提取路径的 isDeclarationFile 过滤保持一致,否则预检永远误判 changed
    return this.parsedConfig.fileNames.filter((f) => !f.includes("node_modules") && !f.endsWith(".d.ts"));
  }

  /** program 惰性构建：只有真要提取时才付 tsc 代价。 */
  ensureProgram(): void {
    if (this.programBuilt) return;
    const options = injectWorkspacePaths(this.parsedConfig.options, this.workspacePkgs, this.rootDir);
    this.program = ts.createProgram({ rootNames: this.parsedConfig.fileNames, options });
    this.checker = this.program.getTypeChecker();
    this.programBuilt = true;
  }
  /** 兜底：给未被任何 tsconfig include 的散落文件（如 tsconfig 外的 test）建 program。 */
  static forFiles(fileNames: string[], baseTsconfigPath: string, repoRoot: string): Extractor {
    const configFile = ts.readConfigFile(baseTsconfigPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(
      configFile.config ?? {}, ts.sys, path.dirname(baseTsconfigPath), undefined, baseTsconfigPath,
    );
    const ex = Object.create(Extractor.prototype) as Extractor;
    ex.rootDir = repoRoot;
    ex.workspacePkgs = discoverWorkspacePackages(repoRoot);
    ex.implementers = new Map();
    ex.pendingBindings = new Map();
    ex.reentryCache = new Map();
    ex.parsedConfig = { ...parsed, fileNames };
    ex.programBuilt = false;
    return ex;
  }

  sourceFiles(): TS.SourceFile[] {
    this.ensureProgram();
    return this.program
      .getSourceFiles()
      .filter((sf) => !sf.isDeclarationFile && !sf.fileName.includes("node_modules"));
  }

  rel(fileName: string): string {
    return path.relative(this.rootDir, fileName);
  }

  private safeSymbolAt(node: TS.Node): TS.Symbol | undefined {
    try { return this.checker.getSymbolAtLocation(node); } catch { return undefined; }
  }

  private safeAliased(symbol: TS.Symbol): TS.Symbol {
    if (!(symbol.flags & ts.SymbolFlags.Alias)) return symbol;
    try { return this.checker.getAliasedSymbol(symbol); } catch { return symbol; }
  }

  /** 第一遍：全仓收集 implements/extends 关系，供保守全连查询。 */
  collectImplementers(): void {
    for (const sf of this.sourceFiles()) {
      const visit = (node: TS.Node) => {
        if (ts.isClassDeclaration(node) && node.heritageClauses) {
          for (const clause of node.heritageClauses) {
            for (const typeNode of clause.types) {
              const raw = this.safeSymbolAt(typeNode.expression);
              const sym = raw ? this.safeAliased(raw) : undefined;
              const decl = sym?.declarations?.[0];
              if (!decl) continue;
              const parentId = this.nodeIdOfDecl(decl);
              const classId = this.nodeIdOfDecl(node);
              if (parentId && classId) {
                const list = this.implementers.get(parentId) ?? [];
                list.push(classId);
                this.implementers.set(parentId, list);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
  }

  /** 提取单个文件的节点、边、盲区。 */
  extractFile(sf: TS.SourceFile): ExtractResult {
    const relPath = this.rel(sf.fileName);
    const isTest = TEST_FILE_RE.test(relPath);
    const nodes: NodeRow[] = [];
    const edges: EdgeRow[] = [];
    const blindSpots: BlindSpotRow[] = [];
    this.pendingBindings.clear();

    const lineOf = (node: TS.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    const endLineOf = (node: TS.Node) => sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;

    // file 节点
    nodes.push({
      id: relPath, kind: "file", name: path.basename(relPath),
      file: relPath, line: 1, end_line: endLineOf(sf),
      exported: 0, signature: "", src_file: relPath,
    });

    // import 边（file → file）
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) {
        const spec = stmt.moduleSpecifier;
        if (spec && ts.isStringLiteral(spec)) {
          let resolved: string | undefined;
          try {
            resolved = this.resolveModule(spec.text, sf.fileName);
          } catch {
            blindSpots.push({ file: relPath, line: lineOf(stmt), reason: `module resolution failed: ${spec.text}`, src_file: relPath });
          }
          if (!resolved) {
            // 外部包回流：第三方包依赖了本仓自发布的 workspace 包（jest moduleNameMapper / 链接场景下执行仓内源码）。
            // graphql-tools 基准漏报 executor#execute：test → graphql-yoga(node_modules) → @graphql-tools/executor → packages/executor/src。
            try {
              for (const entry of this.externalReentry(spec.text, sf.fileName)) {
                edges.push({
                  src: relPath, dst: this.rel(entry), kind: "imports",
                  file: relPath, line: lineOf(stmt), confidence: "conservative", src_file: relPath,
                });
              }
            } catch {
              blindSpots.push({ file: relPath, line: lineOf(stmt), reason: `external reentry resolution failed: ${spec.text}`, src_file: relPath });
            }
          } else {
            edges.push({
              src: relPath, dst: this.rel(resolved), kind: "imports",
              file: relPath, line: lineOf(stmt), confidence: "exact", src_file: relPath,
            });
            // 具名绑定提取（barrel 剪枝依据）:能枚举到名字 → names;namespace/default/无子句 → star
            const dstRel = this.rel(resolved);
            let names: string[] = [];
            let star = false;
            if (ts.isImportDeclaration(stmt)) {
              const c = stmt.importClause;
              if (!c) star = true;                       // 副作用 import → 保守
              else {
                if (c.name) star = true;                 // default import → 无法映射名字
                if (c.namedBindings) {
                  if (ts.isNamespaceImport(c.namedBindings)) star = true;
                  else for (const el of c.namedBindings.elements) {
                    const src = (el.propertyName ?? el.name).text;
                    if (src === "default") star = true;
                    else names.push(src);
                  }
                }
              }
            } else {
              // export ... from
              if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
                for (const el of stmt.exportClause.elements) {
                  // 重命名 re-export（f as g）:下游按 g 引用,名字链断裂 → 该绑定不可剪
                  if (el.propertyName && el.propertyName.text !== el.name.text) star = true;
                  else if (el.name.text === "default") star = true;
                  else names.push(el.name.text);
                }
              } else star = true;                        // export * from → 保守
            }
            const key = `${relPath}\u0000${dstRel}`;
            const prev = this.pendingBindings.get(key);
            if (prev) {
              prev.star = prev.star || star;
              for (const n of names) prev.names.add(n);
            } else {
              this.pendingBindings.set(key, { star, names: new Set(names) });
            }
          }
        } else if (spec) {
          blindSpots.push({ file: relPath, line: lineOf(stmt), reason: "non-literal module specifier", src_file: relPath });
        }
      }
    }

    // 可调用声明 → 节点；其函数体 → 调用边
    const enclosing: (string | undefined)[] = [];

    const declKindOf = (node: TS.Node): NodeRow["kind"] | undefined => {
      if (ts.isFunctionDeclaration(node)) return isTest ? "test" : "function";
      if (ts.isMethodDeclaration(node)) return "method";
      if (ts.isClassDeclaration(node)) return "class";
      if (ts.isInterfaceDeclaration(node)) return "interface";
      if (ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) return "interface";
      // 顶层 const foo = () => {} / function 表达式
      if (
        ts.isVariableDeclaration(node) &&
        node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
      ) return isTest ? "test" : "function";
      // 顶层导出的非函数 const（对象/字面量/调用结果）= API 面（盲评 7b6e624 jsonEncoder 漏报）。
      // 非导出 const 不建节点：无边可挂,只会给 diff 增加 +/- 噪音。
      if (
        ts.isVariableDeclaration(node) && ts.isVariableDeclarationList(node.parent) &&
        ts.isVariableStatement(node.parent.parent) && ts.isSourceFile(node.parent.parent.parent) &&
        this.isExported(node)
      ) return "const";
      return undefined;
    };
    // 类型面签名：接口/类型别名/枚举成员文本（成员增删改 = API 面变化;盲评 bc215fe/7b6e624 漏报根因）
    const norm = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);
    const typeSignature = (node: TS.Node): string => {
      if (ts.isInterfaceDeclaration(node)) return norm(node.members.map((m) => m.getText(sf)).join(" "));
      if (ts.isTypeAliasDeclaration(node)) return norm(node.type.getText(sf));
      if (ts.isEnumDeclaration(node)) return norm(node.members.map((m) => m.getText(sf)).join(" "));
      if (ts.isVariableDeclaration(node)) return norm(node.type ? node.type.getText(sf) : node.initializer?.getText(sf) ?? "");
      return "";
    };

    const visit = (node: TS.Node) => {
      const kind = declKindOf(node);
      const id = kind ? this.nodeIdOfDecl(node) : undefined;

      if (kind && id) {
        const name = this.declName(node) ?? "<anonymous>";
        // 参数签名：可调用体的参数列表文本（API 面变化检测;evaluator 终验 3 例盲区）
        let signature = "";
        const fnLike = ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)
          ? node
          : ts.isVariableDeclaration(node) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
          ? node.initializer
          : undefined;
        if (fnLike) signature = fnLike.parameters.map((p) => p.getText(sf)).join(", ").slice(0, 200);
        else signature = typeSignature(node);
        // 方法的导出性继承所属类（修饰符只在类上;否则 555 个 tRPC 方法全 exported=0,public static 签名变更被过滤）
        const exported = ts.isMethodDeclaration(node) && ts.isClassDeclaration(node.parent)
          ? this.isExported(node.parent) && !(ts.getCombinedModifierFlags(node) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected))
          : this.isExported(node);
        nodes.push({
          id, kind, name, file: relPath,
          line: lineOf(node), end_line: endLineOf(node),
          exported: exported ? 1 : 0, signature, src_file: relPath,
        });
        edges.push({
          src: relPath, dst: id, kind: "contains",
          file: relPath, line: lineOf(node), confidence: "exact", src_file: relPath,
        });
        // implements / extends 边
        if (ts.isClassDeclaration(node) && node.heritageClauses) {
          for (const clause of node.heritageClauses) {
            const ek = clause.token === ts.SyntaxKind.ImplementsKeyword ? "implements" : "extends";
            for (const t of clause.types) {
              const raw = this.safeSymbolAt(t.expression);
              const sym = raw ? this.safeAliased(raw) : undefined;
              const decl = sym?.declarations?.[0];
              const dst = decl ? this.nodeIdOfDecl(decl) : undefined;
              if (dst) edges.push({ src: id, dst, kind: ek, file: relPath, line: lineOf(clause), confidence: "exact", src_file: relPath });
            }
          }
        }
      }

      if (kind && id) enclosing.push(id);

      // 调用表达式 → calls 边
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const caller = [...enclosing].reverse().find(Boolean) ?? relPath;
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "glob" && node.expression.expression.getText(sf) === "import.meta") {
          const arg = node.arguments[0];
          const patterns = arg && ts.isStringLiteral(arg)
            ? [arg.text]
            : arg && ts.isArrayLiteralExpression(arg) && arg.elements.every(ts.isStringLiteral)
            ? arg.elements.map((element) => (element as TS.StringLiteral).text)
            : null;
          if (patterns) {
            const excluded = new Set(patterns.filter((pattern) => pattern.startsWith("!")).flatMap((pattern) => this.expandGlob(pattern.slice(1), sf.fileName)));
            const matches = new Set(patterns.filter((pattern) => !pattern.startsWith("!")).flatMap((pattern) => this.expandGlob(pattern, sf.fileName)));
            for (const match of matches) if (!excluded.has(match)) edges.push({ src: relPath, dst: this.rel(match), kind: "imports", file: relPath, line: lineOf(node), confidence: "conservative", src_file: relPath });
          } else {
            blindSpots.push({ file: relPath, line: lineOf(node), reason: `dynamic import.meta.glob: ${(arg?.getText() ?? "").slice(0, 80)}`, src_file: relPath });
          }
        } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const arg = node.arguments[0];
          if (arg && ts.isStringLiteral(arg)) {
            const resolved = this.resolveModule(arg.text, sf.fileName);
            if (resolved) edges.push({ src: relPath, dst: this.rel(resolved), kind: "imports", file: relPath, line: lineOf(node), confidence: "exact", src_file: relPath });
          } else {
            blindSpots.push({ file: relPath, line: lineOf(node), reason: `dynamic import: ${(arg?.getText() ?? "").slice(0, 80)}`, src_file: relPath });
          }
        } else {
          this.resolveCall(node, caller, relPath, lineOf(node), edges, blindSpots);
        }
      }

      ts.forEachChild(node, visit);
      if (kind && id) enclosing.pop();
    };
    visit(sf);

    // test 文件 → 源码的 calls 边，同步产出 tests 边（测试覆盖映射，M1 分级用）
    if (isTest) {
      for (const e of edges) {
        if (e.kind !== "calls") continue;
        const dstFile = e.dst.split("#")[0];
        if (dstFile === e.dst || TEST_FILE_RE.test(dstFile)) continue;
        edges.push({ ...e, kind: "tests" });
      }
    }

    const bindings: ImportBindingRow[] = [...this.pendingBindings.entries()].map(([key, v]) => {
      const [importer, imported] = key.split("\u0000");
      return { importer, imported, names: [...v.names].join(","), star: v.star ? 1 : 0, src_file: relPath };
    });
    return { nodes, edges, blindSpots, bindings };
  }

  /** 调用目标解析：exact → conservative（接口全连）→ blind。 */
  private resolveCall(
    call: TS.CallExpression | TS.NewExpression,
    caller: string, relPath: string, line: number,
    edges: EdgeRow[], blindSpots: BlindSpotRow[],
  ): void {
    const expr = call.expression;
    const raw = this.safeSymbolAt(expr);
    const sym = raw ? this.safeAliased(raw) : undefined;
    const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];

    if (!decl) {
      // 动态：obj[key]()、any 上的调用等
      // 解析完全失败时区分两类：标识符/属性链本身可解析但无声明（多为缺依赖的外部库）
      // vs 结构性动态调用（元素访问、call/apply/bind）。前者噪音，后者才是真盲区信号。
      const structural =
        ts.isElementAccessExpression(expr) ||
        (ts.isPropertyAccessExpression(expr) && ["call", "apply", "bind"].includes(expr.name.text));
      // 测试框架环境注入的全局（vitest/jest）：不指向仓内代码，独立分级，不算源码盲区
      let leftmost: TS.Node = expr;
      while (ts.isPropertyAccessExpression(leftmost) || ts.isCallExpression(leftmost) || ts.isNonNullExpression(leftmost)) {
        leftmost = leftmost.expression;
      }
      const rootName = ts.isIdentifier(leftmost) ? leftmost.text : undefined;
      const TEST_GLOBALS: Record<string, true> = {
        describe: true, it: true, test: true, expect: true, expectTypeOf: true,
        vi: true, jest: true, beforeEach: true, afterEach: true, beforeAll: true, afterAll: true, suite: true,
      };
      const reason = structural
        ? `dynamic call: ${expr.getText().slice(0, 80)}`
        : rootName && TEST_GLOBALS[rootName]
        ? `test-global: ${rootName}`
        : `unresolved call: ${expr.getText().slice(0, 80)}`;
      blindSpots.push({ file: relPath, line, reason, src_file: relPath });
      return;
    }
    const declFile = decl.getSourceFile();
    if (declFile.isDeclarationFile || declFile.fileName.includes("node_modules")) {
      // 外部库调用整体不入图，但子进程 API 是进程边界：可能执行仓内代码，必须记盲区
      const SUBPROCESS_APIS: Record<string, true> = {
        exec: true, execSync: true, execFile: true, execFileSync: true,
        spawn: true, spawnSync: true, fork: true,
      };
      const calleeName = sym?.name ?? "";
      if (SUBPROCESS_APIS[calleeName] && declFile.fileName.includes("child_process")) {
        blindSpots.push({ file: relPath, line, reason: `subprocess spawn: ${calleeName}`, src_file: relPath });
      }
      return;
    }

    const dst = this.nodeIdOfDecl(decl);
    if (!dst) return;
    // 调用目标是无节点的非函数变量（闭包局部 `const handle = app.getRequestHandler()` / 非导出顶层 const）：
    // 边必悬空,只会在 PR 评论"新增依赖"里刷 `prodServer.ts → handle` 噪音（盲评 7b6e624）。
    // 与 declKindOf 的 const 建节点规则同构;声明可解析,不算盲区。
    if (
      ts.isVariableDeclaration(decl) &&
      !(decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) &&
      !(ts.isVariableDeclarationList(decl.parent) && ts.isVariableStatement(decl.parent.parent) && ts.isSourceFile(decl.parent.parent.parent) && this.isExported(decl))
    ) return;

    const push = (target: string, confidence: Confidence) =>
      edges.push({ src: caller, dst: target, kind: "calls", file: relPath, line, confidence, src_file: relPath });

    // 接口方法 / 抽象方法：目标是声明，不是实现 → 保守全连所有实现
    const isAbstractTarget =
      ts.isMethodSignature(decl) ||
      (ts.isMethodDeclaration(decl) && !!(ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Abstract)) ||
      ts.isInterfaceDeclaration(decl.parent as TS.Node ?? decl);

    if (isAbstractTarget && ts.isMethodSignature(decl) && ts.isInterfaceDeclaration(decl.parent)) {
      const ifaceId = this.nodeIdOfDecl(decl.parent);
      const impls = ifaceId ? this.implementers.get(ifaceId) ?? [] : [];
      push(dst, "exact"); // 边指向声明本身，保留证据
      const methodName = decl.name.getText();
      for (const implClassId of impls) {
        // 实现方法 id = 类 id + 方法名（同构生成，不需再解析）
        push(`${implClassId}.${methodName}`, "conservative");
      }
      if (impls.length === 0) return;
      return;
    }

    push(dst, "exact");
  }

  /** 外部包 package.json 的 dependencies/peerDependencies ∩ workspace 包名 → 工作区入口文件（仅一层,不递归;结果按包缓存）。 */
  private reentryCache = new Map<string, string[]>();
  private externalReentry(specifier: string, fromFile: string): string[] {
    if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:")) return [];
    const pkgName = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
    if (this.workspacePkgs.has(pkgName)) return [];
    const hit = this.reentryCache.get(pkgName);
    if (hit) return hit;
    const out: string[] = [];
    const r = ts.resolveModuleName(`${pkgName}/package.json`, fromFile, { ...this.program.getCompilerOptions(), resolveJsonModule: true, moduleResolution: ts.ModuleResolutionKind.Bundler }, ts.sys);
    const pjPath = r.resolvedModule?.resolvedFileName;
    if (pjPath && pjPath.includes("node_modules")) {
      try {
        const pj = JSON.parse(fs.readFileSync(pjPath, "utf8")) as { dependencies?: Record<string, string>; peerDependencies?: Record<string, string> };
        for (const dep of new Set([...Object.keys(pj.dependencies ?? {}), ...Object.keys(pj.peerDependencies ?? {})])) {
          const dir = this.workspacePkgs.get(dep);
          if (!dir) continue;
          const entry = [path.join(dir, "src", "index.ts"), path.join(dir, "index.ts"), path.join(dir, "src", "index.tsx")].find((f) => fs.existsSync(f));
          if (entry) out.push(entry);
        }
      } catch { /* 坏 package.json 忽略 */ }
    }
    this.reentryCache.set(pkgName, out);
    return out;
  }

  private resolveModule(specifier: string, fromFile: string): string | undefined {
    const r = ts.resolveModuleName(specifier, fromFile, this.program.getCompilerOptions(), ts.sys);
    let resolved = r.resolvedModule?.resolvedFileName;
    if (!resolved) {
      // workspace 包名兜底：yarn 未链接时 tsc 解析不到,查包名映射
      const pkgName = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
      const pkgDir = this.workspacePkgs.get(pkgName);
      if (!pkgDir) return undefined;
      const sub = specifier.slice(pkgName.length).replace(/^\//, "");
      for (const cand of [
        path.join(pkgDir, sub || "index.ts"),
        path.join(pkgDir, sub, "index.ts"),
        path.join(pkgDir, "src", sub || "index.ts"),
        path.join(pkgDir, "src", sub, "index.ts"),
        path.join(pkgDir, sub + ".ts"),
      ]) {
        if (fs.existsSync(cand)) return cand;
      }
      return undefined;
    }
    // pnpm workspace: 包名导入经 node_modules 符号链接指回仓内 → realpath 穿透后再判断
    if (resolved.includes("node_modules")) {
      try {
        resolved = fs.realpathSync(resolved);
      } catch {
        return undefined;
      }
      if (resolved.includes("node_modules")) return undefined; // 真外部包
    }
    return path.relative(this.rootDir, resolved).startsWith("..") ? undefined : resolved;
  }

  /** 稳定节点 id：<relpath>#<qualifiedName>。方法 = <relpath>#<Class>.<method>。 */
  private nodeIdOfDecl(decl: TS.Node): string | undefined {
    const sf = decl.getSourceFile();
    const relPath = this.rel(sf.fileName);
    const name = this.declName(decl);
    if (!name) return undefined;
    if ((ts.isMethodDeclaration(decl) || ts.isMethodSignature(decl)) && decl.parent && (ts.isClassDeclaration(decl.parent) || ts.isInterfaceDeclaration(decl.parent))) {
      const parentName = this.declName(decl.parent);
      return `${relPath}#${parentName}.${name}`;
    }
    return `${relPath}#${name}`;
  }

  private declName(decl: TS.Node): string | undefined {
    if (
      (ts.isFunctionDeclaration(decl) || ts.isClassDeclaration(decl) || ts.isInterfaceDeclaration(decl) ||
       ts.isMethodDeclaration(decl) || ts.isMethodSignature(decl) || ts.isVariableDeclaration(decl) ||
       ts.isTypeAliasDeclaration(decl) || ts.isEnumDeclaration(decl)) &&
      decl.name && (ts.isIdentifier(decl.name) || ts.isStringLiteral(decl.name))
    ) return decl.name.text;
    return undefined;
  }

  private isExported(node: TS.Node): boolean {
    return (ts.getCombinedModifierFlags(node as TS.Declaration) & ts.ModifierFlags.Export) !== 0;
  }

  private expandGlob(pattern: string, fromFile: string): string[] {
    if (!pattern.startsWith(".")) return [];
    const star = pattern.indexOf("*");
    // A Vite pattern can name a single file, including in a negation
    // like "!./posts/README.md". Only walk the directory part of a glob.
    const end = star < 0 ? pattern.length : pattern.lastIndexOf("/", star) + 1;
    const base = path.resolve(path.dirname(fromFile), pattern.slice(0, end));
    const stat = fs.statSync(base, { throwIfNoEntry: false });
    if (star < 0) return stat?.isFile() ? [base] : [];
    if (!stat?.isDirectory()) return [];
    const rawSuffix = pattern.slice(end);
    const suffix = rawSuffix.split("**").map((part) => part.split("*").map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*");
    const re = new RegExp(`^${suffix}$`);
    const recursive = rawSuffix.includes("/") || rawSuffix.includes("**");
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (recursive) walk(file);
        } else if (re.test(path.relative(base, file).replaceAll(path.sep, "/"))) out.push(file);
      }
    };
    walk(base);
    return out;
  }
}
