"""Recompute scoped omissions and cost from normalized Vitest observations."""
import hashlib
import json
from pathlib import Path

data = json.loads(Path(__file__).with_suffix(".json").read_text())
if not __debug__:
    raise RuntimeError("Run the verifier with assertions enabled")
assert len({r["repository"] for r in data["repairs"]}) == len(data["repairs"]) == 2


def outcome(run):
    assert run["ms"] > 0
    assert len(set(run["files"])) == len(run["files"])
    assert set(run["failed"]) <= set(run["files"])
    assert run["exit"] == int(bool(run["failed"]))
    return {k: v for k, v in run.items() if k != "ms"}


def controls(row):
    assert row["head"] != row["base"]
    assert outcome(row["baseline"]) == outcome(row["restored"])
    assert outcome(row["full"]) == outcome(row["repeat"])
    assert row["baseline"]["files"] == row["full"]["files"]
    for phase in ("baseline", "selected"):
        run = outcome(row[phase])
        assert run["passed"] and not run["exit"] and not run["skipped"]


assert len({r["head"] for r in data["knitwork"]}) == len(data["knitwork"]) == 2
for row in data["knitwork"]:
    controls(row)
    assert outcome(row["selected"]) == outcome(row["full"])

missed = recovered = files = repeat = reuse = current = 0
for row in data["repairs"]:
    controls(row)
    full, selected = row["full"], row["selected"]
    assert outcome(row["fixed"]) == outcome(row["baseline"])
    assert row["fix"] not in (row["base"], row["head"])
    if "excluded" in row:
        assert outcome(row["excluded"])["exit"] == 1
    files += len(full["files"])
    omitted = set(full["failed"]) - set(selected["files"])
    assert len(omitted) == 1 and omitted == set(full["failed"]) and not full["skipped"]
    failure = json.dumps([full["failed"][0], row["failure_name"]], ensure_ascii=False, separators=(",", ":"))
    assert hashlib.sha256(json.dumps([failure], ensure_ascii=False).encode()).hexdigest() == full["failures"]
    missed += len(omitted)
    for kind in ("repeatConsumer", "reuseConsumer", "localConsumer"):
        c = row[kind]
        assert c["ms"] > 0 and c["exit"] == 1
        assert c["remaining"] == [row["project"] + "/" + path for path in c["files"]]
        assert not (c["additional"] or c["missing_or_inactive"] or c["skipped"])
        assert c["failures"] == full["failures"] and c["failed"] == full["failed"]
        assert c["files"] == row["repeatConsumer"]["files"]
        if kind == "repeatConsumer":
            assert c["selected"] == selected["passed"]
        else:
            assert c["report_sha256"] == row["producer_sha256"]
    assert row["localConsumer"]["checkout"] == "current"
    recovered += len(omitted.intersection(row["localConsumer"]["failed"]))
    repeat += selected["ms"] + row["repeatConsumer"]["ms"]
    reuse += selected["ms"] + row["reuseConsumer"]["ms"]
    current += selected["ms"] + row["localConsumer"]["ms"]

print(f"Scoped files {files} recovered {recovered}/{missed} knitwork omissions 0")
print(f"Local ms repeat {repeat} reuse {reuse} current {current} saved {1 - current/repeat:.2%}")

pairs = [(r["selected"]["ms"], *p) for r in data["repairs"] for p in r["checkout_pairs_ms"]]
assert len(pairs) == 8 and all(min(p) > 0 for p in pairs)
producer, fresh, local = map(sum, zip(*pairs))
wins = sum(b < a for _, a, b in pairs)
print(f"Checkout {wins}/{len(pairs)} consumer {fresh} -> {local} saved {1-local/fresh:.2%} "
      f"with producer {producer+fresh} -> {producer+local} saved {1-(producer+local)/(producer+fresh):.2%}")
