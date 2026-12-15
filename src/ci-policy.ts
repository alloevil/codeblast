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

type Alternative = {
  line: number;
  kind: "vitest-run" | "package-test";
  shard: boolean;
  conditional: boolean;
  input?: string;
};
type Location = (key: (string | number)[], marker: string) => number;
type Command = { name?: string; step: number | null; directory: string; conditional: boolean;
  key: (string | number)[]; value: string };

function commands(job: string, j: any, root: any): Command[] {
  if (typeof j.uses === "string" && /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml(?:@.+)?$/.test(j.uses)) {
    const inputs: Command[] = [];
    for (const [name, value] of Object.entries(j.with ?? {})) {
      if (typeof value !== "string" || !/(?:^|[-_])(?:test|tests|command|cmd|run|script)(?:[-_]|$)/i.test(name)) continue;
      inputs.push({ name, key: ["jobs", job, "with", name], value, directory: "unknown",
        step: null, conditional: true });
    }
    return inputs;
  }
  if (!Array.isArray(j.steps)) return [];
  const result: Command[] = [];
  for (const [i, step] of j.steps.entries()) {
    if (typeof step?.run !== "string") continue;
    const directory = String(step["working-directory"] ?? j.defaults?.run?.["working-directory"]
      ?? root.defaults?.run?.["working-directory"] ?? ".");
    result.push({ key: ["jobs", job, "steps", i, "run"], value: step.run, step: i + 1, directory,
      conditional: Boolean(step.if || j.if || /^\s*if\b/m.test(step.run)) });
  }
  return result;
}

// Allow only unfiltered command shapes. Never equate a script name or a
// shard with proof that the suite ran. Do not retain command text.
function alternatives(cmd: Command, locate: Location): Alternative[] {
  const found: Alternative[] = [];
  for (const raw of cmd.value.split(/\r?\n/)) {
    const s = raw.trim();
    const vitest = /^(?:(?:pnpm(?: exec)?|npm exec --(?:no --)?|npx|yarn|bunx)\s+)?vitest\s+run(?:\s+(?:--passWithNoTests|--shard(?:=|\s+)(?:\d+|\$\{\{[^{}]+\}\})\/(?:\d+|\$\{\{[^{}]+\}\})))*$/.test(s);
    if (!vitest && !/^(?:npm|pnpm|yarn|bun) (?:run )?test$/.test(s)) continue;
    found.push({ line: locate(cmd.key, s), kind: vitest ? "vitest-run" : "package-test",
      conditional: cmd.conditional, shard: s.includes("--shard"), ...(cmd.name ? { input: cmd.name } : {}) });
  }
  return found;
}

// Recognize only simple syntactic alternatives. An expression may still
// depend on an earlier job or a runtime environment value.
function relation(cmd: Command, other: Command, steps: any[]) {
  if (cmd.step === null || other.step === null) return "other-input";
  if (cmd === other) {
    const lines = cmd.value.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith("#"));
    if (lines.length === 5 && /^if\s+.+;\s*then$/.test(lines[0]) &&
        lines[1].includes("--changed") && lines[2] === "else" && lines[4] === "fi") return "shell-else";
    return "same-step";
  }
  const a = expression(steps[cmd.step - 1].if);
  const b = expression(steps[other.step - 1].if);
  const flag = /^!?env\.[\w]+$/;
  if (flag.test(a) && flag.test(b) && (a === "!" + b || b === "!" + a)) return "opposite-if";
  const parse = (s: string) => /^([\w.-]+)\s*(==|!=)\s*'([^']*)'$/.exec(s);
  const x = parse(a), y = parse(b);
  if (x && y && x[1] === y[1] && x[2] !== y[2] && x[3] === y[3]) return "opposite-if";
  return "same-job";
}

type Entry = {
  event_hint: "push-only" | "pr-trigger" | "unknown";
  event_basis: ReturnType<typeof routing>;
  file: string;
  job: string;
  step: number | null;
  input?: string;
  alternatives: (Alternative & { relation: ReturnType<typeof relation> })[];
  line: number;
  directory: string;
  conditional: boolean;
  shard: boolean;
  allow_empty: boolean;
  mode: "list" | "run" | "variable" | "input";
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
  const locate: Location = (key, marker) => {
    const node = doc.getIn(key, true);
    if (!isScalar(node) || !node.range) throw new Error("Unresolved command");
    const raw = text.slice(node.range[0], node.range[1]).split("\n");
    const offset = raw.findIndex(s => !/^\s*(?:#|echo\b|printf\b)/.test(s) && (marker === "--changed" ? s.includes(marker) : s.trim() === marker));
    return lines.linePos(node.range[0]).line + Math.max(0, offset);
  };
  for (const [job, j] of Object.entries<any>(root.jobs)) {
    if (!j || typeof j !== "object") continue;
    const all = commands(job, j, root);
    const others = all.flatMap(cmd => alternatives(cmd, locate).map(hint => ({ cmd, hint })));
    const filtered = (Array.isArray(j.steps) && j.steps.some((s: any) => String(s?.uses).startsWith("dorny/paths-filter@"))) ||
      Boolean(root.on?.pull_request?.paths || root.on?.pull_request?.["paths-ignore"]);
    for (const cmd of all) {
      const step = cmd.step === null ? {} : j.steps[cmd.step - 1];
      const key = cmd.key.slice(0, -1);
      const hints = cmd.value
        .replace(/\\\r?\n\s*/g, " ")
        .split(/\r?\n/)
        .map((s: string) => s.trim())
        .filter((s: string) => !/^(?:#|echo\b|printf\b)/.test(s));
      for (const command of cmd.name ? [] : hints) {
        const call = /^(?:npm|pnpm|yarn|bun)\s+run\s+([a-zA-Z0-9:._-]+)/.exec(command);
        if (!call || !/(?:check|test|validat|verify|audit|lint)/i.test(call[1])) continue;
        scripts.push({
          file,
          job,
          line: locate(cmd.key, command),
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
      if (cmd.name && !flags.some(s => /^(?:(?:pnpm(?: exec)?|npm exec --|npx|yarn|bunx)\s+)?vitest\s+/.test(s))) continue;
      const line = locate(flags.length ? cmd.key : [...key, "env", vars[0]], "--changed");
      const args = flags.join(" ");
      const basis = routing(root.on, j, step);
      entries.push({
        event_hint: basis.endsWith("-push") ? "push-only" : basis === "pr-trigger" ? "pr-trigger" : "unknown",
        event_basis: basis,
        file,
        job,
        step: cmd.step,
        ...(cmd.name ? { input: cmd.name } : {}),
        alternatives: others.filter(o => o.cmd.directory === cmd.directory &&
          (cmd.name ? o.cmd !== cmd : !cmd.directory.includes("$")))
          .map(o => ({ ...o.hint, relation: relation(cmd, o.cmd, j.steps) })),
        line,
        directory: cmd.directory,
        conditional: cmd.conditional,
        shard: args.includes("--shard"),
        allow_empty: args.includes("--passWithNoTests"),
        config: args.includes("--config"),
        mode: cmd.name ? "input" : !flags.length ? "variable" : /vitest\s+list\b/.test(args) ? "list" : "run",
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
    if (e.mode === "input") continue;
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
