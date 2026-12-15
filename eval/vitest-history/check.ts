// Offline verifier. Never launches a test runner or checks out upstream code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { directoryMatches } from "../../src/directory-rules";
import { auditTiming, classify, type Run, type Trial } from "../../src/audit-result";

function data(file: string) {
  return JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
}
const evidence: {
  tips: Record<string, string>;
  profiles: Record<string, { node: string; vitest: string; lock: string }>;
  runs: Record<string, Run>;
  cases: Array<{
    repo: string; base: string; head: string;
    attempts: Array<{ profile: string; runs: string[]; verdict: string; reason?: string }>;
  }>;
} = data("observations.json");
const sha = /^[0-9a-f]{40}$/;
const used = new Set<string>();
const seen = new Set<string>();
const counts = new Map<string, number>();
const steps = ["baseline", "selected", "full", "repeat", "restored"];
const plan: Record<string, string[]> = {
  "unjs/pathe": ["zeptomatch"],
  "unjs/destr": ["noHosts", "localhost", "node18"],
  "antfu/strip-literal": ["acorn"],
  "unjs/ohash": ["prebuild"],
};
function tally() {
  return { conclusive: 0, failed: 0, missed: 0, partial: 0, omitted: 0,
    selectedFiles: 0, fullFiles: 0, selectedPassed: 0, fullPassed: 0 };
}
const initial = tally(), expanded = tally();
let repeats = 0, reproduced = 0;
function count(t: ReturnType<typeof tally>, runs: Trial) {
  const result = classify(runs);
  assert.notEqual(result.verdict, "inconclusive");
  t.conclusive++;
  t.failed += runs.full.failed.length;
  t.missed += Number(result.verdict === "missed");
  t.partial += Number(result.verdict === "partial");
  t.omitted += result.omitted.length;
  t.selectedFiles += runs.selected.files.length;
  t.fullFiles += runs.full.files.length;
  t.selectedPassed += runs.selected.passed;
  t.fullPassed += runs.full.passed;
}
for (const { repo, base, head, attempts } of evidence.cases) {
  assert.match(evidence.tips[repo], sha);
  assert.match(base, sha);
  assert.match(head, sha);
  const key = repo + "@" + head;
  assert(base !== head && !seen.has(key), key);
  seen.add(key);
  counts.set(repo, (counts.get(repo) ?? 0) + 1);
  assert.deepEqual(attempts.map(a => a.profile), ["initial", ...(plan[repo] ?? [])]);
  let first: Trial | undefined;
  for (const a of attempts) {
    assert(evidence.profiles[a.profile]);
    assert(a.runs.length <= steps.length);
    const rows = a.runs.map((id: string) => {
      const run: Run = evidence.runs[id];
      assert(run, key);
      assert.equal(createHash("sha256").update(JSON.stringify(run)).digest("hex").slice(0, 16), id);
      assert.equal(new Set(run.files).size, run.files.length);
      assert(run.failed.every(f => run.files.includes(f)));
      assert.equal(run.exit, run.failed.length ? 1 : 0);
      assert.match(run.failures, /^[0-9a-f]{64}$/);
      used.add(id);
      return run;
    });
    if (rows.length < steps.length) {
      assert(a.reason && (rows.length === 0 || (rows.length === 1 && rows[0].exit === 1)), key);
      assert.equal(a.verdict, "inconclusive");
      continue;
    }
    const runs = Object.fromEntries(steps.map((s, i) => [s, rows[i]])) as Trial;
    if (a.profile === "initial") {
      repeats++;
      if (JSON.stringify(runs.full) === JSON.stringify(runs.repeat)) reproduced++;
    }
    const { verdict } = classify(runs);
    assert.equal(verdict, a.verdict, key);
    if (verdict === "inconclusive") continue;
    if (a.profile === "initial") count(initial, runs);
    if (first) assert.equal(classify(first).verdict, verdict, "conflicting outcomes: " + key);
    first ??= runs;
  }
  if (first) count(expanded, first);
}
assert.equal(used.size, Object.keys(evidence.runs).length);
assert.equal(counts.size, 10);
assert.equal(Object.keys(evidence.tips).length, counts.size);
for (const n of counts.values()) assert.equal(n, 10);
assert.equal(repeats, 69);
assert.equal(reproduced, repeats);
assert.equal(initial.conclusive, 66);
assert.equal(expanded.conclusive, 90);
assert.equal(expanded.failed, 1);
assert.equal(expanded.omitted, 0);
console.log({ cases: seen.size, repeats, reproduced, initial, expanded });

