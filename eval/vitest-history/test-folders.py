"""Recompute scoped comparisons with the adjacent ledger (Python 3.11+)."""
import json
from datetime import datetime
from pathlib import Path

if not __debug__:
    raise RuntimeError("Enable assertions")
data = json.loads(Path(__file__).with_suffix(".json").read_text())
for name in ("immer", "proxy", "rhf", "mut"):
    sample = data[name]
    trials = sample["trials"]
    for a, b in (("baseline", "restored"), ("full", "repeat")):
        assert trials[a]["digest"] == trials[b]["digest"]
        assert trials[a]["files"] == trials[b]["files"] == sample["scope"]
    for phase, row in trials.items():
        assert row["passed"] > 0 and row["failed"] == row["exit"] == int(
            name == "mut" and phase in ("full", "repeat")
        )
    omitted = set(sample["scope"]) - set(trials["selected"]["files"])
    print(name, "selected", trials["selected"]["passed"], "full", trials["full"]["passed"], "unselected files", len(omitted))
    if name == "mut":
        assert sample["verdict"] == "missed" and len(omitted) == 1
        assert omitted == set(sample["recovered"])
    else:
        run = sample["workflow"]
        assert run[-1] == sample["head"] and run[3] == "success"
        print(run[6], datetime.fromisoformat(run[5]) - datetime.fromisoformat(run[4]))
print("Natural pairs reproduced 3/3 (one prior pair), no failing omission denominator. Controlled recovery 1/1.")

for mode in ("partial", "complete"):
    rows = data[mode]
    assert len(rows) == 4
    for r in rows:
        assert r["exit"] == 0 and r["repeat_passed"] == data["immer"]["trials"]["full"]["passed"]
        assert r["repeat_passed"] == r["producer_passed"] + r["reuse_passed"]
        assert (r["reuse_passed"] == 0) == (mode == "complete")
        assert min(r[k] for k in ("producer", "direct", "reuse", "repeat", "copy_us")) > 0
    extra = sum(r["reuse"] * 1000 + r["copy_us"] for r in rows)
    print(mode, "seconds added to producer alone", extra / 1e6)
    after = [(r["producer"] + r["reuse"]) * 1000 + r["copy_us"] for r in rows]
    for case in ("producer + repeat", "direct"):
        before = [sum(r[k] for k in case.split(" + ")) * 1000 for r in rows]
        wins = sum(b > a for b, a in zip(before, after))
        a, b = sum(before), sum(after)
        print(f"{case} {a/1e6:.6f}s -> {b/1e6:.6f}s, saved {(a-b)/a:.2%}, wins {wins}/{len(rows)}")
