#!/usr/bin/env bash
set -euo pipefail
tool=$PWD
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
export RUNNER_TEMP="$d" GITHUB_OUTPUT="$d/out" GITHUB_STEP_SUMMARY="$d/summary" GITHUB_ENV="$d/env"
export GITHUB_JOB=tests GITHUB_REPOSITORY=fixture/repo GITHUB_RUN_ID=123 GITHUB_RUN_ATTEMPT=1
export CB_BASE=HEAD^ CB_SUITE=web CB_PROJECT=web CB_SHARDS=2 CB_AUTO_DIRS=false CB_READS="" CB_OUTCOME=success
for name in producer consumer; do
  export GITHUB_WORKSPACE="$d/$name"
  mkdir "$GITHUB_WORKSPACE"
  bash eval/vitest-action-fixture.sh
done
mkdir "$d/runtime"
bash actions/vitest/runtime/install.sh "$d/runtime"
# Never let npm ci replace dependencies in a populated directory.
if bash actions/vitest/runtime/install.sh "$d/runtime" 2>"$d/refusal"; then exit 1; fi
grep -q "Expected an empty runtime directory" "$d/refusal"
node -e 'const p=require(process.argv[1]); if (Object.keys(p.dependencies).join()!=="typescript") process.exit(1)' "$d/runtime/package.json"
bridge() {
  : > "$GITHUB_OUTPUT"
  if [[ $1 == stage ]]; then
    (cd "$tool/actions/vitest" && node --experimental-strip-types bridge.ts stage)
  else
    node --experimental-strip-types "$d/runtime/actions/vitest/bridge.ts" "$1"
  fi
}
value() { sed -n "s/^$1=//p" "$GITHUB_OUTPUT"; }
reject() {
  local code=0
  "$@" 2>"$d/log" || code=$?
  [[ $code == 2 ]] || { cat "$d/log"; echo "Expected invalid inputs, got $code"; exit 1; }
}
start() {
  export GITHUB_WORKSPACE="$d/producer"
  : > "$GITHUB_ENV"
  CB_MODE=prepare bridge stage
  CODEBLAST_REPORT=$(sed -n 's/^CODEBLAST_REPORT=//p' "$GITHUB_ENV")
  export CODEBLAST_REPORT
  test ! -e "$CODEBLAST_REPORT"
}
produce() {
  start
  (cd "$GITHUB_WORKSPACE/web" && node node_modules/vitest/vitest.mjs run "$1.test.ts" --reporter=default --reporter=json --outputFile.json="$CODEBLAST_REPORT")
  export CB_MODE=publish
  CB_OUTCOME=failure reject bridge stage
  bridge stage
  if grep -Rq -F -e 'private-title' -e "$d" "$(value upload)"; then exit 1; fi
}
consume() {
  export GITHUB_WORKSPACE="$d/consumer" CB_MODE=plan
  bridge stage
  CB_DOWNLOAD=$(value download)
  export CB_DOWNLOAD
  [[ $(value pattern) == 'cb-vitest-123-1-web.*' ]]
}
reject env CB_MODE=prepare CB_SHARD=3 node --experimental-strip-types actions/vitest/bridge.ts stage
export CB_SHARD=1
start
CB_MODE=publish reject bridge stage
echo '{"success":false,"testResults":[]}' > "$CODEBLAST_REPORT"
CB_MODE=publish reject bridge stage
produce left
first=$(value name)
one=$(value upload)
# A shard produced with Node must match the previous Bun implementation byte for byte.
mv "$one" "$d/node-shard"
(cd "$tool/actions/vitest" && bun --no-env-file bridge.ts stage)
cmp "$d/node-shard/manifest.json" "$one/manifest.json"
cmp "$d/node-shard/report.json" "$one/report.json"
mv "$one" "$d/bun-shard"
mv "$d/node-shard" "$one"
export CB_SHARD=2
produce right
second=$(value name)
two=$(value upload)
consume
export CB_MODE=run
reject bridge compare
cp -r "$two" "$CB_DOWNLOAD/$second"
reject bridge compare
cp -r "$one" "$CB_DOWNLOAD/$first"
GITHUB_RUN_ATTEMPT=2 reject bridge compare
GITHUB_RUN_ID=124 reject bridge compare
GITHUB_REPOSITORY=another/repo reject bridge compare
CB_PROJECT=. reject bridge compare
CB_BASE=invalid reject bridge compare
echo dirty > "$GITHUB_WORKSPACE/web/data.txt"
reject bridge compare
printf after > "$GITHUB_WORKSPACE/web/data.txt"
echo ' ' >> "$CB_DOWNLOAD/$first/report.json"
reject bridge compare
cp "$one/report.json" "$CB_DOWNLOAD/$first/report.json"
CB_MODE=plan bridge compare
test "$(value status)" = planned
test "$(value overlap)" = 2
test "$(value remaining)" = 1
CB_MODE=plan CB_AUTO_DIRS=true bridge compare
grep -Fq 'Remaining files matched only by inferred directories: **0**.' "$GITHUB_STEP_SUMMARY"
test "$(value status)" = planned
test "$(value overlap)" = 2
test "$(value remaining)" = 1
bridge compare
test "$(value status)" = passed
node -e 'const d = require(process.argv[1]); if(d.run.files.join()!=="extra.test.ts" || d.producer.sources.length!==2 || d.producer.head!==d.head)process.exit(1)' "$(value report)"
if grep -q -F -e 'private-title' -e 'data.txt' "$GITHUB_STEP_SUMMARY"; then exit 1; fi
# A separate consumer can opt in only with a clean, disposable checkout.
CB_MODE=plan CB_REUSE_CHECKOUT=true reject bridge stage
CB_REUSE_CHECKOUT=typo reject bridge compare
for name in producer consumer; do
  echo /web/node_modules >> "$d/$name/.git/info/exclude"
