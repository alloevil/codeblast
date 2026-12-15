# Auditing assertion stability

Reference baseline 040dbbf. The comparisons below use Node 24.24.0,
Vitest 4.1.11 and fresh local checkouts. Keep the existing CI jobs. A
measured difference between runners is not a measured pipeline saving.

## Reproducing the false clean result

In a disposable Git repository with Vitest installed and node_modules
ignored, commit these files at the root.

`vitest.config.ts`

```ts
export default {
  define: { MODE: JSON.stringify(process.argv.includes("--changed") ? "changed" : "normal") }
}
```

`control.test.ts`

```ts
import { test, expect } from "vitest"
test("stable smoke", () => expect(1).toBe(1))
test(MODE === "changed" ? "different green check" : "normal green check",
  () => expect(true).toBeTruthy())
```

`extra.test.ts`

```ts
import { test } from "vitest"
test("independent", () => {})
```

Append a comment to control.test.ts and commit. Run
`codeblast audit-selection . --base HEAD^ --timing --json`.
The selected file passes two assertions in both modes, but one title
changes. The old audit returned no-failure and reported 58 to 364 ms of
runner headroom in one observation. The new audit returns inconclusive
(exit 2) without headroom. This is a controlled comparability check.

The earlier inventory check (213449b) catches the different titles above.
For a separate collision probe, use the same config and independent test
but start with this control file before adding the comment.

```ts
import { describe, expect, test } from "vitest"
test("stable smoke", () => expect(1).toBe(1))
if (MODE === "changed") describe("api read", () => test("record", () => expect(1).toBe(1)))
else describe("api", () => describe("read", () => test("record", () => expect(2).toBe(2))))
```

Both branches emit the same full name, api read record. One has a single
ancestor and the other has two. The inventory check alone returned
no-failure with 49 to 93 ms headroom. Preserving title boundaries makes
the result inconclusive and suppresses headroom. The failure digest
format remains unchanged. The new live check also applies to failed
assertions. Archived summary counts cannot reconstruct suite boundaries.

In a separate fixture a literal read of fixture.txt expected green.
Changing green to red and touching an unrelated passing test led to a
successful selection with a repeatably failing omitted reader. Both
versions returned missed (exit 1). Keep this controlled omission out of
the historical rate.

## Independent checks on upstream changes

For each case run Vitest on the parent, child with --changed against the
parent, child twice without selection, then restored parent. Use the same
file filters and --bail=0 for all five. Compare sorted file, full name
and status rows. The observations below exclude type checks and builds.

* [CompatX](https://github.com/unjs/compatx/commit/807e856981274f4e3efcc4821a19ac17176141e5)
  has one test file, test/date.test.ts. The added latest test compares a
  local calendar date with the UTC ISO date. When Shanghai and UTC were on
  different days, both parent runs passed 14 tests and selection plus both
  head controls failed the same assertion with 14 others passing. With TZ
  set to UTC all 15 head tests passed. This is one environment-dependent
  failure caught by native selection. Replaying when the dates coincide
  need not reproduce the failure.
* [TanStack Query](https://github.com/TanStack/query/commit/ff9d9f96dd6b5ea2605d26b087a55d602823f003)
  used packages/query-core/src/__tests__/{notifyManager,subscribable,timeoutManager}.test.tsx
  from the repository root with @tanstack/query-test-utils linked to the
  unchanged packages/query-test-utils workspace. Both parents passed 20,
  selection passed 8 in notifyManager and both head controls passed 22.
  Both auditors agreed on no-failure. The upstream
  [PR workflow](https://github.com/TanStack/query/actions/runs/47829378953)
  ran for 559 seconds from creation to last update at PR head f8bc6498.
  The local replay used the merge commit. No paired hosted saving follows.

Neither history produced an omitted failing file. Missing files with green
controls supply no failure denominator. Next measure
cases where the cost of rerunning eligible tests dominates startup.
Full names and separate title components still cannot prove identical
test bodies.
