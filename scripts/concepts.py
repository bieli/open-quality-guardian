"""Keep the concept registry (frontend/src/concepts/concepts.json) true to the code, and render it as docs.

    python3 scripts/concepts.py check   # fail if the registry or docs/concepts.md disagree with the code
    python3 scripts/concepts.py write   # regenerate docs/concepts.md from the registry

The check reads the backend source with `ast`, without importing it (stdlib only). It verifies that:
- every enum value, finding rule, generation mode, score component and V-model station status in the code has an
  entry in the registry, and that no entry describes something that no longer exists;
- every number in the registry's "facts" equals the constant in the code;
- every {{placeholder}} in the prose names a fact, and every entry has a label and a summary;
- docs/concepts.md is what `write` would produce.
"""

from __future__ import annotations

import ast
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = ROOT / "frontend/src/concepts/concepts.json"
DOCS = ROOT / "docs/concepts.md"
MODELS = ROOT / "backend/app/models.py"
QUALITY = ROOT / "backend/app/services/quality.py"
DIAGRAM = ROOT / "backend/app/services/diagram_verify.py"

ENTRY_FIELDS = {"label", "summary", "affects", "pitfall", "like", "fix"}
PLACEHOLDER = re.compile(r"\{\{\s*([\w.]+)\s*\}\}")


# --- what the code says ---------------------------------------------------------------------------------------


def _tree(path: Path) -> ast.Module:
    return ast.parse(path.read_text(encoding="utf-8"), filename=str(path))


def enums() -> dict[str, dict[str, str]]:
    """{EnumClass: {MEMBER_NAME: value}} for every `class X(str, enum.Enum)` in the models, in declaration order."""
    out: dict[str, dict[str, str]] = {}
    for node in _tree(MODELS).body:
        if isinstance(node, ast.ClassDef) and any(
            (isinstance(b, ast.Attribute) and b.attr == "Enum") or (isinstance(b, ast.Name) and b.id == "Enum")
            for b in node.bases
        ):
            out[node.name] = {
                s.targets[0].id: s.value.value
                for s in node.body
                if isinstance(s, ast.Assign) and isinstance(s.targets[0], ast.Name) and isinstance(s.value, ast.Constant)
            }
    return out


def module_constants(path: Path) -> dict[str, ast.expr]:
    return {
        s.targets[0].id: s.value
        for s in _tree(path).body
        if isinstance(s, ast.Assign) and len(s.targets) == 1 and isinstance(s.targets[0], ast.Name)
    }


def finding_rules() -> set[str]:
    rules: set[str] = set()
    # quality.py: emit(..., rule="ownership", ...)
    for node in ast.walk(_tree(QUALITY)):
        if isinstance(node, ast.keyword) and node.arg == "rule" and isinstance(node.value, ast.Constant):
            rules.add(node.value.value)
    # diagram_verify.py: gaps carry {"rule": "diagram.branch.untested"} or f"diagram.{issue['code']}" for every
    # issue {"code": "unreachable", ...} the analysis can report.
    for node in ast.walk(_tree(DIAGRAM)):
        if isinstance(node, ast.Dict):
            for k, v in zip(node.keys, node.values):
                if isinstance(k, ast.Constant) and isinstance(v, ast.Constant) and isinstance(v.value, str):
                    if k.value == "rule":
                        rules.add(v.value)
                    elif k.value == "code":
                        rules.add(f"diagram.{v.value}")
    return rules


def station_statuses() -> list[str]:
    """The strings v_model_enriched assigns to `status`, in order."""
    fn = next(n for n in _tree(QUALITY).body if isinstance(n, ast.FunctionDef) and n.name == "v_model_enriched")
    return [
        n.value.value
        for n in ast.walk(fn)
        if isinstance(n, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "status" for t in n.targets)
        and isinstance(n.value, ast.Constant)
    ]


