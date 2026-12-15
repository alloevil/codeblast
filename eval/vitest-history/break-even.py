"""Recalculate the scoped cost comparisons. Python 3.11 or later."""
from datetime import datetime
import json
from pathlib import Path

if not __debug__:
    raise RuntimeError("Enable assertions")
data = json.loads(Path(__file__).with_suffix(".json").read_text())
assert set(data["trials"]) == {"unstorage", "overlap"}
for name, trial in data["trials"].items():
    runs = trial["runs"]
    assert runs["full"]["digest"] == runs["repeat"]["digest"]
    assert runs["baseline"]["digest"] == runs["restored"]["digest"]
    assert all(r["success"] and r["passed"] > 0 for r in runs.values())
    assert trial["evidence"]["test"] == "test/driver-dependencies.test.ts"
    assert trial["evidence"]["roots"] == ["src/drivers"]
    assert (trial["evidence"]["test"] in runs["selected"]["files"]) == (name == "overlap")
    rows = trial["costs"]
    assert len(rows) == 6 and all(min(row.values()) > 0 for row in rows)
    direct = sum(r["direct"] for r in rows)
    repeat, reuse = [sum(r["producer"] + r[arm] for r in rows) for arm in ["repeat", "reuse"]]
    print(name, "direct, repeat, reuse (ms)", direct, repeat, reuse,
          f"saved vs repeat {1-reuse/repeat:.2%}, vs direct {1-reuse/direct:.2%}")
    print("reuse wins vs repeat", sum(r["reuse"] < r["repeat"] for r in rows),
          "vs direct", sum(r["reuse"] + r["producer"] < r["direct"] for r in rows))
t = data["timing"]
r = t["runner"]
limit = min(r["full"], r["repeat"]) - r["selected"]
cost = t["overhead"]
rows = data["trials"]["unstorage"]["costs"]
assert cost == rows[0]["reuse"]
assert t["headroom"] == {"min": limit-cost, "max": max(r["full"], r["repeat"])-r["selected"]-cost}
assert t["headroom"]["max"] < 0
assert t["comparison"] == {"overhead_limit_exclusive": limit, "outcome": "direct-faster"}
print("direct faster in held-out rounds", sum(r["direct"] < r["producer"] + r["reuse"] for r in rows[1:]), "of", len(rows)-1)
for name, stages in data["builds"].items():
    if name == "tinyrainbow":
        assert stages["parent"]["exit"] and stages["parent"]["failed"] == 1
        print(name, "browser baseline inconclusive")
        continue
    assert stages["parent"]["digest"] == stages["restored"]["digest"]
    assert stages["selected"]["digest"] == stages["full"]["digest"] == stages["repeat"]["digest"]
    assert all(not r["exit"] and r["passed"] for r in stages.values())
    print(name, "passed at head", stages["full"]["passed"])
c = data["controlled"]
assert c["runs"]["selected"]["success"] and c["runs"]["full"]["failed"] == 1
assert c["runs"]["full"]["digest"] == c["runs"]["repeat"]["digest"]
assert c["omitted"] == c["caught"] == ["test/driver-dependencies.test.ts"]
print("One controlled omission recovered. Natural recall undefined.")
ci = data["upstream"]
seconds = lambda a, b: (datetime.fromisoformat(b)-datetime.fromisoformat(a)).total_seconds()
print("Upstream workflow seconds", seconds(ci["start"], ci["end"]))
for name, _, start, end, _ in ci["jobs"]:
    print(name, seconds(start, end))
