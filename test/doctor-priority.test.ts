import { test, expect } from "bun:test";
import { priority, byPriority, replayBudget } from "../src/doctor-priority";

function direct(files: string[], refs = files, age = 0) {
  const entries = (names: string[]) => names.map(file => ({ file }));
  return { age, priority: priority({ reads: [], direct: entries(files), directories: [] }, entries(refs)) };
}

test("rank by evidence and age before using distinct reader coverage", () => {
  const specific = direct(["a.py"]);
  const broad = direct(["a.py", "a.py"], ["a.py", "b.py"]);
  const source = direct(["a.ts"]);
  const old = direct(["a.py", "c.py"], undefined, 1);
  const observed = { age: 0, priority: priority({ reads: [{ file: "a.ts" }], direct: [], directories: [] }, []) };
  expect([old, source, broad, specific, observed].sort(byPriority)).toEqual([observed, specific, broad, source, old]);
  expect(broad.priority.hits).toBe(1);
  expect(byPriority(specific, direct(["b.py"]))).toBe(0);
});

test("a directory filter affects ranking without dropping evidence", () => {
  const files = ["a.ts", "b.ts"];
  const scan = (filter_candidates: string[]) => ({ age: 0, priority: priority({
    reads: [], direct: [], directories: [{ files, filter_candidates }],
  }, []) });
  const zero = scan(files), one = scan(["a.ts"]), two = scan([]);
  expect([zero, one, two].sort(byPriority)).toEqual([two, one, zero]);
  expect(files.length).toBe(2);
});

test("replay time is shared across stages and still capped per process", () => {
  let clock = 100;
  const budget = replayBudget(5, () => clock);
  expect(budget.remainingMs(2)).toBe(2000);
  clock += 3600;
  expect(budget.remainingMs(2)).toBe(1400);
  clock += 1400;
  expect(budget.exhausted()).toBe(true);
  clock += 100;
  expect(budget.remainingMs(2)).toBe(0);
});