def code_facts(all_enums: dict[str, dict[str, str]]) -> dict[str, object]:
    q = {k: ast.literal_eval(v) for k, v in module_constants(QUALITY).items() if k.isupper() and _literal(v)}
    qc = module_constants(QUALITY)

    def members(node: ast.expr, enum: str) -> list[str]:
        """A set literal of enum members ({LifecycleStatus.VERIFIED, ...}) as values, in the enum's order."""
        names = {e.attr for e in node.elts}  # type: ignore[attr-defined]
        return [value for name, value in all_enums[enum].items() if name in names]

    return {
        "score_weights": q["SCORE_WEIGHTS"],
        "gap_penalty": q["GAP_PENALTY"],
        "gaps_to_zero": math.ceil(100 / q["GAP_PENALTY"]),
        "station_failed_findings": q["STATION_FAILED_FINDINGS"],
        "station_verified_coverage": q["STATION_VERIFIED_COVERAGE"],
        "station_verified_progress": q["STATION_VERIFIED_PROGRESS"],
        "station_in_progress": q["STATION_IN_PROGRESS"],
        "bom_unmatched_shown": q["BOM_UNMATCHED_SHOWN"],
        "protected_statuses": members(module_constants(DIAGRAM)["PROTECTED_STATUSES"], "LifecycleStatus"),
        "requirement_kinds": members(qc["REQUIREMENT_KINDS"], "ArtifactKind"),
        "test_kinds": members(qc["TEST_KINDS"], "ArtifactKind"),
        "evidence_links": members(qc["EVIDENCE_LINKS"], "LinkType"),
    }


def _literal(node: ast.expr) -> bool:
    try:
        ast.literal_eval(node)
        return True
    except ValueError:
        return False


def expected_keys(source: str, all_enums: dict[str, dict[str, str]]) -> list[str] | None:
    """The keys a group must have, per its "source"; None for hand-written groups."""
    if source.startswith("enum:"):
        return list(all_enums[source.removeprefix("enum:")].values())
    if source == "rules":
        return sorted(finding_rules())
    if source == "modes":
        return sorted(ast.literal_eval(module_constants(DIAGRAM)["MODES"]))
    if source == "score":
        return list(ast.literal_eval(module_constants(QUALITY)["SCORE_WEIGHTS"]))
    if source == "stations":
        return station_statuses()
    if source == "manual":
        return None
    raise ValueError(f"unknown source {source!r}")


# --- rendering ---------------------------------------------------------------------------------------------------


def fill(text: str, facts: dict[str, object]) -> str:
    """Replace {{fact}} / {{fact.key}} with its value; lists read as 'a or b'. Same rules as src/concepts/index.ts."""

    def value(m: re.Match[str]) -> str:
        v: object = facts
        for part in m.group(1).split("."):
            v = v[part]  # type: ignore[index]
        return " or ".join(map(str, v)) if isinstance(v, list) else str(v)

    return PLACEHOLDER.sub(value, text)


def render(reg: dict) -> str:
    facts = reg["facts"]
    out = [
        "# Concepts: what each one means and what it changes",
        "",
        "<!-- Generated from frontend/src/concepts/concepts.json by `make concepts`. Edit that file, not this one. -->",
        "",
        "Open Quality Guardian is built on a handful of systems-engineering ideas. Each one below says what it is in",
        "plain language, **what it changes** in the app (score, findings, V-model status, generated tests), the",
        "mistake people make most often with it, and where it helps, the equivalent in tools you may already use.",
        "The same text appears in the app.",
        "",
    ]
    out += [f"- [{g['title']}](#{_anchor(g['title'])})" for g in reg["groups"]]
    for g in reg["groups"]:
        out += ["", f"## {g['title']}", "", fill(g["intro"], facts)]
        for key, e in g["entries"].items():
            out += ["", f"### {fill(e['label'], facts)} · `{key}`", "", fill(e["summary"], facts)]
            items = [f"- **Changes:** {fill(a, facts)}" for a in e.get("affects", [])]
            if e.get("pitfall"):
                items.append(f"- **Watch out:** {fill(e['pitfall'], facts)}")
            if e.get("fix"):
                items.append(f"- **How to fix:** {fill(e['fix'], facts)}")
            if e.get("like"):
                items.append(f"- **Like:** {fill(e['like'], facts)}")
            if items:
                out += [""] + items
    return "\n".join(out) + "\n"


