#!/usr/bin/env bash
# Build a private module tree so neither npm nor the compiler uses the target checkout.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "${1:?expected empty runtime directory}"
[[ -z "$(ls -A)" ]] || { echo "Expected an empty runtime directory" >&2; exit 1; }
mkdir -p actions/vitest
cp "$here"/package{,-lock}.json .
cp "$here/../bridge.ts" actions/vitest/
cp -R "$here/../../../src" .
npm ci --prefer-offline --ignore-scripts --no-audit --no-fund
