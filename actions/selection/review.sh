#!/usr/bin/env bash
set -euo pipefail
tool="$GITHUB_ACTION_PATH/../../dist/bin.js"
out=$(mktemp "$RUNNER_TEMP/selection-XXXXXXXX.json")
args=(supplement "$GITHUB_WORKSPACE" "--base=$CB_BASE" "--head=$CB_HEAD" "--project=$CB_PROJECT" --json)
case "${CB_AUTO_DIRS:-false}" in
  true) args+=(--auto-dirs) ;;
  false) ;;
  *) exit 2 ;;
esac
if [[ -n "${CB_READS:-}" ]]; then
  [[ "$CB_READS" = /* ]] || exit 2
  reads=$(realpath -e -- "$CB_READS")
  [[ "$reads" = "$(realpath -e -- "$RUNNER_TEMP")/"* && -f "$reads" ]] || exit 2
  args+=("--reads=$reads")
fi
if [[ -n "$CB_LIST" ]]; then
  list=$(realpath -e -- "$CB_LIST")
  [[ "$list" = "$(realpath -e -- "$RUNNER_TEMP")/"* && -f "$list" ]] || exit 2
  args+=("--compare-list=$list")
fi
# Never interpret strings from a plan as commands, annotations or Markdown.
node "$tool" "${args[@]}" > "$out" || { echo "Could not compute plan. Check history and input paths."; exit 2; }
node --input-type=module - "$out" <<'NODE'
import fs from "node:fs";
const file=process.argv[2];
const result=JSON.parse(fs.readFileSync(file,"utf8"));
if(result.executed!==false || result.narrow!==false || result.exit!==0)throw Error("Expected static review");
const base=result.eligible.length, matched=result.overlap.length, additional=result.remaining.length;
const unchanged=result.projections.filter(p=>p.unchanged&&result.remaining.includes(p.source)).length;
const text=[
"## Codeblast · Test selection",
"",
"| Eligible readers | Already listed | Candidates to review | Manual |",
"| ---: | ---: | ---: | ---: |",
"| "+base+" | "+(result.comparison==="listed"?matched:"No list")+" | "+additional+" | "+result.manual.length+" |",
"",
...(result.observed?["Observed readers matched: "+result.observed.matched.length+". Added before list comparison: "+result.observed.added.length+". New project files without read history: "+result.observed.new_files.length+".",""]:[]),
"Unchanged recognized slices among candidates: "+unchanged+". No files excluded by this hint.",
"",
"Planning only. Confirm actual execution and inspect fallback jobs before calling a gap.",
"",
].join("\n");
fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,text);
fs.appendFileSync(process.env.GITHUB_OUTPUT,"report="+file+"\ncandidates="+base+"\nadditional="+additional+"\n");
NODE
