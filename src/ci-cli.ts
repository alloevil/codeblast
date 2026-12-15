import { parseArgs } from "node:util";
import { realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "./proc";
import { type ScriptHint, workflow, crossDirectory } from "./ci-policy";
import { discover } from "./audit-discover";
const usage = "codeblast inspect-ci [repo] [--base HEAD] [--limit 30] [--json] [--html new-file.html]";
const esc = (s: unknown) =>
  String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function inspect() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      base: { type: "string" },
      limit: { type: "string" },
      html: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (v.help) {
    console.log(usage);
    return;
  }
  const limit = Number(v.limit ?? 30);
  if (positionals.length > 1 || !Number.isInteger(limit) || limit < 1 || limit > 500) throw Error(usage);
  const cwd = realpathSync(positionals[0] ?? ".");
  function git(...args: string[]) {
    const r = spawnSync(["git", ...args], { cwd });
    if (r.exitCode) throw Error("Cannot read committed Git input");
    return r.stdout;
  }
  if (realpathSync(git("rev-parse", "--show-toplevel").trim()) !== cwd) throw Error("Use the repository root");
  const base = git("rev-parse", "--verify", "--end-of-options", (v.base ?? "HEAD") + "^{commit}").trim();
  const files = git("ls-tree", "-rz", "--name-only", base, "--", ".github/workflows")
    .split("\0")
    .filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));
  const scripts: ScriptHint[] = [];
  const entries: ReturnType<typeof workflow> = [],
    warnings: string[] = [];
  for (const file of files) {
    try {
      const body = git("show", base + ":" + file);
      if (body.length > 1024 * 1024) throw Error();
      entries.push(...workflow(file, body, scripts));
    } catch {
      warnings.push(file);
    }
  }
  const refs = discover(cwd, base, limit + 1),
    candidates = refs.slice(0, limit);
  const cross = crossDirectory(entries, candidates);
  const report = {
    schema_version: "1",
    base,
    workflow_files: files.length,
    entries,
    check_scripts: scripts,
    candidates,
    truncated: refs.length > limit,
    cross_directory: cross,
    unreadable: warnings,
    executed: false,
    ci_verdict: "unknown",
  };
  const rows = entries.map((e) => [
    e.file + ":" + e.line,
    e.job,
    e.directory,
    e.input ? "input " + e.input : e.mode,
    e.alternatives.map(a => [a.relation, a.kind, a.input, a.shard && "shard", a.conditional && "conditional"]
      .filter(Boolean).join(" ") + " L" + a.line).join(", ") || "—",
    e.event_hint,
    ["conditional", "shard", "allow_empty", "config", "other_run", "path_filter"]
      .filter((k) => e[k as keyof typeof e])
      .join(", ") || "—",
  ]);
  const checks = scripts.map((s) => [
    s.file + ":" + s.line,
    s.job,
    s.script,
    s.soft_failure ? "Review exit handling" : "Unknown",
  ]);
  const notes = [
    "Static hints only. No tests executed. CI outcome unknown.",
    base,
    entries.length +
      " selection steps · " +
      candidates.length +
      " candidates" +
      (report.truncated ? " (limited)" : "") +
      " · " +
      cross.length +
      " cross-directory pairs",
    ...warnings.map((w) => "Unreadable: " + w),
  ];
  const assets = candidates.map((c) => [
    c.source + ":" + c.line,
    c.file,
    c.kind,
    c.other_runner ? c.other_runner.module+" at line "+c.other_runner.line : "Unknown",
    cross.some((x) => x.asset === c.file) ? "Review scope" : "—",
  ]);
  if (v.html) {
    const table = (titles: string[], items: string[][]) =>
      "<div><table><tr>" +
      titles.map((t) => "<th>" + esc(t) + "</th>").join("") +
      "</tr>" +
      items.map((r) => "<tr>" + r.map((t) => "<td>" + esc(t) + "</td>").join("") + "</tr>").join("") +
      "</table></div>";
    writeFileSync(
      v.html,
      `<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Codeblast | CI review</title><style>body{max-width:1150px;margin:5% auto;padding:0 4%;font:16px/1.55 system-ui;background:#f5f8fa;color:#162d41;overflow-wrap:anywhere}h1,th{color:#00665d}div{overflow:auto}table{width:100%;border-collapse:collapse;background:white;text-align:left}td,th{padding:12px;border-bottom:1px solid #dae4e8}td{font:14px/1.5 monospace}h2{margin-top:2em}</style><h1>Codeblast / CI review</h1>${notes.map((t) => "<p>" + esc(t) + "</p>").join("")}<h2>Selection steps</h2>${table(["Workflow", "Job", "Directory", "Mode", "Other test commands", "Event hint", "Signals"], rows)}<h2>Test dependencies</h2>${table(["Test", "Asset", "Kind", "Other import", "Scope"], assets)}<h2>Other checks to examine</h2>${table(["Workflow", "Job", "Script", "Enforcement"], checks)}<p>Script names only. Verify each check on the same change before drawing conclusions.</p><p>An alternate runner import warrants checking the active test suite. Review scope marks a file outside a matching step directory. Confirm suite inclusion and independent checks. Other commands and reusable inputs do not establish that a full suite ran.</p></html>`,
      { flag: "wx" },
    );
  }
  console.log(
    v.json
      ? JSON.stringify(report)
      : [
          ...notes,
          ...rows.map((r) => r.join(" | ")),
          ...assets.map((r) => r.join(" | ")),
          ...checks.map((r) => r.join(" | ")),
        ].join("\n"),
  );
  if (warnings.length) process.exitCode = 2;
}
try {
  inspect();
} catch (e) {
  const error = (e as Error).message;
  if (process.argv.includes("--json")) console.log(JSON.stringify({ error, executed: false }));
  else console.error(error);
  process.exitCode = 2;
}
