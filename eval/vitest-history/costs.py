"""Recompute local and hosted totals separately from recorded millisecond samples."""
import json
from pathlib import Path

data = json.loads(Path(__file__).with_name("reuse-costs.json").read_text())


def totals(rows, width):
    assert rows and all(len(row) == width and all(type(x) is int and x > 0 for x in row) for row in rows)
    return [sum(column) for column in zip(*rows)]


def saving(before, after):
    return f"{(1 - after / before):.2%}"


past = data["pr94_local_ms"]
assert sorted((r[0], r[1]) for r in past) == [(k, i) for k in ("corepair", "wind") for i in range(10)]
direct, producer, repeat, reuse = totals([r[2:] for r in past], 4)
wins = sum(r[-1] < r[-2] for r in past)
print(f"PR94 local {wins}/{len(past)} saved {saving(producer + repeat, producer + reuse)} "
      f"direct {direct} reuse {producer + reuse} overhead {(producer + reuse) / direct - 1:.2%}")

hosted = data["pr94_hosted_ms"]
assert len(hosted) == len({row[0] for row in hosted}) == 3
phase, new_phase, jobs, new_jobs, span, new_span = totals([r[1:] for r in hosted], 6)
print("PR94 hosted savings", saving(phase, new_phase), saving(jobs, new_jobs), saving(span, new_span))

cases = data["comparisons"]
assert len(cases) == len({c["head"] for c in cases}) == 6
assert all(len(c["plan_ms"]) == 6 for c in cases)
plans = [row for c in cases for row in c["plan_ms"]]
old, new = totals(plans, 2)
print(f"planning {sum(b < a for a, b in plans)}/{len(plans)} {old} -> {new} saved {saving(old, new)}")

executions = [row for c in cases for row in c.get("execution_ms", [])]
assert len(executions) == 8
direct, producer, repeat, reuse, prior = totals(executions, 5)
print(f"paired {sum(row[3] < row[2] for row in executions)}/{len(executions)} "
      f"direct {direct} repeat {producer + repeat} reuse {producer + reuse} "
      f"saved {saving(producer + repeat, producer + reuse)} vs prior reuse {saving(producer + prior, producer + reuse)}")