const panel: Array<{
  sample: string; strategy: string; job: number; first: string; last: string;
  base: string; head: string; passed: number; eligible: number; additional: number; total_ms: number;
}> = data("panel.json");
assert.equal(panel.length, 9);
assert.equal(new Set(panel.map(j => j.job)).size, panel.length);
for (const sample of ["alerts", "mdc", "hookable"]) {
  const rows = panel.filter(j => j.sample === sample);
  assert.deepEqual(rows.map(j => j.strategy).sort(), ["full", "repeat", "reuse"]);
  assert.equal(new Set(rows.map(j => j.base + ".." + j.head)).size, 1);
  const [a, b] = rows.filter(j => j.strategy !== "full");
  assert.equal(a.passed, b.passed);
  assert.equal(a.eligible, 0);
  assert.equal(b.eligible, 0);
  assert.equal(a.additional + b.additional, 0);
}
for (const strategy of ["full", "repeat", "reuse"]) {
  const jobs = panel.filter(j => j.strategy === strategy);
  const starts = jobs.map(j => Date.parse(j.first));
  const ends = jobs.map(j => Date.parse(j.last));
  let jobMs = 0, phaseMs = 0;
  for (const [i, job] of jobs.entries()) {
    const ms = ends[i] - starts[i];
    assert(job.total_ms > 0 && job.total_ms <= ms);
    jobMs += ms;
    phaseMs += job.total_ms;
  }
  console.log({ strategy, phaseMs, jobMs, spanMs: Math.max(...ends) - Math.min(...starts) });
}

// Keep repair-selected cases separate from the consecutive first-parent panel.
const controls: Array<{
  repo: string; base: string; head: string; repair?: string; scope?: string[];
  reports: Run[]; initial?: number[]; final: number[];
}> = data("snapshot-controls.json");
const keys = new Set<string>();
let repairs = 0, failures = 0, retries = 0;
for (const row of controls) {
  const key = row.repo + "@" + row.head;
  assert(!keys.has(key) && row.base !== row.head);
  keys.add(key);
  assert.match(row.base, sha);
  assert.match(row.head, sha);
  const read = (indices: number[]) => {
    assert.equal(indices.length, row.repair ? 6 : 5);
    const [baseline, full, repeat, selected, restored, fixed] = indices.map(i => {
      const r = row.reports[i];
      assert(r && Number.isInteger(i) && r.exit === Number(r.failed.length > 0));
      assert.match(r.failures, /^[0-9a-f]{64}$/);
      assert(r.failed.every(f => r.files.includes(f)));
      return r;
    });
    return { baseline, selected, full, repeat, restored, fixed };
  };
  if (row.initial) {
    assert.equal(classify(read(row.initial)).verdict, "inconclusive", key);
    retries++;
  }
  const trial = read(row.final);
  const result = classify(trial);
  if (row.scope) assert.deepEqual(trial.full.files, row.scope);
  assert.equal(result.verdict, row.repair ? "detected" : "no-failure", key);
  if (row.repair) {
    assert.match(row.repair, sha);
    assert.deepEqual(trial.fixed, trial.baseline, key);
    assert.equal(trial.full.failures, trial.selected.failures, key);
    assert(trial.full.passed < trial.baseline.passed);
    repairs++;
    failures += trial.full.failed.length;
  }
}
assert.deepEqual([keys.size, repairs, failures, retries], [5, 2, 3, 3]);
console.log({ snapshotControls: keys.size, repairs, detectedFiles: failures, retries });

// Synthetic snapshot changes validate checkout, independent of natural recall.
const shallow: Array<Trial & {
  repo: string; base: string; synthetic: string;
  "reach-before": Run; "reach-cb": Run; "check-cb": Run;
  "check-before": { exit: number; error: string };
}> = data("shallow-controls.json");
assert.equal(shallow.length, 2);
assert.equal(new Set(shallow.map(r => r.repo)).size, shallow.length);
for (const row of shallow) {
  assert.match(row.base, sha);
  assert.match(row.synthetic, sha);
  assert.notEqual(row.base, row.synthetic);
  assert.equal(classify(row).verdict, "detected");
  assert.equal(row.full.failed.length, 1);
  assert.equal(row["check-before"].exit, 2);
  assert.match(row["check-before"].error, /^Git /);
  for (const result of [row.selected, row["reach-before"], row["reach-cb"], row["check-cb"]]) {
    assert.equal(result.exit, 1);
    assert.deepEqual(result.files, row.full.failed);
    assert.deepEqual(result.failed, row.full.failed);
    assert.equal(result.failures, row.full.failures);
  }
}
console.log({ controlledShallowReplays: shallow.length });

// Different checkout paths appear in mlly's test names. Compare failing
// files across worktrees, and require identical digests within each trial.
const mlly = data("mlly.json");
const reader = "test/syntax.test.ts";
const edge = { file: "test/fixture/imports/mixed/index.js", test: reader, method: "promise", line: 140 };
assert.equal(mlly.pre_fix.exit, 2);
assert.match(mlly.pre_fix.reason, /^selected: git checkout failed/);
assert.equal(mlly.capture.base, mlly.base);
assert.equal(mlly.capture.passed, 177);
assert.equal(mlly.reads.base, mlly.base);
assert.deepEqual(mlly.reads.edges.filter((e: { file: string }) => e.file === edge.file), [edge]);
assert.deepEqual(mlly.static, []);
for (const key of ["natural", "mutation"] as const) {
  const { independent, audit, supplement } = mlly[key];
  const controlled = key === "mutation";
  const omitted = controlled ? [reader] : [];
  assert.equal(supplement.head, controlled ? mlly.synthetic : mlly.head);
  assert.deepEqual(supplement.observed.evidence, [edge]);
  assert.deepEqual(supplement.remaining, [reader]);
  assert.deepEqual(supplement.run.files, [reader]);
  assert.deepEqual(supplement.run.failed, omitted);
  assert.equal(supplement.exit, Number(controlled));
  for (const trial of controlled ? [independent, audit, mlly.probe] : [independent, audit]) {
    const outcome = classify(trial);
    assert.equal(outcome.verdict, controlled ? "missed" : "no-failure");
    assert.deepEqual(outcome.omitted, omitted);
    assert.equal(trial.full.files.length, 6);
    assert.equal(trial.full.passed, 177 - Number(controlled));
    assert.deepEqual(trial.selected.files, []);
    assert.equal(trial.selected.evidence, "vitest-empty-notice");
  }
}
let fullMs = 0, supplementedMs = 0;
for (const [full, supplemented] of mlly.pairs_ms) {
  assert(full > 0 && supplemented > full);
  fullMs += full;
  supplementedMs += supplemented;
}
assert.deepEqual([mlly.pairs_ms.length, fullMs, supplementedMs, mlly.wall_ms.capture], [4, 7836, 9214, 2421]);
console.log({ mllyControlledMisses: 1, fullMs, supplementedMs, withCaptureMs: supplementedMs + mlly.wall_ms.capture });

