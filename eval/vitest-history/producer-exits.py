"""Recalculate local wall times and scoped outcomes from producer-exits.json."""
from datetime import datetime
import json
from pathlib import Path

if not __debug__:
    raise RuntimeError("Enable assertions")
records = json.loads(Path(__file__).with_suffix(".json").read_text())
for name, sample in records.items():
    trials = sample["trials"]
    for a, b in [("baseline", "restored"), ("full", "repeat")]:
        assert trials[a]["digest"] == trials[b]["digest"]
    for row in trials.values():
        assert row["files"] == sample["scope"] and row["passed"] > 0 and row["failed"] == 0
    count = trials["full"]["passed"]
    print(name, count, "passing assertions, audit ms", sample["audit_ms"])
    run = sample["workflow"]
    if run:
        assert run[-1] == sample["head"] and run[3] == "success"
        print(run[6], datetime.fromisoformat(run[5]) - datetime.fromisoformat(run[4]))
    if "excluded" in sample:
        print("No cost pair", sample["excluded"])
        continue
    costs = sample["costs"]
    assert len(costs) == 4
    for row in costs:
        assert row["exit"] == 0
        assert row["repeat_passed"] == count == row["producer_passed"] + row["reuse_passed"]
        assert min(row[k] for k in ("producer", "repeat", "reuse", "copy_us", "direct")) > 0
    for label, keys in [("producer + repeat", ["producer", "repeat"]), ("direct", ["direct"])]:
        before = [sum(r[k] for k in keys) * 1000 for r in costs]
        after = [(r["producer"] + r["reuse"]) * 1000 + r["copy_us"] for r in costs]
        wins = sum(y < x for x, y in zip(before, after))
        a, b = sum(before), sum(after)
        print(f"{label} {a/1e6:.6f}s -> {b/1e6:.6f}s, savings {(a-b)/a:.2%}, wins {wins}/{len(costs)}")
    print("Increment above producer alone (s)", sum(r["reuse"]*1000+r["copy_us"] for r in costs)/1e6)
print(len(records), "reproduced scoped pairs. Natural omission rate undefined (no failing files).")