def _anchor(title: str) -> str:
    """GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens."""
    return re.sub(r"[^\w\- ]", "", title.lower()).replace(" ", "-")


# --- checks ------------------------------------------------------------------------------------------------------


def problems(reg: dict) -> list[str]:
    errs: list[str] = []
    all_enums = enums()
    facts = reg.get("facts", {})

    expected_facts = code_facts(all_enums)
    for name in sorted(set(expected_facts) | set(facts)):
        if name not in facts:
            errs.append(f"facts: '{name}' is missing (code: {expected_facts[name]!r})")
        elif name not in expected_facts:
            errs.append(f"facts: '{name}' is not checked against the code; add it to code_facts() or remove it")
        elif facts[name] != expected_facts[name]:
            errs.append(f"facts: '{name}' is {facts[name]!r} but the code says {expected_facts[name]!r}")

    ids = [g.get("id") for g in reg["groups"]]
    if len(ids) != len(set(ids)):
        errs.append(f"groups: duplicate ids in {ids}")
    for g in reg["groups"]:
        where = f"group '{g.get('id')}'"
        for field in ("id", "title", "intro", "source", "entries"):
            if not g.get(field):
                errs.append(f"{where}: '{field}' is missing or empty")
        try:
            want = expected_keys(g.get("source", ""), all_enums)
        except (ValueError, KeyError) as exc:
            errs.append(f"{where}: {exc}")
            want = None
        have = list(g.get("entries", {}))
        if want is not None:
            for k in want:
                if k not in have:
                    errs.append(f"{where}: no entry for '{k}', which exists in the code")
            for k in have:
                if k not in want:
                    errs.append(f"{where}: entry '{k}' no longer exists in the code")
        for k, e in g.get("entries", {}).items():
            for field in ("label", "summary"):
                if not (isinstance(e.get(field), str) and e[field].strip()):
                    errs.append(f"{where} / {k}: '{field}' is missing or empty")
            if set(e) - ENTRY_FIELDS:
                errs.append(f"{where} / {k}: unknown fields {sorted(set(e) - ENTRY_FIELDS)}")
            if g.get("source") == "rules" and not (isinstance(e.get("fix"), str) and e["fix"].strip()):
                errs.append(f"{where} / {k}: findings need a 'fix'")
            if not isinstance(e.get("affects", []), list):
                errs.append(f"{where} / {k}: 'affects' must be a list")

    for text in _texts(reg):
        for ref in PLACEHOLDER.findall(text):
            try:
                fill("{{" + ref + "}}", facts)
            except (KeyError, TypeError):
                errs.append(f"placeholder {{{{{ref}}}}} does not name a fact: {text[:80]!r}")
    return errs


def _texts(reg: dict):
    for g in reg["groups"]:
        yield g.get("intro", "")
        for e in g.get("entries", {}).values():
            yield from (e.get(f, "") for f in ("label", "summary", "pitfall", "like", "fix"))
            yield from e.get("affects", []) if isinstance(e.get("affects"), list) else []


def main(argv: list[str]) -> int:
    mode = argv[1] if len(argv) > 1 else "check"
    reg = json.loads(REGISTRY.read_text(encoding="utf-8"))
    errs = problems(reg)
    if errs:
        print("The concept registry disagrees with the code (frontend/src/concepts/concepts.json):", file=sys.stderr)
        print("\n".join(f"  - {e}" for e in errs), file=sys.stderr)
        return 1
    docs = render(reg)
    if mode == "write":
        DOCS.parent.mkdir(exist_ok=True)
        DOCS.write_text(docs, encoding="utf-8")
        print(f"wrote {DOCS.relative_to(ROOT)}")
        return 0
    if mode != "check":
        print(__doc__, file=sys.stderr)
        return 2
    if not DOCS.exists() or DOCS.read_text(encoding="utf-8") != docs:
        print(f"{DOCS.relative_to(ROOT)} is out of date: run `make concepts`", file=sys.stderr)
        return 1
    total = sum(len(g["entries"]) for g in reg["groups"])
    print(f"concepts: {total} entries in {len(reg['groups'])} groups match the code")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