// Outside the original window. A retry can resolve a question without adding a case.
const followup: Array<{repo: string; base: string; head: string; recheck: boolean; trial: Trial}> =
  data("followup.json");
const additions = new Set<string>();
for (const {repo, base, head, recheck, trial} of followup) {
  const id = repo + "@" + head;
  assert.match(base, sha);
  assert.match(head, sha);
  assert(base !== head && !additions.has(id));
  assert.equal(recheck, seen.has(id));
  additions.add(id);
  assert.equal(classify(trial).verdict, "no-failure");
  for (const run of Object.values(trial) as Run[]) {
    assert.equal(run.exit, 0);
    assert.deepEqual(run.failed, []);
    assert.equal(run.failures, createHash("sha256").update("[]").digest("hex"));
    assert(run.passed > 0 && new Set(run.files).size === run.files.length);
  }
  if (recheck) {
    assert.equal(repo, "unjs/pathe");
    assert.deepEqual([trial.full.passed, trial.full.skipped, trial.selected.passed], [467, 16, 439]);
  } else {
    assert.equal(repo, "unjs/nanotar");
    assert.deepEqual(trial.selected, trial.full);
    assert.deepEqual(trial.full.files, ["test/create.test.ts", "test/parse.test.ts"]);
  }
}
assert.equal(additions.size, 3);
assert.equal(followup.filter(row => row.recheck).length, 1);

// Independent controls for the producer runtime change. Repeated executions
// and compatibility retries must never increase the number of natural cases.
const producers: Array<{repo: string; base: string; head: string; project: string; stage?: string; trial: Trial}> =
  data("producer.json");
const producerCases = new Set<string>();
for (const {repo, base, head, project, stage, trial} of producers) {
  const id = repo + "@" + head;
  assert.match(base, sha);
  assert.match(head, sha);
  assert(base !== head && !seen.has(id) && !additions.has(id) && !producerCases.has(id));
  producerCases.add(id);
  assert.equal(classify(trial).verdict, "no-failure");
  for (const run of Object.values(trial) as Run[]) {
    assert.equal(run.exit, 0);
    assert.deepEqual(run.failed, []);
    assert.equal(run.skipped, 0);
    assert.equal(run.failures, createHash("sha256").update("[]").digest("hex"));
    assert(run.passed > 0 && run.files.length > 0 && new Set(run.files).size === run.files.length);
  }
  if (repo === "date-fns/date-fns") {
    assert.equal(project, "pkgs/core");
    assert.equal(stage, "24.24.0");
    assert.deepEqual([trial.full.files.length, trial.full.passed, trial.selected.files.length, trial.selected.passed],
      [16, 125, 9, 67]);
    for (const path of trial.full.files) assert.match(path, /^src\/(?:endOf\w+|eachWeekendOf(?:Month|Year))\/test\.ts$/);
  } else {
    assert.equal(project, ".");
    assert.deepEqual(trial.full, trial.selected);
  }
}
assert.deepEqual(producers.map(r => r.repo), ["date-fns/date-fns", "unjs/errx", "unjs/errx", "unjs/uncrypto"]);
assert.deepEqual(producers.map(r => r.stage), ["24.24.0", "22.13.0", undefined, undefined]);

