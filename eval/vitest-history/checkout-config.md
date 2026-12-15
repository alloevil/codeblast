# Reusing a checkout with local runner settings

## Controlled false pass

Use an isolated Git fixture with Vitest 4.1.11 installed and
node_modules/ and vitest.config.mjs ignored. Commit a green fixture.txt,
a control.test.ts containing a passing smoke test, and this reader.test.ts.

```ts
import { test, expect } from "vitest"
import { readFileSync } from "node:fs"
test("smoke", () => expect(2 + 2).toBe(4))
test("reads fixture", () => expect(readFileSync("fixture.txt", "utf8").trim()).toBe("green"))
```

Change the fixture to red and append a comment to the control test.
Commit both. Store the runner report outside the checkout. In a clean
checkout with no local runner config, run these commands.

```sh
base=$(git rev-parse HEAD^)
head=$(git rev-parse HEAD)
node node_modules/vitest/vitest.mjs run --changed "$base" --reporter=json --outputFile="$report"
codeblast supplement . --base "$base" --compare-report "$report" --report-head "$head" --run --reuse-checkout --json
```

The parent passed three assertions. Selection passed one. Both independent
child runs without --changed failed the reader and restoring the parent
passed again. The clean consumer caught the failure. Now create an ignored
vitest.config.mjs containing the following line and repeat only the consumer.

```js
export default { test: { testNamePattern: /smoke/ } }
```

At 040dbbf, Git status stayed clean. Checkout reuse returned passed with one
skipped assertion. The default clone still failed the reader. The new
guard rejects this setup before invoking Vitest, with exit 2. Refusing
ambiguous evidence does not count as finding the assertion failure.
No test is automatically retried and no local file is removed.

The same check runs after the consumer, including for a config written
by a test. It covers standard Vite and Vitest config names in the launch
directory. It cannot detect every ignored input, an imported helper, or
a file created and removed during execution. Use a fresh disposable
checkout if the inputs cannot be controlled.

## Natural comparison set

Use Node 24.24.0, Vitest 4.1.11 and UTC. Run the parent, the head
with --changed against the parent, the head twice without selection,
then the restored parent. Compare file paths, assertion titles, suite
paths and statuses. For each case supply the same file filters and
--bail=0. These are independent scoped controls, excluding builds and
type checks.

* [TanStack Store 410](https://github.com/TanStack/store/commit/84fdd68092e7452971e878ad67a5a2657d128caa)
  and [427](https://github.com/TanStack/store/commit/772f7812c985996deb4e9a56ee0f5034855a43d1)
  use packages/store/tests/{batch.test,compare.spec,effect.test}.ts from
  the repository root. The new async-atom file in 410 lacks a parent
  counterpart. Exclude it from both sides. An external Vitest config
  used the Node environment, pool forks and execArgv ["--harmony-temporal"].
  Without this experimental flag the Temporal test failed on both sides of
  427, including the restored parent. Exclude that trial as inconclusive.
  With Temporal available, 410 selected 3 of 24 passing assertions and
  427 selected all 28. These runs do not duplicate the jsdom CI setup.
* [TanStack Query 12787](https://github.com/TanStack/query/commit/ff9d9f96dd6b5ea2605d26b087a55d602823f003)
  uses packages/query-core/src/__tests__/{notifyManager,subscribable,timeoutManager}.test.tsx
  and links @tanstack/query-test-utils to the unchanged workspace source.
  Selection passed 8 assertions and both controls passed 22. For partial
  reuse map these three files explicitly to packages/query-core/src/notifyManager.ts
  using repoFiles rules. This is a declared workload. Only notifyManager
  is covered by the changed run. Compare the duplicate supplement,
  report reuse with a new checkout and report reuse in the current
  disposable checkout against one direct run of the three files.

None of these historical controls produced an omitted failing file.
Do not use the controlled omission to estimate historical recall.
