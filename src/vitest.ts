// Standalone Vitest reporter. Keep the compiler and graph engine off the worker path.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { gitText, revision, trackedFiles } from "./git-tree";
import { instrument, validSuite, saveSnapshot } from "./runtime-reads";

type Context = {
  version: string;
  config: { root: string; watch: boolean };
  projects: { config: { pool: string; execArgv: string[]; env: Record<string, string> } }[];
};
type ModuleResult = {
  moduleId: string;
  state(): string;
  children: { allTests(): Iterable<{ result(): { state: string } }> };
};

function begin(ctx: Context, file: string) {
  const root = fs.realpathSync(ctx.config.root);
  const repo = fs.realpathSync(gitText(root, "rev-parse", "--show-toplevel"));
  const project = path.relative(repo, root).split(path.sep).join("/") || ".";
  const base = revision(repo, "HEAD");
  const clean = () =>
    revision(repo, "HEAD") === base && !gitText(repo, "status", "--porcelain", "--untracked-files=normal");
  if (!clean()) throw Error("Expected a clean Git checkout");
  const tracked = trackedFiles(repo, base);
  const tests = [...tracked.keys()].filter((t) => validSuite(t, project));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codeblast-reporter-"));
  const restore: (() => void)[] = [];
  const close = () => {
    process.removeListener("exit", close);
    for (const undo of restore.reverse()) undo();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  process.once("exit", close);
  try {
    const tracing = instrument(tmp, repo, tests, tracked);
    for (const { config } of ctx.projects) {
      if (!["forks", "threads"].includes(config.pool)) throw Error("Use a Node forks or threads pool");
      const { execArgv, env } = config;
      if (env?.CODEBLAST_READ_CONFIG || process.env.CODEBLAST_READ_CONFIG)
        throw Error("Duplicate read capture");
      restore.push(() => {
        config.execArgv = execArgv;
        config.env = env;
      });
      config.execArgv = [...(execArgv ?? []), "--require", tracing.hook];
      config.env = { ...env, CODEBLAST_READ_CONFIG: tracing.env.CODEBLAST_READ_CONFIG };
    }
    return {
      close,
      finish(modules: readonly ModuleResult[]) {
        const seen = new Set<string>(),
          ok = new Set<string>();
        for (const mod of modules) {
          const test = path.relative(repo, mod.moduleId).split(path.sep).join("/");
          const results = Array.from(mod.children.allTests(), (t) => t.result().state);
          if (seen.has(test)) ok.delete(test);
          else if (mod.state() === "passed" && results.length && results.every((s) => s === "passed"))
            ok.add(test);
          seen.add(test);
        }
        const edges = tracing.finish().filter((e) => ok.has(e.test));
        const readers = [...new Set(edges.map((e) => e.test))].sort();
        if (!readers.length) {
          console.error("Codeblast: no attributable reads. No snapshot written.");
          return;
        }
        // Wait for the process result, including later reporters and coverage thresholds.
        process.once("exit", (code) => {
          if (code !== 0) return;
          try {
            if (!clean()) throw Error("Checkout changed after test completion");
            saveSnapshot(
              file,
              { format: "codeblast-reads-v1", base, project, vitest: ctx.version, tests: readers, edges },
              tracked,
            );
            console.error(
              "Codeblast: recorded " + edges.length + " reads in " + readers.length + " file(s).",
            );
          } catch (e) {
            console.error("Codeblast: no snapshot saved.", (e as Error).message);
          }
        });
      },
    };
  } catch (e) {
    close();
    throw e;
  }
}

export default class ReadReporter {
  private session?: ReturnType<typeof begin>;
  onInit(ctx: Context) {
    const dest = process.env.CODEBLAST_READS;
    if (!dest) return;
    try {
      if (ctx.config.watch) throw Error("Use vitest run without watch mode");
      if (fs.existsSync(dest) || !fs.statSync(path.dirname(dest)).isDirectory())
        throw Error("Expected a fresh destination");
      this.session = begin(ctx, path.resolve(dest));
    } catch (e) {
      console.error("Codeblast: capture disabled.", (e as Error).message);
    }
  }
  onTestRunEnd(modules: readonly ModuleResult[], errors: readonly unknown[], reason: string) {
    if (!this.session) return;
    try {
      if (reason === "passed" && !errors.length) this.session.finish(modules);
    } catch (e) {
      console.error("Codeblast: no snapshot saved.", (e as Error).message);
    } finally {
      this.session.close();
      this.session = undefined;
    }
  }
}