// Keep the synthetic rollback out of the natural failure denominator.
type ConsumerCase = { repo: string; base: string; head: string; trial: Trial };
const { natural, mutation, pairs, cli }: {
  natural: ConsumerCase[];
  mutation: ConsumerCase;
  pairs: Array<{full: number; total: number; producer: number; setup: number; compare: number;
    remaining: string[]; failed: string[]; failures: string; exit: number}>;
  cli: [number, number, number][];
} = data("consumer.json");
const ids = new Set([...seen, ...additions, ...producerCases]);
for (const {repo, base, head, trial} of [...natural, mutation]) {
  const id = repo + "@" + head;
  assert.match(base, sha);
  assert.match(head, sha);
  assert(base !== head && !ids.has(id));
  ids.add(id);
  assert.deepEqual(trial.full, trial.repeat);
  assert.deepEqual(trial.baseline, trial.restored);
  assert(trial.selected.passed > 0 && trial.selected.files.every(f => trial.full.files.includes(f)));
}
assert.deepEqual(natural.map(c => [c.repo, c.trial.full.passed, c.trial.selected.passed]), [
  ["unjs/unctx", 42, 23], ["unjs/unctx", 41, 22], ["unjs/unctx", 41, 27],
  ["unjs/uqr", 5, 5], ["unjs/uqr", 5, 5], ["unjs/uqr", 8, 8],
]);
for (const {trial} of natural) assert.equal(classify(trial).verdict, "no-failure");
assert.equal(mutation.repo, "unjs/uqr");
assert.equal(mutation.base, natural[3].head);
assert.deepEqual(mutation.trial.baseline, natural[3].trial.full);
assert.deepEqual(mutation.trial.selected.files, ["test/hooks.test.ts"]);
const miss = classify(mutation.trial);
assert.equal(miss.verdict, "missed");
assert.deepEqual(miss.omitted, ["test/index.test.ts"]);
assert.equal(pairs.length, 4);
assert.equal(cli.length, pairs.length);
let direct = 0, action = 0, rerun = 0, reuse = 0;
for (const [i, row] of pairs.entries()) {
  const [producer, repeat, reported] = cli[i];
  assert([row.full, row.producer, row.setup, row.compare, producer, repeat, reported]
    .every(n => Number.isSafeInteger(n) && n > 0));
  assert.equal(row.total, row.producer + row.setup + row.compare);
  assert.equal(row.exit, 1);
  assert.deepEqual(row.remaining, miss.omitted);
  assert.deepEqual(row.failed, miss.omitted);
  assert.equal(row.failures, mutation.trial.full.failures);
  direct += row.full;
  action += row.total;
  rerun += producer + repeat;
  reuse += producer + reported;
}
console.log({ consumerNatural: natural.length, controlledMiss: 1, localMs: {direct, action, rerun, reuse} });

// The independent scope is fixed before selection. Only execute the
// intersection with that scope, never count the other planned files as hits.
{
  const {refs, links} = data("imported-roots.json");
  for (const row of [refs, links]) {
    assert.match(row.head, sha);
    assert.match(row.base, sha);
    assert(row.base !== row.head && !ids.has(row.repo + "@" + row.head));
    assert.deepEqual(row.trial.baseline, row.trial.restored);
    assert.deepEqual(row.trial.full, row.trial.repeat);
  }
  assert.equal(classify(refs.trial).verdict, "no-failure");
  assert.deepEqual([refs.trial.full.files.length, refs.trial.full.passed, refs.trial.selected.passed], [9, 2254, 65]);
  const {trial, recovery, fixed, prior, remaining, scans, samples} = links;
  const outcome = classify(trial);
  assert.equal(outcome.verdict, "missed");
  assert.deepEqual(outcome.omitted, ["tests/repo/ideas-links.test.ts"]);
  assert.deepEqual(trial.full.files, [...trial.selected.files, ...outcome.omitted].sort());
  assert.deepEqual([trial.baseline.passed, trial.selected.passed, trial.full.passed], [9, 9, 9]);
  assert.match(links.fix, sha);
  assert.deepEqual(fixed.files, trial.full.files);
  assert.deepEqual([fixed.exit, fixed.passed, fixed.failed], [0, 10, []]);
  assert.deepEqual([prior.length, remaining.length], [10, 14]);
  assert(!prior.includes(outcome.omitted[0]) && prior.every((f: string) => remaining.includes(f)));
  assert.deepEqual(remaining.filter((f: string) => trial.full.files.includes(f)), outcome.omitted);
  assert.equal(scans.length, 2);
  for (const scan of scans) {
    assert(scan.test === outcome.omitted[0] && scan.eligible && scan.files.length && scan.line > 0);
    assert.deepEqual(scan.roots, ["ideas/brainstorm", "ideas/done", "ideas/in-progress"]);
  }
  assert.deepEqual(recovery.files, outcome.omitted);
  assert.deepEqual(recovery.failed, outcome.omitted);
  assert.equal(recovery.exit, 1);
  assert.equal(recovery.failures, trial.full.failures);
  let direct = 0, repeated = 0, reused = 0;
  assert.equal(samples.length, 4);
  for (const {producer, full, rerun, reuse} of samples) {
    assert([producer, full, rerun, reuse].every(ms => Number.isSafeInteger(ms) && ms > 0));
    direct += full;
    repeated += producer + rerun;
    reused += producer + reuse;
  }
  console.log({ scopedMs: {direct, repeated, reused} });
}

