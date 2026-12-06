"""Generate verification obligations from functional diagrams (CFG / branch / condition / steps)."""

from __future__ import annotations

import hashlib
import re
from collections import defaultdict, deque
from typing import Any, Iterable
from uuid import UUID

from sqlalchemy.orm import Session

from app.crud import add_link, make_artifact
from app.models import Artifact, ArtifactKind, Domain, LifecycleStatus, LinkType, Viewpoint

GENERATOR_TAG = "diagram-generator"
MODES = {"graph", "branches", "conditions", "steps"}
# Tests carrying a verdict are evidence: the generator never rewrites or obsoletes them.
PROTECTED_STATUSES = {LifecycleStatus.VERIFIED, LifecycleStatus.FAILED}

_COMPARE_RE = re.compile(
    r"(?P<left>[A-Za-z_][\w.\-]*)\s*(?P<op><=|>=|==|!=|<|>)\s*(?P<right>-?\d+(?:\.\d+)?|[A-Za-z_][\w.\-]*)"
)
_BOOL_SPLIT = re.compile(r"\s+(?:and|or|AND|OR|&&|\|\|)\s+")


def _nodes(extra: dict[str, Any]) -> list[dict[str, Any]]:
    return list(extra.get("nodes") or [])


def _edges(extra: dict[str, Any]) -> list[dict[str, Any]]:
    return list(extra.get("edges") or [])


