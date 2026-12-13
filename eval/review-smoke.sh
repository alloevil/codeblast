#!/usr/bin/env bash
set -euo pipefail
export GITHUB_ACTION_PATH="$PWD/actions/selection"
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
export RUNNER_TEMP="$d" GITHUB_WORKSPACE="$d/target" GITHUB_OUTPUT="$d/output" GITHUB_STEP_SUMMARY="$d/summary"
export CB_PROJECT=. CB_LIST="" CB_HEAD=HEAD
mkdir "$GITHUB_WORKSPACE"
cd "$GITHUB_WORKSPACE"
git init -q
commit() {
  git add .
  git -c user.name=Fixture -c user.email=fixture@example.invalid -c core.hooksPath=/dev/null -c commit.gpgsign=false commit -qm fixture
}
printf 'old' > data.txt
printf "import { it } from 'vitest'; import { readFileSync } from 'node:fs'; it('data',()=>readFileSync('data.txt','utf8'))" > 'check.test.ts'
commit
export CB_BASE
CB_BASE=$(git rev-parse HEAD)
printf 'new' >data.txt
commit
bash "$GITHUB_ACTION_PATH/review.sh"
grep -qx 'additional=1' "$GITHUB_OUTPUT"
export CB_LIST="$d/list.json"
echo '[{"file":"check.test.ts"}]' > "$CB_LIST"
bash "$GITHUB_ACTION_PATH/review.sh"
grep -qx 'additional=0' "$GITHUB_OUTPUT"
grep -q 'Planning only' "$GITHUB_STEP_SUMMARY"
export CB_LIST="$GITHUB_ACTION_PATH/action.yml"
if bash "$GITHUB_ACTION_PATH/review.sh"; then exit 1; fi
echo "selection action smoke passed"