// The imported fixture regression is a controlled transplant. Count its
// repeated failure once, and never equate a collection error with detection.
{
  const { natural, mutation } = data("fixture-readers.json");
  assert.equal(natural.length, 3);
  for (const {repo, head, base, trial} of natural) {
    assert.equal(repo, "tinylibs/tinyspy");
    assert.match(head, sha);
    assert.match(base, sha);
    assert(head !== base && !ids.has(repo + "@" + head));
    ids.add(repo + "@" + head);
    assert.equal(classify(trial).verdict, "no-failure");
    assert.deepEqual(trial.full.files, ["test/class.test.ts", "test/index.test.ts", "test/mod/mod.test.ts"]);
    assert(trial.selected.passed > 0 && trial.selected.passed < trial.full.passed);
  }
  const {trial, evidence, prepared, fresh, samples} = mutation;
  const control = data("imported-roots.json").refs;
  assert.equal(mutation.repo, control.repo);
  assert.equal(mutation.base, control.base);
  assert.deepEqual(trial.baseline, control.trial.baseline);
  assert.match(mutation.head, sha);
  assert(mutation.head !== mutation.base && mutation.head !== control.head);
  const outcome = classify(trial);
  assert.equal(outcome.verdict, "missed");
  assert.deepEqual(outcome.omitted, ["tests/parse.test.ts"]);
  assert.deepEqual(trial.selected.files, ["tests/boundary.test.ts"]);
  assert.deepEqual(mutation.prior, []);
  assert.deepEqual(mutation.remaining, ["ts/tests/parse.test.ts"]);
  assert.equal(evidence.length, 1);
  assert(evidence[0].eligible && evidence[0].test === mutation.remaining[0] && evidence[0].line === 25);
  assert.deepEqual(evidence[0].fixture, {helper: "ts/tests/fixtures.ts", line: 5, file: "fixtures/parse.json"});
  assert.deepEqual(evidence[0].files, [evidence[0].fixture.file]);
  assert.deepEqual(prepared.failed, outcome.omitted);
  assert.deepEqual(prepared.files, outcome.omitted);
  assert.equal(prepared.failures, trial.full.failures);
  assert.equal(prepared.exit, 1);
  assert.deepEqual(mutation.failedAssertions, [48, 48, 48, 48]);
  assert.equal(prepared.passed, 58);
  assert(prepared.passed > 0 && fresh.exit === 1 && fresh.passed === 0);
  assert.notEqual(fresh.failures, trial.full.failures);
  let direct = 0, rerun = 0, reused = 0;
  assert.equal(samples.length, 4);
  for (const {producer, full, repeat, reuse} of samples) {
    assert([producer, full, repeat, reuse].every(ms => Number.isSafeInteger(ms) && ms > 0));
    direct += full;
    rerun += producer + repeat;
    reused += producer + reuse;
  }
  console.log({ fixtureReaderMs: { direct, rerun, reused } });
}

// Same controlled transplant as fixture-readers, replayed with per-file evidence.
// A second observation of this case adds no independent missed file.
{
  const { natural, mutation } = data("failure-evidence.json");
  assert.deepEqual(natural.map((r: ConsumerCase) => r.repo), ["verifiably/nodes", "verifiably/refs"]);
  for (const {repo, head, base, trial} of natural) {
    assert.match(head, sha);
    assert.match(base, sha);
    assert(head !== base && !ids.has(repo + "@" + head));
    ids.add(repo + "@" + head);
    assert.deepEqual(trial.baseline, trial.restored);
    assert.deepEqual(trial.full, trial.repeat);
    assert.equal(trial.full.exit, 0);
  }
  assert.equal(classify(natural[0].trial).verdict, "no-failure");
  assert.deepEqual(natural[0].trial.full.files, ["tests/frontmatter.test.ts", "tests/ids.test.ts", "tests/node.test.ts"]);
  assert.equal(classify(natural[1].trial).reason, "test inventory changed");
  const prior = data("fixture-readers.json").mutation;
  const {trial, prepared, fresh, samples} = mutation;
  assert.equal(mutation.head, prior.head);
  assert.equal(mutation.base, prior.base);
  assert.equal(mutation.repo, prior.repo);
  assert.equal(classify(trial).verdict, "missed");
  assert.deepEqual(trial.full.failed, ["tests/parse.test.ts"]);
  assert.equal(trial.full.failures, prior.trial.full.failures);
  assert.deepEqual(trial.full.failure_evidence, [
    { file: trial.full.failed[0], failed_tests: 48, digest: trial.full.failures },
  ]);
  assert.deepEqual(fresh.failure_evidence, [{ file: trial.full.failed[0], failed_tests: 0 }]);
  assert.deepEqual(fresh.failed, prepared.failed);
  assert.equal(fresh.exit, 1);
  assert.equal(prepared.exit, 1);
  assert.equal(classify({...trial, selected: prepared}).verdict, "detected");
  assert.equal(classify({...trial, selected: fresh}).verdict, "inconclusive");
  let direct = 0, rerun = 0, reused = 0;
  assert.equal(samples.length, 4);
  for (const {producer, full, repeat, reuse} of samples) {
    assert([producer, full, repeat, reuse].every(ms => Number.isSafeInteger(ms) && ms > 0));
    direct += full;
    rerun += producer + repeat;
    reused += producer + reuse;
  }
  console.log({ failureEvidenceMs: { direct, rerun, reused } });
}

