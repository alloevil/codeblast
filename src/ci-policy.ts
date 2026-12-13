import { parseDocument, LineCounter, isScalar } from "yaml";
import path from "node:path";
import type { Candidate } from "./audit-discover";

// Static routing hints only. Never evaluate Actions expressions or infer a CI result.
function expression(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : "";
  return raw.startsWith("${{") && raw.endsWith("}}") ? raw.slice(3, -2).trim() : raw;
}
function pushGuard(value: unknown) {
  // A disjunction can admit PRs. Accept only a simple conjunction.
  return /^github\.event_name\s*==\s*'push'(?:\s*&&\s*!?[\w.]+(?:\s*==\s*'[^']*')?)*$/.test(expression(value));
}
function routing(on: unknown, job: any, step: any) {
  const events = typeof on === "string" ? [on] : Array.isArray(on) ? on
    : on && typeof on === "object" ? Object.keys(on) : [];
  if (events.length === 1 && events[0] === "push") return "workflow-push";
  if (pushGuard(job.if)) return "job-push";
  if (pushGuard(step.if)) return "step-push";
  const flag = /^env\.([A-Za-z_]\w*)\s*==\s*'true'$/.exec(expression(step.if));
  if (flag && pushGuard(job.env?.[flag[1]])) {
    const env = step.env;
    if (env == null || (typeof env === "object" && !Array.isArray(env) &&
        Object.keys(env).every(k => !k.includes("$") && k.toLowerCase() !== flag[1].toLowerCase())))
      return "env-push";
  }
  if (events.includes("pull_request") || events.includes("pull_request_target")) return "pr-trigger";
  return "unknown";
}

type Entry = {
  event_hint: "push-only" | "pr-trigger" | "unknown";
  event_basis: ReturnType<typeof routing>;
  file: string;
  job: string;
  step: number;
  line: number;
  directory: string;
  conditional: boolean;
  shard: boolean;
  allow_empty: boolean;
  mode: "list" | "run" | "variable";
  other_run: boolean;
  path_filter: boolean;
  config: boolean;
};
export type ScriptHint = { file: string; job: string; line: number; script: string; soft_failure: boolean };
export function workflow(file: string, text: string, scripts: ScriptHint[] = []): Entry[] {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length || doc.warnings.length) throw new Error("Unsupported workflow YAML");
  const root = doc.toJS({ maxAliasCount: 20 });
  if (!root?.jobs || typeof root.jobs !== "object") throw new Error("Missing jobs");
  const entries: Entry[] = [];
  for (const [job, j] of Object.entries<any>(root.jobs)) {
    if (!Array.isArray(j?.steps)) continue;
    const filtered =
      j.steps.some((s: any) => String(s?.uses).startsWith("dorny/paths-filter@")) ||
      Boolean(root.on?.pull_request?.paths || root.on?.pull_request?.["paths-ignore"]);
    for (const [i, step] of j.steps.entries()) {
      if (typeof step?.run !== "string") continue;
      const directory = String(
        step["working-directory"] ??
          j.defaults?.run?.["working-directory"] ??
          root.defaults?.run?.["working-directory"] ??
          ".",
      );
      const key = ["jobs", job, "steps", i];
      const hints = step.run
        .replace(/\\\r?\n\s*/g, " ")
        .split(/\r?\n/)
        .map((s: string) => s.trim())
        .filter((s: string) => !/^(?:#|echo\b|printf\b)/.test(s));
      for (const command of hints) {
        const call = /^(?:npm|pnpm|yarn|bun)\s+run\s+([a-zA-Z0-9:._-]+)/.exec(command);
        if (!call || !/(?:check|test|validat|verify|audit|lint)/i.test(call[1])) continue;
        const scalar = doc.getIn([...key, "run"], true);
        if (!isScalar(scalar) || !scalar.range) continue;
        const offset = text
          .slice(scalar.range[0], scalar.range[1])
          .split("\n")
          .findIndex((s) => s.includes(call[0]));
        scripts.push({
          file,
          job,
          line: lines.linePos(scalar.range[0]).line + Math.max(0, offset),
          script: call[1],
          soft_failure: Boolean(step["continue-on-error"] || j["continue-on-error"] || command.includes("||")),
        });
      }
      const invocations = hints.filter((s: string) => /(?:^|[\s(])vitest\s/.test(s));
      const flags = invocations.filter((s: string) => /(?:\s|:\+)--changed(?:\s|=|$)/.test(s));
      const vars = Object.keys(step.env ?? {}).filter(
        (k) => /\bTEST_AFFECTED_ARGS\b/.test(k) && String(step.env[k]).includes("--changed"),
      );
      if (!flags.length && !vars.length) continue;
      const node = doc.getIn(flags.length ? [...key, "run"] : [...key, "env", vars[0]], true);
      if (!isScalar(node) || !node.range) throw new Error("Unresolved step");
      const start = lines.linePos(node.range[0]).line;
      const raw = text.slice(node.range[0], node.range[1]).split("\n");
      const offset = raw.findIndex((s) => !/^\s*(#|echo\b|printf\b)/.test(s) && s.includes("--changed"));
      const args = flags.join(" ");
      const basis = routing(root.on, j, step);
      entries.push({
        event_hint: basis.endsWith("-push") ? "push-only" : basis === "pr-trigger" ? "pr-trigger" : "unknown",
        event_basis: basis,
        file,
        job,
        step: i + 1,
        line: start + Math.max(0, offset),
        directory,
        conditional: Boolean(step.if || j.if || hints.some((s: string) => /^if\b/.test(s))),
        shard: args.includes("--shard"),
        allow_empty: args.includes("--passWithNoTests"),
        config: args.includes("--config"),
        mode: !flags.length ? "variable" : /vitest\s+list\b/.test(args) ? "list" : "run",
        other_run: invocations.some((s: string) => /\bvitest\s+run\b/.test(s) && !s.includes("--changed")),
        path_filter: filtered,
      });
    }
  }
  return entries;
}

export function crossDirectory(entries: Entry[], candidates: Candidate[]) {
  const findings = [];
  for (const e of entries) {
    const dir = path.posix.normalize(e.directory).replace(/\/$/, "");
    if (!dir || dir === "." || dir.startsWith("/") || dir.startsWith("..") || dir.includes("$")) continue;
    for (const c of candidates)
      if (c.source.startsWith(dir + "/") && !c.file.startsWith(dir + "/"))
        findings.push({
          workflow: e.file,
          job: e.job,
          line: e.line,
          source: c.source,
          source_line: c.line,
          asset: c.file,
          other_runner: c.other_runner,
        });
  }
  return findings;
}
