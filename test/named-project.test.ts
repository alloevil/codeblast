import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import panel from "../eval/vitest-history/named-project.json";

const inventory = (files: string[]) => createHash("sha256").update(JSON.stringify(files)).digest("hex");

test("Remeda named-project controls and partial-reuse costs reconcile offline", () => {
  expect(panel.vitest_project).toBe("runtime");
  expect(panel.cases[0].lists).toEqual({
    all: { runtime: 18, types: 12, prop: 1 }, filtered: { runtime: 18 },
  });
  const candidates = panel.rules.map(r => r.test).sort();
  const totals = { direct: 0, repeat: 0, reuse: 0, copy_us: 0, passed: 0 };
  for (const c of panel.cases) {
    const { baseline, selected, full, repeat, restored } = c.controls;
    expect(baseline).toEqual(restored);
    expect(full).toEqual(repeat);
    expect(baseline.inventory).toBe(full.inventory);
    expect(full.file_count).toBe(179);
    expect(selected.inventory).toBe(inventory(c.selected_files));
    expect(selected.file_count).toBe(c.selected_files.length);
    for (const run of Object.values(c.controls)) {
      expect(run.exit).toBe(0);
      expect(run.failed).toEqual([]);
      expect(run.passed).toBeGreaterThan(0);
    }
    totals.passed += full.passed;
    expect(c.pairs).toHaveLength(2);
    for (const pair of c.pairs) {
      const { wall, overlap, remaining, supplement } = pair;
      expect(pair.producer_sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(pair.selected).toEqual(selected);
      expect(overlap).toEqual(candidates.filter(f => c.selected_files.includes(f)));
      expect(remaining).toEqual(candidates.filter(f => !c.selected_files.includes(f)));
      expect(overlap.length).toBeGreaterThan(0);
      expect(remaining.length).toBeGreaterThan(0);
      expect(supplement.inventory).toBe(inventory(remaining));
      expect(supplement.file_count).toBe(remaining.length);
      expect(supplement.exit).toBe(0);
      expect(supplement.skipped).toBe(0);
      expect(supplement.passed).toBeGreaterThan(0);
      expect(pair.reuse_ms.selected).toBe(0);
      expect(pair.repeat_ms.selected).toBeGreaterThan(0);
      for (const phase of ["repeat", "reuse"] as const) {
        const timing = pair[phase === "repeat" ? "repeat_ms" : "reuse_ms"];
        expect(timing.supplement).toBeGreaterThan(0);
        expect(wall[phase]).toBeGreaterThanOrEqual(timing.total);
        totals[phase] += wall.producer + wall[phase];
      }
      totals.copy_us += wall.copy_us;
      totals.direct += wall.direct;
    }
  }
  expect(totals).toEqual({ direct: 19015, repeat: 51517, reuse: 25008, copy_us: 2033, passed: 5962 });
  const withCopy = totals.reuse + totals.copy_us / 1000;
  expect((100 * (1 - withCopy / totals.repeat)).toFixed(1)).toBe("51.5");
  expect((100 * (withCopy / totals.direct - 1)).toFixed(1)).toBe("31.5");
});