// Deliberately sampled from an upstream snapshot repair. Never pool these
// scoped observations with consecutive windows or generated mutations.
{
  const { bundle, sync, holdout, automatic, rules, directory, remaining, run, timing_ms } = data("repo-roots.json");
  for (const row of [bundle, sync, holdout]) {
    assert.match(row.base, sha);
    assert.match(row.head, sha);
    assert.notEqual(row.base, row.head);
  }
  assert.equal(sync.repo, "tinylibs/tinybench");
  assert.equal(classify(sync.trial).verdict, "no-failure");
  assert.equal(bundle.repo, "toss/es-toolkit");
  const outcome = classify(bundle.trial);
  assert.equal(outcome.verdict, "missed");
  assert.deepEqual(outcome.omitted, ["bundle-size/curry.spec.ts"]);
  assert.deepEqual(bundle.trial.selected.files, []);
  assert.match(bundle.beforeRepair.sha, sha);
  assert.match(bundle.repair.sha, sha);
  assert.deepEqual(bundle.beforeRepair.run, bundle.trial.full);
  assert.deepEqual(bundle.repair.run, bundle.trial.baseline);
  assert.deepEqual(automatic, { status: "no-match", remaining: [] });
  const tracked = new Map<string, string>(bundle.trial.full.files.map((f: string) => [bundle.project + "/" + f, "oid"]));
  const diff = ["curry.spec.ts", "curry.ts", "curryRight.spec.ts", "curryRight.ts"].map(f => "src/function/" + f);
  const raw = JSON.stringify(rules) + "\n";
  const replay = directoryMatches(raw, bundle.project, diff, tracked);
  assert.equal(holdout.repo, bundle.repo);
  assert.equal(holdout.project, bundle.project);
  assert.notEqual(holdout.head, bundle.head);
  assert.equal(classify(holdout.trial).verdict, "no-failure");
  assert.deepEqual(holdout.trial.full.files, bundle.trial.full.files);
  const other = directoryMatches(raw, holdout.project, ["src/function/negate.ts", "src/function/negate.spec.ts"], tracked);
  assert.deepEqual(other, holdout.directory);
  assert.deepEqual(other.matches.map(m => m.test), remaining);
  assert.deepEqual(holdout.run.files, run.files);
  assert.equal(holdout.run.exit, 0);
  assert.ok(holdout.run.passed > 0);
  assert.deepEqual(replay, directory);
  assert.deepEqual(replay.matches.map(m => m.test), remaining);
  assert.deepEqual(remaining, run.files.map((f: string) => bundle.project + "/" + f));
  assert.equal(classify({ ...bundle.trial, selected: run }).verdict, "detected");
  assert.deepEqual(run.failure_evidence, bundle.trial.full.failure_evidence);
  const total = (key: string) => timing_ms.reduce((sum: number, row: Record<string, number>) => {
    assert.ok(Number.isSafeInteger(row[key]) && row[key] > 0);
    return sum + row[key];
  }, 0);
  assert.ok(timing_ms.length > 0);
  console.log({ bundleLocalMs: { direct: total("full"), repeated: total("producer") + total("repeat"),
    reused: total("producer") + total("reuse") } });
}

// Separate passing natural controls from the deliberately stale file snapshot.
{
  const { natural, costs, control } = data("reader-planning.json");
  assert.deepEqual(natural.map((r: ConsumerCase) => r.repo), [
    "unjs/knitwork", "unjs/knitwork", "unjs/knitwork", "unjs/confbox", "unjs/confbox",
  ]);
  for (const {repo, head, base, trial} of natural) {
    assert.match(head, sha);
    assert.match(base, sha);
    assert(head !== base && !ids.has(repo + "@" + head));
    ids.add(repo + "@" + head);
    assert.equal(classify(trial).verdict, "no-failure");
    assert.deepEqual(trial.selected, trial.full);
  }
  for (const key of ["radix", "knit"]) {
    const sample = costs[key];
    const covered = key === "radix";
    assert.equal(sample.status, covered ? "covered" : "no-match");
    assert.deepEqual(sample.overlap, covered ? ["test/scenarios.test.ts"] : []);
    assert.equal(sample.head, covered ? control.base : natural[0].head);
    assert.equal(sample.pairs.length, covered ? 8 : 6);
    function median(field: "before" | "after") {
      const ms: number[] = sample.pairs.map((row: Record<string, number>) => row[field]);
      assert(ms.every(t => Number.isSafeInteger(t) && t > 0));
      ms.sort((a, b) => a - b);
      return (ms[ms.length / 2 - 1] + ms[ms.length / 2]) / 2;
    }
    console.log({ readerPlanning: key, beforeMs: median("before"), afterMs: median("after") });
  }
  assert.equal(control.repo, "h3js/rou3");
  assert.match(control.head, sha);
  assert.match(control.base, sha);
  const outcome = classify(control.trial);
  assert.equal(outcome.verdict, "missed");
  assert.deepEqual(outcome.omitted, ["test/find-all.test.ts"]);
  assert.deepEqual(control.remaining, outcome.omitted);
  assert.equal(control.evidence[0].file, "test/.snapshot/compiled-all.mjs");
  assert.equal(control.evidence[0].kind, "snapshot");
  assert.equal(classify({...control.trial, selected: control.run}).verdict, "detected");
  assert.deepEqual(control.run.failure_evidence, control.trial.full.failure_evidence);
}

