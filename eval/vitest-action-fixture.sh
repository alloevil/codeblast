#!/usr/bin/env bash
# Make the same two commits in independent disposable workspaces.
set -euo pipefail
root=${GITHUB_WORKSPACE:?}
deps=$(realpath -e "$(dirname "$0")/selection/node_modules")
cd "$root"
[[ ! -e .git && ! -e web ]] || exit 2
git init -q
export GIT_AUTHOR_DATE="2026-01-01T00:00:00Z" GIT_COMMITTER_DATE="2026-01-01T00:00:00Z"
commit() {
  git add web/data.txt web/*.test.ts web/package.json
  git -c core.hooksPath=/dev/null -c user.name=Fixture -c user.email=fixture@example.invalid -c commit.gpgsign=false commit -qm fixture
}
mkdir web
ln -s "$deps" web/node_modules
echo '{"type":"module"}' > web/package.json
for name in left right extra; do
  cat >"web/$name.test.ts" <<'TEST'
import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
it("private-title", () => expect(readFileSync("data.txt", "utf8")).toBe("after"));
TEST
done
printf before > web/data.txt
commit
printf after > web/data.txt
commit
