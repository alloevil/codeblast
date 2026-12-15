"""A controlled missing snapshot reader in a disposable, pinned MDC checkout."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

REV = "a8661fbc378d1b8dc51efe3938d679fef04d802b"
READER = "test/fixtures.test.ts"
PRODUCER = "src/parse/brackets.test.ts"
SNAPSHOT = "test/output/1.basic.html"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def measure_checkout(source, strategy):
    tool = Path(__file__).resolve().parents[2] / "dist/bin.js"
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "project"
        env = dict(PATH=os.environ["PATH"], HOME=tmp, CI="true", LANG="C.UTF-8", NO_COLOR="1",
                   GIT_CONFIG_NOSYSTEM="1", GIT_AUTHOR_DATE="2026-12-01T00:00:00Z",
                   GIT_COMMITTER_DATE="2026-12-01T00:00:00Z")

        def call(*args, code=0, cwd=repo):
            r = subprocess.run(args, env=env, cwd=cwd, capture_output=True, text=True, timeout=180)
            require(r.returncode == code, f"unexpected {args[0]} exit {r.returncode}, expected {code}")
            return r.stdout.strip()

        def git(*args):
            return call("git", "-c", "core.hooksPath=/dev/null", *args)

        call("git", "clone", "--quiet", "--no-local", "--depth=1", "--", source, repo, cwd=tmp)
        require(git("rev-parse", "HEAD") == REV, "unexpected MDC revision")
        (repo / "node_modules").symlink_to((source / "node_modules").resolve(strict=True))

        def vitest(label, *args, code=0):
            output = Path(tmp) / (label + ".json")
            call("node", "node_modules/vitest/vitest.mjs", "run", "--bail=0", *args,
                 "--reporter=json", "--outputFile=" + str(output), code=code)
            data = json.loads(output.read_bytes())
            files = sorted(str(Path(r["name"]).relative_to(repo)) for r in data["testResults"])
            failures = [[str(Path(r["name"]).relative_to(repo)), a["fullName"]]
                        for r in data["testResults"] for a in r["assertionResults"] if a["status"] == "failed"]
            require(data["success"] == (code == 0) and data["numFailedTests"] == len(failures) == code
                    and data["numTotalTests"] == data["numPassedTests"] + code, "incomplete control")
            return files, data["numPassedTests"], failures

        inventory, passed, failures = vitest("baseline")
        require(len(inventory) == 4 and passed == 28 and not failures, "invalid baseline")
        # Preserve a nonempty native selection while breaking a separate file snapshot.
        with (repo / PRODUCER).open("a") as f:
            f.write("\n// Controlled selection marker\n")
        (repo / SNAPSHOT).write_text("<p>controlled mismatch</p>\n")
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
            "commit", "--quiet", "-m", "controlled snapshot mismatch", "--", PRODUCER, SNAPSHOT)
        head = git("rev-parse", "HEAD")
        control = vitest("control", code=1)
        require(control == vitest("repeat", code=1) and control[:2] == (inventory, passed - 1)
                and control[2][0][0] == READER and "1.basic.md" in control[2][0][1], "unstable omission")
        failure_id = json.dumps(control[2][0], separators=(",", ":"))
        digest = hashlib.sha256(json.dumps([failure_id]).encode()).hexdigest()
        start = time.monotonic_ns()
        files, chosen, _ = vitest("producer", "--changed", REV, "--passWithNoTests")
        middle = time.monotonic_ns()
        require(files == [PRODUCER] and chosen > 0, "expected only the marker file")
        report = Path(tmp) / "producer.json"
        how = ["--with-changed"] if strategy == "repeat" else [
            "--compare-report", str(report), "--report-head", head]
        if strategy == "current":
            how.append("--reuse-checkout")
        result = json.loads(call("node", tool, "supplement", "--base", REV, "--auto-dirs",
                                 "--run", "--json", *how, code=1))
        end = time.monotonic_ns()
        run = result["run"]
        require(result["head"] == head and result["status"] == "failed" and result["exit"] == 1
                and result["remaining"] == run["files"] == run["failed"] == [READER]
                and run["failures"] == digest and not run["missing_or_inactive"] and not run["skipped"]
                and result.get("checkout") == ("current" if strategy == "current" else None),
                "supplement did not reproduce the independent failure")
        if strategy == "repeat":
            require(result["selected"]["files"] == files and result["selected"]["passed"] == chosen,
                    "repeated selection changed")
        else:
            require(result["report"]["sha256"] == hashlib.sha256(report.read_bytes()).hexdigest()
                    and "selected" not in result, "producer report not reused")
        require(not git("status", "--porcelain"), "test modified checkout")
        git("checkout", "--quiet", "--detach", REV)
        require(vitest("restored") == (inventory, passed, []), "baseline did not restore")
        return dict(strategy=strategy, head=head, digest=digest, selected=files, extra=run["files"],
                    passed=chosen, supplemental_passed=run["passed"], timing_ms=result["timing_ms"],
                    producer_ms=round((middle-start)/1e6), tool_ms=round((end-middle)/1e6),
                    total_ms=round((end-start)/1e6))