def _by_id(nodes: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {str(n.get("id")): n for n in nodes if n.get("id")}


def _adj(edges: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for e in edges:
        frm, to = e.get("from"), e.get("to")
        if frm and to:
            out[str(frm)].append(e)
    return out


def _pred(edges: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for e in edges:
        frm, to = e.get("from"), e.get("to")
        if frm and to:
            out[str(to)].append(e)
    return out


def _label(node: dict[str, Any]) -> str:
    return (node.get("label") or node.get("id") or "step").strip()


def _edge_key(e: dict[str, Any]) -> str:
    return f"{e.get('from')}->{e.get('to')}:{e.get('label') or ''}"


def _atomic_conditions(text: str) -> list[str]:
    raw = (text or "").strip()
    if not raw:
        return []
    parts = [p.strip() for p in _BOOL_SPLIT.split(raw) if p.strip()]
    return parts or [raw]


def _boundary_hints(condition: str) -> list[str]:
    hints: list[str] = []
    m = _COMPARE_RE.search(condition)
    if not m:
        low = condition.lower()
        if "timeout" in low:
            hints += ["before timeout", "at timeout", "after timeout"]
        elif "empty" in low or "null" in low:
            hints += ["empty / null", "non-empty"]
        return hints
    left, op, right = m.group("left"), m.group("op"), m.group("right")
    if op in {"<", "<="}:
        hints += [f"{left} just below {right}", f"{left} equal to {right}", f"{left} above {right}"]
    elif op in {">", ">="}:
        hints += [f"{left} just above {right}", f"{left} equal to {right}", f"{left} below {right}"]
    else:  # == or != (the only other operators _COMPARE_RE matches)
        hints += [f"{left} equals {right}", f"{left} differs from {right}"]
    return hints


def _reachability(nodes: list[dict], edges: list[dict]) -> tuple[set[str], set[str]]:
    """Return (reachable_from_start, can_reach_end)."""
    by = _by_id(nodes)
    outgoing = _adj(edges)
    incoming = _pred(edges)
    starts = [nid for nid, n in by.items() if n.get("kind") == "start"] or [
        nid for nid in by if not incoming.get(nid)
    ]
    ends = {nid for nid, n in by.items() if n.get("kind") == "end"}
    if not ends:
        ends = {nid for nid in by if not outgoing.get(nid)}

    reach: set[str] = set()
    q: deque[str] = deque(starts)
    while q:
        cur = q.popleft()
        if cur in reach:
            continue
        reach.add(cur)
        for e in outgoing.get(cur, []):
            nxt = str(e.get("to"))
            if nxt not in reach:
                q.append(nxt)

    can_end: set[str] = set()
    rq: deque[str] = deque(ends)
    rev = incoming
    while rq:
        cur = rq.popleft()
        if cur in can_end:
            continue
        can_end.add(cur)
        for e in rev.get(cur, []):
            prv = str(e.get("from"))
            if prv not in can_end:
                rq.append(prv)
    return reach, can_end


def analyze_diagram(extra: dict[str, Any], selected_step_ids: Iterable[str] | None = None) -> dict[str, Any]:
    nodes = _nodes(extra)
    edges = _edges(extra)
    by = _by_id(nodes)
    outgoing = _adj(edges)
    selected = {str(s) for s in (selected_step_ids or []) if s}

    decisions = [n for n in nodes if n.get("kind") == "decision"]
    reach, can_end = _reachability(nodes, edges)

    issues: list[dict[str, Any]] = []
    for n in nodes:
        nid = str(n.get("id"))
        if nid not in reach:
            issues.append({"severity": "warning", "code": "unreachable", "node_id": nid, "detail": f"Step '{_label(n)}' is unreachable from start"})
        if nid not in can_end and n.get("kind") != "end":
            issues.append({"severity": "info", "code": "no_end", "node_id": nid, "detail": f"Step '{_label(n)}' cannot reach an end"})

    for d in decisions:
        did = str(d.get("id"))
        outs = outgoing.get(did, [])
        if len(outs) < 2:
            issues.append(
                {
                    "severity": "gap",
                    "code": "decision_incomplete",
                    "node_id": did,
                    "detail": f"Decision '{_label(d)}' has {len(outs)} outgoing branch(es); expect at least 2",
                }
            )
        unlabeled = [e for e in outs if not (e.get("label") or "").strip()]
        if unlabeled:
            issues.append(
                {
                    "severity": "warning",
                    "code": "unlabeled_branch",
                    "node_id": did,
                    "detail": f"Decision '{_label(d)}' has unlabeled outgoing edge(s)",
                }
            )

    return {
        "node_count": len(nodes),
        "edge_count": len(edges),
        "decision_count": len(decisions),
        "action_count": sum(1 for n in nodes if n.get("kind") == "action"),
        "reachable": len(reach),
        "issues": issues,
        "decisions": [
            {
                "id": str(d.get("id")),
                "label": _label(d),
                "branches": [
                    {"to": e.get("to"), "label": (e.get("label") or "").strip() or "(unlabeled)"}
                    for e in outgoing.get(str(d.get("id")), [])
                ],
                "conditions": _atomic_conditions(_label(d)),
            }
            for d in decisions
        ],
        "steps": [
            {"id": str(n.get("id")), "label": _label(n), "kind": n.get("kind") or "action", "selected": str(n.get("id")) in selected}
            for n in nodes
        ],
    }


def build_obligations(
    extra: dict[str, Any],
    *,
    mode: str,
    selected_step_ids: list[str] | None = None,
    include_boundaries: bool = True,
) -> list[dict[str, Any]]:
    if mode not in MODES:
        raise ValueError(f"Invalid mode '{mode}'. Allowed: {', '.join(sorted(MODES))}")

    nodes = _nodes(extra)
    edges = _edges(extra)
    by = _by_id(nodes)
    outgoing = _adj(edges)
    selected = {str(s) for s in (selected_step_ids or []) if s}
    obligations: list[dict[str, Any]] = []

    def add(kind: str, key: str, title: str, detail: str, **meta: Any) -> None:
        obligations.append(
            {
                "obligation_kind": kind,
                "obligation_key": key,
                "title": title[:300],
                "detail": detail,
                **meta,
            }
        )

    if mode == "steps":
        targets = [by[sid] for sid in selected if sid in by] if selected else [n for n in nodes if n.get("kind") in {"action", "decision", "sync"}]
        for n in targets:
            nid = str(n.get("id"))
            add(
                "step",
                f"step:{nid}",
                f"Execute step: {_label(n)}",
                f"Reach and complete workflow step '{_label(n)}' ({n.get('kind')}).",
                node_id=nid,
                node_label=_label(n),
            )
        return obligations

    # graph / branches / conditions (steps returned above)
    # Happy / structural paths
    if mode == "graph":
        starts = [n for n in nodes if n.get("kind") == "start"]
        add(
            "path",
            "graph:start-end",
            "Happy path: start to end",
            "Traverse a feasible path from a Start node to an End node covering the primary behaviour.",
            node_id=str(starts[0]["id"]) if starts else "",
        )
        for e in edges:
            frm, to = str(e.get("from")), str(e.get("to"))
            fl = _label(by[frm]) if frm in by else frm
            tl = _label(by[to]) if to in by else to
            elabel = (e.get("label") or "").strip()
            add(
                "edge",
                f"edge:{_edge_key(e)}",
                f"Cover transition: {fl} → {tl}" + (f" [{elabel}]" if elabel else ""),
                f"Fire the control-flow edge from '{fl}' to '{tl}'"
                + (f" under branch '{elabel}'" if elabel else "")
                + ".",
                from_id=frm,
                to_id=to,
                edge_label=elabel,
            )
        for n in nodes:
            if n.get("kind") in {"action", "decision", "sync"}:
                nid = str(n.get("id"))
                add(
                    "node",
                    f"node:{nid}",
                    f"Reach node: {_label(n)}",
                    f"Ensure workflow node '{_label(n)}' is reachable and exercised.",
                    node_id=nid,
                )

    # Branch obligations for every decision
    for d in (n for n in nodes if n.get("kind") == "decision"):
        did = str(d.get("id"))
        dlabel = _label(d)
        outs = outgoing.get(did, [])
        add(
            "decision_reach",
            f"decision-reach:{did}",
            f"Reach decision: {dlabel}",
            f"Drive the workflow until decision '{dlabel}' is evaluated.",
            node_id=did,
        )
        for e in outs:
            elabel = (e.get("label") or "").strip() or "unlabeled"
            to = str(e.get("to"))
            tlabel = _label(by[to]) if to in by else to
            add(
                "branch",
                f"branch:{did}:{elabel}:{to}",
                f"Branch '{elabel}' of {dlabel}",
                f"Evaluate decision '{dlabel}' so the '{elabel}' branch is taken toward '{tlabel}'.",
                node_id=did,
                edge_label=elabel,
                to_id=to,
            )

    if mode == "conditions":
        for d in (n for n in nodes if n.get("kind") == "decision"):
            did = str(d.get("id"))
            dlabel = _label(d)
            atoms = _atomic_conditions(dlabel)
            for atom in atoms:
                add(
                    "condition_true",
                    f"cond-true:{did}:{atom}",
                    f"Condition TRUE: {atom}",
                    f"In decision '{dlabel}', establish atomic condition '{atom}' as TRUE and show it affects the outcome.",
                    node_id=did,
                    condition=atom,
                )
                add(
                    "condition_false",
                    f"cond-false:{did}:{atom}",
                    f"Condition FALSE: {atom}",
                    f"In decision '{dlabel}', establish atomic condition '{atom}' as FALSE and show it affects the outcome.",
                    node_id=did,
                    condition=atom,
                )
                if include_boundaries:
                    for hint in _boundary_hints(atom):
                        add(
                            "boundary",
                            f"boundary:{did}:{atom}:{hint}",
                            f"Corner case: {hint}",
                            f"Around decision '{dlabel}' / condition '{atom}', exercise corner case '{hint}'.",
                            node_id=did,
                            condition=atom,
                            boundary=hint,
                        )

    # Deduplicate by obligation_key
    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for row in obligations:
        key = row["obligation_key"]
        if key in seen:
            continue
        seen.add(key)
        unique.append(row)
    return unique


def _slug_ident(diagram: Artifact, key: str) -> str:
    """DG-<diagram prefix, max 48>-<8 hex>: at most 60 chars, so a clash suffix still fits the 80-char column."""
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:8]
    prefix = re.sub(r"[^A-Za-z0-9]+", "-", diagram.identifier)[:48].strip("-") or "FN"
    return f"DG-{prefix}-{digest}"


def existing_generated_tests(db: Session, project_id: UUID, diagram_id: UUID) -> list[Artifact]:
    rows = (
        db.query(Artifact)
        .filter(Artifact.project_id == project_id, Artifact.viewpoint == Viewpoint.T, Artifact.kind == ArtifactKind.TEST_CASE)
        .all()
    )
    out = []
    for row in rows:
        extra = row.extra or {}
        if extra.get("source") == GENERATOR_TAG and str(extra.get("diagram_id")) == str(diagram_id):
            out.append(row)
    return out


def generate_tests_from_diagram(
    db: Session,
    project_id: UUID,
    diagram: Artifact,
    *,
    mode: str,
    selected_step_ids: list[str] | None = None,
    include_boundaries: bool = True,
    replace_drafts: bool = True,
) -> dict[str, Any]:
    extra = diagram.extra or {}
    analysis = analyze_diagram(extra, selected_step_ids)
    obligations = build_obligations(
        extra, mode=mode, selected_step_ids=selected_step_ids, include_boundaries=include_boundaries
    )

    existing = existing_generated_tests(db, project_id, diagram.id)
    by_key = {(a.extra or {}).get("obligation_key"): a for a in existing}
    created: list[Artifact] = []
    updated: list[Artifact] = []
    skipped_verified: list[str] = []
    obsolete: list[str] = []

    wanted_keys = {o["obligation_key"] for o in obligations}

    for obl in obligations:
        key = obl["obligation_key"]
        ident = _slug_ident(diagram, key)
        payload_extra = {
            "source": GENERATOR_TAG,
            "diagram_id": str(diagram.id),
            "diagram_identifier": diagram.identifier,
            "mode": mode,
            "obligation_key": key,
            "obligation_kind": obl["obligation_kind"],
            "subjects": [diagram.identifier, obl.get("node_label") or obl.get("condition") or diagram.title],
            "node_id": obl.get("node_id"),
            "edge_label": obl.get("edge_label"),
            "condition": obl.get("condition"),
            "boundary": obl.get("boundary"),
        }
        prev = by_key.get(key)
        if prev:
            if prev.status in PROTECTED_STATUSES:
                # Never overwrite a recorded verdict (verified or failed); the key stays covered.
                skipped_verified.append(prev.identifier)
                continue
            prev.title = obl["title"]
            prev.description = obl["detail"]
            prev.extra = {**(prev.extra or {}), **payload_extra}
            if prev.status == LifecycleStatus.BLOCKED:
                prev.status = LifecycleStatus.DRAFT
                prev.progress = 10  # revived from obsolete; the description was replaced above
            elif prev.status == LifecycleStatus.DRAFT:
                prev.progress = 10
            updated.append(prev)
            continue

        # This diagram's own tests were matched by key above, so any row holding the identifier belongs to
        # someone else: a hand-written test, or another diagram whose identifier slugs the same ("F-TA" / "F/TA").
        clash = (
            db.query(Artifact)
            .filter(Artifact.project_id == project_id, Artifact.identifier == ident)
            .first()
        )
        if clash:
            ident = f"{ident}-{len(created) + len(updated) + 1}"

        art = make_artifact(
            db,
            project_id,
            identifier=ident,
            title=obl["title"],
            description=obl["detail"],
            viewpoint=Viewpoint.T,
            kind=ArtifactKind.TEST_CASE,
            domain=Domain.SYSTEM,
            status=LifecycleStatus.DRAFT,
            owner="diagram-generator",
            v_node_key="system_verification",
            progress=10,
            extra=payload_extra,
        )
        add_link(db, project_id, art.id, diagram.id, LinkType.VERIFIES)
        created.append(art)

    if replace_drafts:
        for row in existing:
            extra_row = row.extra or {}
            key = extra_row.get("obligation_key")
            if key in wanted_keys:
                continue
            # Only soft-obsolete drafts from the same generation mode so switching
            # between graph/branches/conditions/steps does not wipe sibling suites.
            if extra_row.get("mode") and extra_row.get("mode") != mode:
                continue
            if row.status in PROTECTED_STATUSES:
                skipped_verified.append(row.identifier)
                continue
            if row.status == LifecycleStatus.BLOCKED:
                continue
            row.status = LifecycleStatus.BLOCKED
            note = "\n[Obsolete: diagram regenerated without this obligation]"
            if note.strip() not in (row.description or ""):
                row.description = (row.description or "") + note
            obsolete.append(row.identifier)

    # Stamp diagram generation metadata
    meta = dict(extra)
    meta["verification_generation"] = {
        "mode": mode,
        "obligation_count": len(obligations),
        "selected_step_ids": selected_step_ids or [],
        "include_boundaries": include_boundaries,
    }
    diagram.extra = meta

    db.flush()
    return {
        "analysis": analysis,
        "mode": mode,
        "obligations": obligations,
        "created": created,
        "updated": updated,
        "obsolete": obsolete,
        "skipped_verified": skipped_verified,
        "counts": {
            "obligations": len(obligations),
            "created": len(created),
            "updated": len(updated),
            "obsolete": len(obsolete),
            "skipped_verified": len(skipped_verified),
        },
    }


def diagram_coverage_gaps(db: Session, project_id: UUID, diagram: Artifact) -> list[dict[str, Any]]:
    """Findings: structural issues + branches without a generated/linked test."""
    extra = diagram.extra or {}
    analysis = analyze_diagram(extra)
    gaps: list[dict[str, Any]] = []
    for issue in analysis["issues"]:
        gaps.append(
            {
                "rule": f"diagram.{issue['code']}",
                "severity": issue["severity"],
                "title": f"{diagram.identifier}: {issue['detail']}",
                "detail": issue["detail"],
                "artifact_id": diagram.id,
            }
        )

    tests = existing_generated_tests(db, project_id, diagram.id)
    generated_before = bool(extra.get("verification_generation")) or bool(tests)
    if not generated_before:
        return gaps

    active_keys = {
        (t.extra or {}).get("obligation_key")
        for t in tests
        if t.status != LifecycleStatus.BLOCKED and (t.extra or {}).get("obligation_key")
    }
    obligations = build_obligations(extra, mode="branches")
    for obl in obligations:
        if obl["obligation_kind"] != "branch":
            continue
        if obl["obligation_key"] in active_keys:
            continue
        gaps.append(
            {
                "rule": "diagram.branch.untested",
                "severity": "gap",
                "title": f"{diagram.identifier}: untested branch — {obl['title']}",
                "detail": obl["detail"] + " Use Generate verification on the Functional diagrams page.",
                "artifact_id": diagram.id,
            }
        )
    return gaps
