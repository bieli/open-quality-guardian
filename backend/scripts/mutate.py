"""Mutation spot-check: does the test suite notice when the code is subtly wrong?

Each mutant changes one thing in a module (flips a comparison, swaps and/or, negates a condition, drops a `not`,
flips a bool, bumps an int), then the tests run against it. A mutant the tests still pass on "survived": either a
test is missing, or the code can never make a difference there (remove it).

Run from the backend directory (``make mutate-backend`` does this in a container):

    python scripts/mutate.py app/services/quality.py app/services/config.py
    python scripts/mutate.py --tests tests/test_quality.py --workers 8 app/services/quality.py

Exits 1 if any mutant survived.
"""

from __future__ import annotations

import argparse
import ast
import copy
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

FLIP = {
    ast.Eq: ast.NotEq, ast.NotEq: ast.Eq, ast.Lt: ast.GtE, ast.GtE: ast.Lt, ast.Gt: ast.LtE, ast.LtE: ast.Gt,
    ast.In: ast.NotIn, ast.NotIn: ast.In, ast.Is: ast.IsNot, ast.IsNot: ast.Is,
}
IGNORE = shutil.ignore_patterns(".venv", "__pycache__", ".pytest_cache", ".coverage*", "coverage.*", "htmlcov")
Path_ = list[tuple[str, "int | None"]]


def sites(tree: ast.AST):
    """Yield (path to node, mutation, description); a path is a list of (field, index) steps from the root."""

    def walk(node: ast.AST, path: Path_):
        for field, value in ast.iter_fields(node):
            if field in ("annotation", "returns"):  # type hints are not behaviour
                continue
            for i, child in enumerate(value if isinstance(value, list) else [value]):
                if isinstance(child, ast.AST):
                    step = path + [(field, i if isinstance(value, list) else None)]
                    yield from describe(child, step)
                    yield from walk(child, step)

    def describe(n: ast.AST, p: Path_):
        if isinstance(n, ast.Compare):
            for k, op in enumerate(n.ops):
                if type(op) in FLIP:
                    yield p, ("cmp", k), f"{type(op).__name__} -> {FLIP[type(op)].__name__}"
        elif isinstance(n, ast.BoolOp):
            yield p, ("bool", None), "And -> Or" if isinstance(n.op, ast.And) else "Or -> And"
        elif isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.Not):
            yield p, ("unnot", None), "drop `not`"
        elif isinstance(n, (ast.If, ast.While, ast.IfExp)):
            yield p, ("negate", None), "negate condition"
        elif isinstance(n, ast.Constant) and isinstance(n.value, bool):
            yield p, ("const", None), f"{n.value} -> {not n.value}"
        elif isinstance(n, ast.Constant) and type(n.value) is int:
            yield p, ("const", None), f"{n.value} -> {n.value + 1}"

    yield from walk(tree, [])


def resolve(tree: ast.AST, path: Path_) -> ast.AST:
    node = tree
    for field, i in path:
        node = getattr(node, field) if i is None else getattr(node, field)[i]
    return node


def mutate(tree: ast.AST, path: Path_, kind: tuple[str, int | None]) -> str:
    t = copy.deepcopy(tree)
    n = resolve(t, path)
    what, k = kind
    if what == "cmp":
        n.ops[k] = FLIP[type(n.ops[k])]()
    elif what == "bool":
        n.op = ast.Or() if isinstance(n.op, ast.And) else ast.And()
    elif what == "unnot":
        parent, (field, i) = resolve(t, path[:-1]), path[-1]
        if i is None:
            setattr(parent, field, n.operand)
        else:
            getattr(parent, field)[i] = n.operand
    elif what == "negate":
        n.test = ast.UnaryOp(op=ast.Not(), operand=n.test)
    else:
        n.value = (not n.value) if isinstance(n.value, bool) else n.value + 1
    return ast.unparse(ast.fix_missing_locations(t))


def tests_pass(workdir: Path, tests: list[str], timeout: int) -> tuple[bool, str]:
    try:
        r = subprocess.run(
            [sys.executable, "-m", "pytest", "-x", "-q", "-p", "no:cacheprovider", "-o", "addopts=", *tests],
            cwd=workdir, capture_output=True, timeout=timeout, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        )
    except subprocess.TimeoutExpired:
        return False, "timeout"  # a hang is a change the suite noticed
    return r.returncode == 0, r.stdout.decode()[-4000:]


def check_module(module: str, dirs: list[Path], tests: list[str], timeout: int) -> list[str]:
    source = Path(module).read_text()
    tree = ast.parse(source)
    lines = source.splitlines()
    todo = list(sites(tree))

    # The mutants are written with ast.unparse, so the baseline must pass in that form too.
    (dirs[0] / module).write_text(ast.unparse(tree))
    ok, out = tests_pass(dirs[0], tests, timeout)
    if not ok:
        print(out)
        raise SystemExit(f"{module}: the tests fail before any mutation; fix them first")

    jobs: queue.Queue[int] = queue.Queue()
    for i in range(len(todo)):
        jobs.put(i)
    survived: list[int] = []
    lock = threading.Lock()

    def worker(d: Path) -> None:
        while True:
            try:
                i = jobs.get_nowait()
            except queue.Empty:
                break
            path, kind, _ = todo[i]
            (d / module).write_text(mutate(tree, path, kind))
            if tests_pass(d, tests, timeout)[0]:
                with lock:
                    survived.append(i)
        (d / module).write_text(source)

    threads = [threading.Thread(target=worker, args=(d,)) for d in dirs]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    killed = len(todo) - len(survived)
    print(f"{module}: {len(todo)} mutants, {killed} killed, {len(survived)} survived "
          f"({100 * killed / max(1, len(todo)):.0f}%)", flush=True)
    report = []
    for i in sorted(survived, key=lambda i: getattr(resolve(tree, todo[i][0]), "lineno", 0)):
        path, _, desc = todo[i]
        ln = getattr(resolve(tree, path), "lineno", 0)
        report.append(f"  SURVIVED {module}:{ln}  {desc:18} | {lines[ln - 1].strip()[:100] if ln else ''}")
    print("\n".join(report), flush=True)
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("modules", nargs="+", help="module paths relative to the backend directory")
    ap.add_argument("--tests", nargs="+", default=["tests"], help="pytest targets (default: the whole suite)")
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 2)
    ap.add_argument("--timeout", type=int, default=300, help="seconds per test run before a mutant counts as killed")
    args = ap.parse_args()

    with tempfile.TemporaryDirectory(prefix="mutate-") as tmp:
        dirs = []
        for w in range(max(1, args.workers)):
            d = Path(tmp) / f"w{w}"
            shutil.copytree(".", d, ignore=IGNORE)
            dirs.append(d)
        survivors = [line for m in args.modules for line in check_module(m, dirs, args.tests, args.timeout)]
    sys.exit(1 if survivors else 0)


if __name__ == "__main__":
    main()