// Escaping a fixture argument should not hide its reader. Keep the
// constructed regression separate from the natural passing scopes.
{
  const { natural, control } = data("escaped-fixtures.json");
  assert.deepEqual(natural.map((r: ConsumerCase) => r.repo),
    ["unjs/hookable", "unjs/magicast", "unjs/magicast"]);
  for (const {repo, head, base, trial, initial} of natural) {
    assert.match(head, sha);
    assert.match(base, sha);
    assert(head !== base && !ids.has(repo + "@" + head));
    ids.add(repo + "@" + head);
    if (repo === "unjs/magicast") {
      assert.equal(initial.missing, "source-map");
      assert.equal(initial.exit, 1);
      assert.equal(initial.passed, 0);
      assert.deepEqual(initial.failed, trial.baseline.files);
    }
    assert.equal(classify(trial).verdict, "no-failure");
    assert.deepEqual(trial.selected, trial.full);
  }
  assert.equal(control.repo, "verifiably/refs");
  assert.match(control.base, sha);
  assert.match(control.head, sha);
  const { trial, run, prior, remaining, evidence } = control;
  assert.deepEqual(trial.selected.files, ["tests/boundary.test.ts"]);
  const outcome = classify(trial);
  assert.equal(outcome.verdict, "missed");
  assert.deepEqual(outcome.omitted, ["tests/verdicts.test.ts"]);
  assert.deepEqual(prior, { remaining: [], status: "no-match" });
  assert.deepEqual(remaining, ["ts/tests/verdicts.test.ts"]);
  assert.equal(evidence.length, 1);
  assert(evidence[0].eligible && evidence[0].test === remaining[0] && evidence[0].line === 7);
  assert.deepEqual(evidence[0].fixture, {
    helper: "ts/tests/fixtures.ts", line: 5, file: "fixtures/registry.verdicts.json",
  });
  assert.deepEqual(run.files, outcome.omitted);
  assert.deepEqual(run.failure_evidence, [{file: run.files[0], failed_tests: 1, digest: trial.full.failures}]);
  assert.equal(classify({...trial, selected: run}).verdict, "detected");
}

// These are targeted replays. The curry miss and negate control already
// appear in repo-roots.json and must not inflate the discovery denominator.
{
  const { rules, esToolkit, pkgTypes } = data("exact-inputs.json");
  const prior = data("repo-roots.json");
  assert.deepEqual(rules.broad, prior.rules);
  assert.deepEqual(esToolkit[0].trial, prior.bundle.trial);
  assert.deepEqual(esToolkit[1].trial, prior.holdout.trial);
  const seenHeads = new Set<string>();
  for (const row of [...esToolkit, ...pkgTypes]) {
    assert.match(row.base, sha);
    assert.match(row.head, sha);
    assert.notEqual(row.base, row.head);
    assert.ok(!seenHeads.has(row.head));
    seenHeads.add(row.head);
  }
  for (const { failedBaseline, trial } of pkgTypes) {
    assert.equal(classify({ ...trial, baseline: failedBaseline }).verdict, "inconclusive");
    assert.equal(classify(trial).verdict, "no-failure");
    assert.deepEqual(trial.selected, trial.full);
    assert.ok(trial.full.passed > 0 && trial.full.skipped > 0);
  }
  for (const { trial, diff, plans, head } of esToolkit) {
    const missed = head === prior.bundle.head;
    assert.equal(classify(trial).verdict, missed ? "missed" : "no-failure");
    assert.deepEqual(trial.full.files, prior.bundle.trial.full.files);
    assert.deepEqual(trial.selected.files, []);
    const tracked = new Map<string, string>(trial.full.files.map((f: string) => ["benchmarks/" + f, "oid"]));
    for (const key of ["broad", "exact"]) {
      const plan = plans[key];
      const replay = directoryMatches(JSON.stringify(rules[key]) + "\n", "benchmarks", diff, tracked);
      assert.deepEqual(replay, plan.directory);
      assert.deepEqual(replay.matches.map(m => m.test), plan.remaining);
      if (missed || key === "broad") {
        assert.deepEqual(plan.remaining, prior.remaining);
        assert.deepEqual(plan.run.files, prior.run.files);
        assert.equal(plan.status, missed ? "failed" : "passed");
        assert.equal(classify({ ...trial, selected: plan.run }).verdict, missed ? "detected" : "no-failure");
        assert.deepEqual(plan.run.failure_evidence, trial.full.failure_evidence);
      } else {
        assert.deepEqual(plan.remaining, []);
        assert.equal(plan.status, "no-match");
        assert.equal(plan.run, undefined);
      }
    }
  }
  assert.equal(esToolkit.length, 4);
  assert.equal(pkgTypes.length, 2);
  for (const batch of ["timing", "concurrentTiming"]) {
    const totals = { direct: 0, broad: 0, repeat: 0, exact: 0 };
    for (const sample of esToolkit) {
      assert.equal(sample[batch].length, 2);
      for (const row of sample[batch]) {
        for (const k of ["producer", "direct", "broad", "repeat", "exact"])
          assert.ok(Number.isSafeInteger(row[k]) && row[k] > 0);
        totals.direct += row.direct;
        for (const k of ["broad", "repeat", "exact"] as const) totals[k] += row.producer + row[k];
      }
    }
    console.log({ exactInputsMs: totals, batch });
  }
}

