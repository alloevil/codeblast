"""Recompute scoped observations and hosted workflow timing separately."""
import json
from pathlib import Path
from statistics import median

if not __debug__:
    raise RuntimeError("Enable assertions")
data = json.loads(Path(__file__).with_suffix(".json").read_text())
assert len(data["blocked"]) == 2
for row in data["blocked"]:
    assert "no active tests" in row["before"] and "module resolution failed" in row["after"]
runs = data["natural"]["runs"]
assert runs["baseline"]["digest"] == runs["restored"]["digest"]
assert runs["full"]["digest"] == runs["repeat"]["digest"]
assert runs["selected"]["files"] == ["src/test/stream_test.ts"]
assert runs["selected"]["passed"] == 7 and runs["full"]["passed"] == 17
assert data["mutation"]["omitted"] == data["mutation"]["caught"] == ["src/test/env_test.ts"]
print("No natural omission denominator. One controlled omission recovered.")
cost = data["natural"]["cost_ms"]
assert len(cost) == 4 and all(min(row.values()) > 0 for row in cost)
direct = sum(r["direct"] for r in cost)
repeat = sum(r["producer"] + r["repeat"] for r in cost)
reuse = sum(r["producer"] + r["reuse"] for r in cost)
print("Local ms (direct, repeat, reuse)", direct, repeat, reuse)
print(f"Reuse savings vs repeat {1-reuse/repeat:.2%}, vs direct {1-reuse/direct:.2%}")

loaded = data["natural"]["concurrent_cost_ms"]
assert len(loaded) == 4
print("Concurrent run vs repeat", 1 - sum(r["producer"] + r["reuse"] for r in loaded) /
      sum(r["producer"] + r["repeat"] for r in loaded))

samples = [s for panel in data["panels"] for s in panel["samples"].values()]
assert len(samples) == 5 and all(set(s) == {"full", "repeat", "reuse"} for s in samples)
for i, metric in enumerate(["job", "workflow creation to job finish", "test step"]):
    full, repeat, reuse = (sum(s[k][i] for s in samples) for k in ["full", "repeat", "reuse"])
    print(metric, "seconds (full, repeat, reuse)", full, repeat, reuse)
    if i != 2:
        print(f"Reuse savings vs repeat {1-reuse/repeat:.2%}, vs full {1-reuse/full:.2%}")
    print("Reuse wins, ties, losses vs repeat", [sum((s["reuse"][i] > s["repeat"][i]) -
          (s["reuse"][i] < s["repeat"][i]) == sign for s in samples) for sign in (-1, 0, 1)])
rows = data["artifacts"]
assert len(rows) == 5
for row in rows:
    assert row["wall"] == sum(row[k] for k in ["producer_end", "gap", "setup", "consume", "tail"])
for k in ["wall", "gap", "setup", "consume"]:
    values = [r[k] for r in rows]
    print(k, "seconds (min, median, max)", min(values), median(values), max(values))
