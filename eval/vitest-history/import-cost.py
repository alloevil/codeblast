"""Recompute process wall comparisons and keep omission counts separate."""
from datetime import datetime
import json
from pathlib import Path
from statistics import median

if not __debug__:
    raise RuntimeError("Enable assertions")
data = json.loads(Path(__file__).with_suffix(".json").read_text())
assert len(data["cases"]) == 3
parity = data["parity"]
total = sum(sum(counts.values()) for counts in parity.values())
assert total == 10003 and sum(parity["generated"].values()) == 9360
print("Rule comparisons", total)
costs = []
for name, pair in data["cases"].items():
    runs = pair["runs"]
    assert all(x["success"] and x["passed"] and not x["failed"] for x in runs.values())
    assert runs["baseline"]["digest"] == runs["restored"]["digest"]
    assert runs["full"]["digest"] == runs["repeat"]["digest"]
    assert len(pair["plans"]) == 8 and len(pair["costs"]) == 4
    assert pair["verdict"] == ("inconclusive" if name == "internal" else "no-failure")
    costs.extend(pair["costs"])
    print(name, pair["verdict"], "selected", runs["selected"]["passed"], "head", runs["full"]["passed"])
    old, new = [median(row[k][0] for row in pair["plans"]) for k in ["old", "bin"]]
    print("plan medians", old, new, f"{1-new/old:.2%}")
    rows = pair["costs"]
    producer = sum(r["producer"] for r in rows)
    direct = sum(r["direct"] for r in rows)
    old, new, repeat = [producer + sum(r[k] for r in rows) for k in ["old", "bin", "repeat"]]
    print(name, "direct repeat old new", direct, repeat, old, new,
          f"saved vs old {1-new/old:.2%}, repeated {1-new/repeat:.2%}, direct {1-new/direct:.2%}")
p = sum(r["producer"] for r in costs)
d = sum(r["direct"] for r in costs)
a, b, c = [p + sum(r[k] for r in costs) for k in ["old", "bin", "repeat"]]
print("aggregate direct repeat old new", d, c, a, b,
      f"saved vs old {1-b/a:.2%}, repeated {1-b/c:.2%}, direct {1-b/d:.2%}")
for name, group in data["scale"].items():
    if "samples" in group:
        old, new = [median(row[k] for row in group["samples"]) for k in ["old", "bin"]]
        print(name, group["targets"], "plan medians", old, new, f"{1-new/old:.2%}")
    else:
        print(name, "excluded", group["error"])
assert data["controlled"]["caught"] == data["controlled"]["omitted"] == ["core/test/utils/branch_trie_test.ts"]
print("Natural omission recall undefined. One controlled omission recovered.")
ci = data["upstream"]
print("Upstream validation seconds", (datetime.fromisoformat(ci["end"]) - datetime.fromisoformat(ci["start"])).total_seconds())