// Commit audits filtered by file vs an independent directory invocation.
{
  type Costs = { producer: number; direct: number; repeat: number; reuse: number };
  const panel: {
    repository: string; test_scope: string[]; unscoped: Run;
    cases: Array<{
      base: string; head: string; runs: Trial; independent_sha256: string;
      audit_ms: number; independent_ms: Record<string, number>;
      concurrent_ms: Costs[]; costs_ms: Costs[];
    }>;
  } = data("scoped-controls.json");
  assert.equal(panel.repository, "josdejong/jsonrepair");
  assert.deepEqual(panel.unscoped.failed, ["test-lib/cli.test.js", "test-lib/lib.test.js"]);
  assert.equal(panel.unscoped.failure_evidence?.reduce((n, r) => n + r.failed_tests, 0), 11);
  assert.equal(panel.test_scope.length, 5);
  assert.equal(new Set(panel.cases.map(c => c.head)).size, 3);
  const batch = tally();
  for (const c of panel.cases) {
    assert.ok(sha.test(c.base) && sha.test(c.head) && c.base !== c.head);
    count(batch, c.runs);
    const ordered = steps.map(step => c.runs[step as keyof Trial]);
    assert.equal(createHash("sha256").update(JSON.stringify(ordered)).digest("hex"), c.independent_sha256);
    for (const step of steps) {
      const run = c.runs[step as keyof Trial];
      if (step !== "selected") assert.deepEqual(run.files, panel.test_scope);
      assert.ok(run.files.includes("src/index.test.ts"));
      assert.ok(c.independent_ms[step] > 0);
    }
    assert.ok(c.audit_ms > 0);
  }
  assert.equal(batch.conclusive, 3);
  assert.equal(batch.failed, 0);
  for (const series of ["concurrent_ms", "costs_ms"] as const) {
    const totals = { direct: 0, repeat: 0, reuse: 0, consumer: 0 };
    for (const c of panel.cases) {
      assert.equal(c[series].length, 2);
      for (const row of c[series]) {
        for (const k of ["producer", "direct", "repeat", "reuse"] as const)
          assert.ok(Number.isSafeInteger(row[k]) && row[k] > 0);
        totals.direct += row.direct;
        totals.repeat += row.producer + row.repeat;
        totals.reuse += row.producer + row.reuse;
        totals.consumer += row.reuse;
      }
    }
    console.log({ scopedAudit: batch, series, totals });
  }
}

// Price each audit with the first consumer, then check direction against
// the second pair. Do not use the held-out consumer to set the budget.
{
  type Pair = { direct: number; producer: number; repeat: number; reuse: number };
  const panel: { repo: string; cases: Array<{
    base: string; head: string; runs: Trial; independent_sha256: string;
    timing_ms: Omit<ReturnType<typeof auditTiming>, "comparison">; wall: number;
    costs_ms: Pair[]; independent_ms: Record<string, number>;
  }> } = data("timing-budget.json");
  assert.equal(panel.repo, "unjs/std-env");
  assert.equal(panel.cases.length, 3);
  assert.equal(new Set(panel.cases.map(c => c.head)).size, panel.cases.length);
  const batch = tally();
  const totals = { direct: 0, repeat: 0, reuse: 0, consumer: 0, slower: 0, corroborated: 0 };
  for (const c of panel.cases) {
    assert.ok(sha.test(c.base) && sha.test(c.head) && c.base !== c.head);
    count(batch, c.runs);
    const ordered = steps.map(step => c.runs[step as keyof Trial]);
    assert.equal(createHash("sha256").update(JSON.stringify(ordered)).digest("hex"), c.independent_sha256);
    for (const step of steps) {
      if (step !== "selected")
        assert.deepEqual(c.runs[step as keyof Trial].files, ["test/agents.test.ts", "test/index.test.ts"]);
      assert.ok(c.independent_ms[step] > 0 && c.timing_ms.runner[step as keyof Trial] > 0);
    }
    assert.equal(c.costs_ms.length, 2);
    const [first, second] = c.costs_ms;
    const { runner, audit, headroom } = c.timing_ms;
    assert.ok(c.wall >= audit && audit >= Math.max(...Object.values(runner)));
    // These archived reports predate comparison. Check every original field
    // and independently derive the expected decision for each losing pair.
    const replay = auditTiming(classify(c.runs).verdict, c.runs.selected, runner, audit, first.reuse);
    assert.deepEqual(replay, { ...c.timing_ms, comparison: {
      overhead_limit_exclusive: c.timing_ms.headroom!.min + first.reuse,
      outcome: "direct-faster",
    } });
    assert.ok(headroom && headroom.max < 0);
    totals.corroborated += Number(second.producer + second.reuse > second.direct);
    for (const row of c.costs_ms) {
      for (const key of ["direct", "producer", "repeat", "reuse"] as const)
        assert.ok(Number.isSafeInteger(row[key]) && row[key] > 0);
      totals.direct += row.direct;
      totals.repeat += row.producer + row.repeat;
      totals.reuse += row.producer + row.reuse;
      totals.consumer += row.reuse;
      totals.slower += Number(row.producer + row.reuse > row.direct);
    }
  }
  assert.equal(batch.failed, 0);
  console.log({ timingBudgetMs: totals, batch });
}
