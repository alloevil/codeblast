#!/usr/bin/env node
/**
 * 统一 CLI 入口：codeblast <command> [args]
 *
 *   codeblast index <repo> [--db graph.db]
 *   codeblast impact <graph.db> <symbol> [--json]
 *   codeblast change <repo> <ref-a> <ref-b> [--json]
 *   codeblast archmap <graph.db> --out arch.html [--impact <sym>] [--diff <base.db>]
 *   codeblast cochange <repo> <graph.db>
 *   codeblast pr-comment <repo> <base-sha> <head-sha>
 *   codeblast check-change <repo> <base-sha> <head-sha> --json
 *   codeblast demo [repo]
 *
 * 运行时：node ≥ 22.13（node:sqlite）或 bun ≥ 1.0（bun:sqlite）。同一份源码，两种运行时。
 * 子命令模块以顶层脚本形式读取 process.argv——这里先把 argv 整理成子命令视角再动态 import。
 */

const ROUTES: Record<string, () => Promise<unknown>> = {
  index: () => import("./cli"),
  impact: () => import("./impact-cli"),
  change: () => import("./change-cli"),
  archmap: () => import("./archmap-html"),
  mermaid: () => import("./archmap"),
  cochange: () => import("./cochange"),
  "pr-comment": () => import("./pr-comment"),
  "check-change": () => import("./check-change"),
  doctor: () => import("./doctor"),
  capture: () => import("./capture"),
  supplement: () => import("./supplement"),
  "inspect-ci": () => import("./ci-cli"),
  "audit-selection": () => import("./audit-selection"),
  demo: () => import("./demo"),
  "name-modules": () => import("./name-modules"),
};

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === "--help" || cmd === "-h" || !ROUTES[cmd]) {
  console.log(`codeblast — deterministic code graph: architecture, change & impact maps

usage: codeblast <command> [args]

  index     <repo> [--db graph.db]              build/update the graph (incremental)
  impact    <graph.db> <symbol> [--json]        blast radius of a change
  change    <repo> <ref-a> <ref-b> [--json]     structural diff between two refs
  archmap   <graph.db> --out arch.html          interactive architecture map
            [--impact <sym>] [--diff <base.db>]   ...with impact / change overlay
            [--repo-url <url>]                    names the page and its JSON-LD (already used above)
  pr-comment <repo> <base-sha> <head-sha>       PR review comment (silent if no change)
  check-change <repo> <base-sha> <head-sha>     machine-readable merge safety decision
  doctor    [repo] [--limit N] [--verify]   find historical Vitest reader candidates and replay on trusted code
  capture   [repo] [--run --out FILE]         preview readers or capture one Vitest run at HEAD
  supplement [repo] --base REF [--run]         add file readers, optionally with --auto-dirs or --reads
  inspect-ci [repo] [--json] [--html new.html] inspect GitHub Actions selection hints without executing tests
  audit-selection [repo] --base <ref>           compare Vitest --changed against repeated full runs
  audit-selection [repo] --demo                 replay controlled regressions (--help for options)
  demo      [repo]                              build + query + map in one shot

docs: https://github.com/alloevil/codeblast · demos: https://alloevil.github.io/codeblast/`);
  process.exit(cmd === "--help" || cmd === "-h" || !cmd ? 0 : 1);

}

// 子命令脚本按 process.argv.slice(2) 取参：去掉子命令名，让它们看到自己的参数。
process.argv.splice(2, 1);
await ROUTES[cmd]();

export {};
