"""One fresh execution of a pinned project's test strategy, excluding setup."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time


def measure(repo, strategy):
    tool = Path(__file__).resolve().parents[2] / "dist/bin.js"
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(PATH=os.environ["PATH"], HOME=tmp, CI="true", LANG="C.UTF-8", NO_COLOR="1")
        report = Path(tmp) / "vitest.json"

        def call(*args):
            return subprocess.run(args, env=env, cwd=repo, capture_output=True, text=True,
                                  check=True, timeout=180).stdout.strip()

        start = time.monotonic_ns()
        head = call("git", "rev-parse", "HEAD")
        base = call("git", "rev-parse", "HEAD^")
        options = [] if strategy == "full" else ["--changed", base, "--passWithNoTests"]
        call("node", "node_modules/vitest/vitest.mjs", "run", *options,
             "--reporter=json", "--outputFile=" + str(report))
        selected = time.monotonic_ns()
        result = {}
        if strategy != "full":
            how = ["--with-changed"] if strategy == "repeat" else [
                "--compare-report", str(report), "--report-head", head]
            result = json.loads(call("node", tool, "supplement", "--base", base,
                                     "--auto-dirs", "--json", "--run", *how))
        end = time.monotonic_ns()
        native = json.loads(report.read_text())
        if not native["success"] or not native["numPassedTests"] or native["numFailedTests"]:
            raise ValueError("expected a nonempty green control")
        if strategy == "repeat" and result["selected"]["passed"] != native["numPassedTests"]:
            raise ValueError("inconsistent repeated selection")
        if strategy == "reuse" and result["report"]["passed"] != native["numPassedTests"]:
            raise ValueError("report counts disagree")
        if strategy == "reuse" and (result["report"]["head"] != head or
                                    result["report"]["sha256"] != hashlib.sha256(report.read_bytes()).hexdigest() or
                                    result.get("selected") is not None):
            raise ValueError("expected reuse of the exact producer bytes without repeating selection")
        if result and (bool(result.get("run")) != bool(result["remaining"]) or
                       result.get("run", {}).get("missing_or_inactive")):
            raise ValueError("incomplete supplemental execution")
        paths = sorted(str(Path(r["name"]).relative_to(repo)) for r in native["testResults"])
        if strategy == "repeat" and result["selected"]["files"] != paths:
            raise ValueError("repeated selection changed the test file set")
        return dict(head=head, base=base, strategy=strategy, passed=native["numPassedTests"],
                    selected_files=paths, extra_files=result.get("run", {}).get("files", []),
                    tool_ms=round((end-selected)/1e6), timing_ms=result.get("timing_ms"),
                    eligible=len(result.get("eligible", [])), additional=len(result.get("remaining", [])),
                    directory_only=len(result["inferred"]["only_remaining"]) if result else None,
                    first_ms=round((selected-start)/1e6), total_ms=round((end-start)/1e6))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path)
    parser.add_argument("strategy", choices=["full", "repeat", "reuse",
                                                "checkout-repeat", "checkout-reuse", "checkout-current"])
    args = parser.parse_args()
    if args.strategy.startswith("checkout-"):
        from checkout import measure_checkout
        print("CHECKOUT " + json.dumps(measure_checkout(args.repo.resolve(), args.strategy.removeprefix("checkout-"))))
    else:
        print("PANEL " + json.dumps(measure(args.repo.resolve(), args.strategy)))