done
touch "$GITHUB_WORKSPACE/untracked"
CB_REUSE_CHECKOUT=true reject bridge compare
rm "$GITHUB_WORKSPACE/untracked"
CB_REUSE_CHECKOUT=true bridge compare
test "$(value status)" = passed
node -e 'const d = require(process.argv[1]); if(d.checkout!=="current" || d.run.files.join()!=="extra.test.ts")process.exit(1)' "$(value report)"
grep -Fq 'Checkout reuse enabled' "$GITHUB_STEP_SUMMARY"
# With one artifact the downloader can place the files directly in the destination.
export CB_SHARDS=1 CB_SHARD=1
# A single producer can compare the original bytes in place without transfers.
start
(cd "$GITHUB_WORKSPACE/web" && node node_modules/vitest/vitest.mjs run --reporter=json --outputFile="$CODEBLAST_REPORT")
(
  export CB_SOURCE=local CB_MODE=plan
  CB_OUTCOME=failure reject bridge stage
  CB_MODE=publish reject bridge stage
  CB_SHARDS=2 reject bridge stage
  CB_SOURCE=typo reject bridge stage
  bridge stage
  test "$(value compare)" = true
  test -z "$(value upload)$(value download)$(value pattern)"
  GITHUB_JOB=other reject bridge compare
  CB_SUITE=other reject bridge compare
  GITHUB_WORKSPACE="$d/consumer" reject bridge compare
  CB_OUTCOME=skipped reject bridge compare
  CB_MODE=run bridge compare
  test "$(value status)" = covered
  test "$(value overlap)" = 3
  node -e 'const d = require(process.argv[1]); if(d.executed || d.producer.source!=="local" || d.producer.sources[0]!==d.report.sha256)process.exit(1)' "$(value report)"
)
produce left
single=$(value upload)
consume
cp "$single/"*.json "$CB_DOWNLOAD/"
bridge compare
test "$(value remaining)" = 2
mv "$CB_DOWNLOAD/report.json" "$d/other"
ln -s "$d/other" "$CB_DOWNLOAD/report.json"
reject bridge compare
mv -f "$d/other" "$CB_DOWNLOAD/report.json"
export GIT_COMMITTER_DATE="2026-01-02T00:00:00Z"
# Change the candidate in both clones. Only a successful shard may be published,
# and a failed supplemental Vitest run must still fail the consumer.
for name in producer consumer; do
  (
    cd "$d/$name"
    sed -i 's/toBe("after")/toBe("before")/' web/extra.test.ts
    git -c user.name=Fixture -c user.email=fixture@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null \
      commit --date="2026-01-02T00:00:00Z" -qam failure
  )
done
reject bridge compare
export CB_BASE=HEAD~2
produce left
single=$(value upload)
consume
cp "$single/"*.json "$CB_DOWNLOAD/"
code=0
CB_MODE=run bridge compare || code=$?
test "$code" = 1
test "$(value status)" = failed
grep -q 'extra.test.ts' "$(value report)"
code=0
GITHUB_WORKSPACE="$d/producer" CB_SOURCE=local CB_MODE=run bridge compare || code=$?
test "$code" = 1
test "$(value status)" = failed
code=0
GITHUB_WORKSPACE="$d/producer" CB_SOURCE=local CB_MODE=run CB_REUSE_CHECKOUT=true bridge compare || code=$?
test "$code" = 1
test "$(value status)" = failed
node -e 'const d = require(process.argv[1]); if(d.checkout!=="current" || d.run.failed.join()!=="extra.test.ts")process.exit(1)' "$(value report)"
grep -Fq 'Failed tests: 1. Failed files without a failed test: 0.' "$GITHUB_STEP_SUMMARY"
# Same failing file and exit, but this time it cannot collect any tests.
(
  cd "$d/producer"
  sed -i '1i throw Error("private-setup")' web/extra.test.ts
  git -c user.name=Fixture -c user.email=fixture@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null \
    commit -qam collection
)
export CB_BASE=HEAD~3
produce left
code=0
CB_SOURCE=local CB_MODE=run bridge compare || code=$?
test "$code" = 1
test "$(value status)" = failed
grep -Fq 'Failed tests: 0. Failed files without a failed test: 1.' "$GITHUB_STEP_SUMMARY"
if grep -Fq -e private-title -e private-setup "$GITHUB_STEP_SUMMARY" "$(value report)"; then exit 1; fi
echo "Vitest action smoke passed"
