"""Gate on *branch* coverage only.

`pytest --cov-fail-under` checks coverage.py's combined statement+branch percentage,
which hides weak branch coverage behind well-covered straight-line code. This script
reads `coverage json` output and fails when covered/total branches is below the bar.

Usage: python scripts/branch_coverage.py coverage.json --fail-under 60
"""

from __future__ import annotations

import argparse
import json
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("report", help="path to the JSON written by `coverage json`")
    parser.add_argument("--fail-under", type=float, default=0.0, help="minimum branch coverage, percent")
    args = parser.parse_args(argv)

    with open(args.report, encoding="utf-8") as fh:
        files = json.load(fh)["files"]

    total = covered = 0
    rows = []
    for name, data in sorted(files.items()):
        summary = data["summary"]
        n, c = summary["num_branches"], summary["covered_branches"]
        total += n
        covered += c
        if n:
            rows.append((name, c, n))

    width = max((len(r[0]) for r in rows), default=10)
    for name, c, n in rows:
        print(f"{name:<{width}}  {c:>4}/{n:<4}  {100 * c / n:5.1f}%")
    pct = 100 * covered / total if total else 100.0
    print(f"{'TOTAL (branches)':<{width}}  {covered:>4}/{total:<4}  {pct:5.1f}%")

    if pct + 1e-9 < args.fail_under:
        print(f"FAIL: branch coverage {pct:.1f}% is below {args.fail_under:.1f}%", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
