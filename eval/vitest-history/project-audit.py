"""Recalculate the Vitest project pilot from the adjacent ledger."""
from datetime import datetime
import json
from pathlib import Path

if not __debug__:
    raise RuntimeError("Enable assertions")
data = json.loads(Path(__file__).with_suffix(".json").read_text())
for name in ("zod", "valibot", "controlled"):
    results = data[name]["trials"]
    for first, second in (("baseline", "restored"), ("full", "repeat")):
        assert results[first]["digest"] == results[second]["digest"]
    assert all(t["passed"] > 0 and t["failed"] == int(
        name == "controlled" and k in ("full", "repeat")
    ) for k, t in results.items())
    if name != "controlled":
        assert results["full"]["files"] == data[name]["scope"]
        assert set(results["selected"]["files"]) <= set(data[name]["scope"])
    print(name, {k: (t["passed"], t["failed"]) for k, t in results.items()})

assert data["audit"]["counts"] == {k: t["passed"] for k, t in data["zod"]["trials"].items()}
assert data["audit"]["scope"] == data["zod"]["scope"]
assert data["audit"]["verdict"] == "no-failure"
case = data["controlled"]
assert case["omitted"] == case["recovered"] and len(case["omitted"]) == 1
assert set(case["omitted"]) == set(case["trials"]["full"]["files"]) - set(case["trials"]["selected"]["files"])
print("Natural scoped repeats 2/2, missed failures undefined (0 denominator). Controlled recovery 1/1.")
for run in data["upstream"]:
    assert run["sha"] in {data[k]["head"] for k in ("zod", "valibot")}
    print(run["url"], datetime.fromisoformat(run["end"]) - datetime.fromisoformat(run["start"]))

for series in ("serial", "concurrent"):
    rows = data[series]
    assert len(rows) == 4 and all(min(r.values()) > 0 for r in rows)
    print(series, "totals in seconds, savings vs reference, wins")
    for label in ("direct", "producer + repeat", "repeat"):
        pairs = []
        for r in rows:
            before = sum(r[k] * 1000 for k in label.split(" + "))
            after = (r["reuse"] + (0 if label == "repeat" else r["producer"])) * 1000 + r["copy_us"]
            pairs.append((before, after))
        a, b = map(sum, zip(*pairs))
        wins = sum(x > y for x, y in pairs)
        print(f"{label}: {a/1e6:.6f} -> {b/1e6:.6f}, {(a-b)/a:.2%}, {wins}/{len(rows)}")
