"""Check the recorded independent controls and recompute file-level counts."""
import hashlib
import json
from pathlib import Path


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def check(rows):
    if not rows:
        raise ValueError("empty panel")
    totals = dict(natural_cases=0, natural_failures=0, reproduced=0,
                  missed_files=0, previous_plan_hits=0, reproduced_files=0, failed_assertions=0)
    for row in rows:
        natural = row["natural"]
        totals["natural_cases"] += 1
        totals["natural_failures"] += natural["control"]["failed"]
        case = row["rollback"]
        base, full = case["baseline"], case["control"]
        if (base != case["restored"] or full != case["repeat"] or not base["passed"]
                or base["failures"] or base["inventory"] != full["inventory"]):
            raise ValueError("unstable control")
        changed = case["changed"]
        failures = full["failures"]
        failed_files = {f for f, _ in failures}
        if not failures or changed["failed"] or failed_files.intersection(changed["files"]):
            raise ValueError("expected a successful changed run missing every control failure")
        digest = hashlib.sha256(compact(sorted(map(compact, failures))).encode()).hexdigest()
        if digest != case["failure_digest"] or failed_files != set(case["failed"]):
            raise ValueError("supplemental failures disagree with independent control")
        totals["reproduced"] += 1
        totals["missed_files"] += len(failed_files)
        totals["previous_plan_hits"] += len(failed_files.intersection(case["prior_plan"]))
        totals["reproduced_files"] += len(failed_files.intersection(case["remaining"]))
        totals["failed_assertions"] += len(failures)
    return totals


if __name__ == "__main__":
    print(json.dumps(check(json.loads(Path(__file__).with_name("samples.json").read_text()))))
