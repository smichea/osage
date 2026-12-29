#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
"""Check all Cargo members and optionally exercise a fresh CI checkout."""

import argparse
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = {"osage-geometry": "view.trame", "osage-sound-analysis": "duration.trame"}
SAMPLE = [*CONTRACTS, "osage-run", "osage-kart-cup"]


def run(*args):
    return json.loads(subprocess.check_output(args, cwd=ROOT))


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def daily(mode, packages=()):
    result = run("tools/trame", mode, *packages)
    rows = result["packages"]
    require(result["ok"] and result["count"] == len(rows), f"Invalid {mode} report")
    if packages:
        require(set(rows) == set(packages), f"Unexpected {mode} packages")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--exercise", action="store_true",
                        help="replace the sample references on a clean CI checkout")
    args = parser.parse_args()
    cargo = run("cargo", "metadata", "--locked", "--no-deps", "--format-version", "1")
    expected = {p["name"]: Path(p["manifest_path"]).parent.relative_to(ROOT)
                for p in cargo["packages"] if p["id"] in cargo["workspace_members"]}
    report = daily("check")
    rows = report["packages"]
    found = {name: Path(row["directory"]) for name, row in rows.items()}
    require(found == expected and report["workspace"] == len(cargo["workspace_members"]),
            f"Cargo and Trame differ by {expected.items() ^ found.items()}")
    for pkg, source in CONTRACTS.items():
        row = rows[pkg]
        require(row.get("source") == source and row["assertions"] and row["observations"],
                f"Missing contract or checks for {pkg}")
    print(f"Matched {len(rows)} Cargo packages and {len(CONTRACTS)} required contracts.")
    if not args.exercise:
        return
    recorded = daily("record", SAMPLE)["packages"]
    local = daily("local", SAMPLE)["packages"]
    compared = daily("certify", SAMPLE)["packages"]
    for pkg in SAMPLE:
        coverage = recorded[pkg]["coverage"]
        total = coverage["active"]
        require(total > 0 and coverage["covered_lines"] > 0, f"No coverage for {pkg}")
        cached = local[pkg]["tests"]
        require(cached.get("unchanged") and cached["selected_run"] == 0,
                f"Did not reuse unchanged {pkg}")
        result = compared[pkg]["tests"]
        require(result["ok"] and result["selected_run"] == result["reference_run"]
                == result["total"] == total + result["integration_run"]
                and not (result["failures"] or result["missed"] or result["unstable"]),
                f"Failed comparison for {pkg}")
        print(f"{pkg} passed {total} unit tests and {result['integration_run']} integration tests.")


if __name__ == "__main__":
    main()
