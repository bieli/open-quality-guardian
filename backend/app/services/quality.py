from __future__ import annotations

from collections import defaultdict
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from app.models import (
    Artifact,
    ArtifactKind,
    BomItem,
    Domain,
    FindingSeverity,
    LifecycleStatus,
    LinkType,
    QualityFinding,
    TraceLink,
    VModelNode,
    Viewpoint,
)
from app.services.config import matched_artifact_ids, resolve_artifacts, resolve_bom


VERIFICATION_STATUSES = {LifecycleStatus.VERIFIED}

# These numbers are explained to users in frontend/src/concepts/concepts.json ("facts");
# `make check-concepts` fails when the two disagree.
# Quality score: weighted sum of four 0..100 components, weights in percent (sum 100).
SCORE_WEIGHTS = {"coverage": 35, "progress": 25, "test_pass_rate": 25, "gap_health": 15}
GAP_PENALTY = 4  # points off the gap-health component per open gap or critical finding
# V-model station status.
STATION_FAILED_FINDINGS = 3  # findings of any severity on the station's artifacts
STATION_VERIFIED_COVERAGE = 80  # % of the station's artifacts verified...
STATION_VERIFIED_PROGRESS = 80  # ...and average progress, both needed for "verified"
STATION_IN_PROGRESS = 40  # average progress for "in_progress"; below it is "draft"
BOM_UNMATCHED_SHOWN = 8  # schematic parts listed in a bom.schematic finding
REQUIREMENT_KINDS = {
    ArtifactKind.REQUIREMENT,
    ArtifactKind.STAKEHOLDER_NEED,
    ArtifactKind.CUSTOMER_FEATURE,
}
TEST_KINDS = {ArtifactKind.TEST_SPEC, ArtifactKind.TEST_CASE}
EVIDENCE_LINKS = {LinkType.VERIFIES, LinkType.VALIDATES}  # the only link types that count as verification


def _pct(part: int, whole: int) -> float:
    return round((part / whole) * 100, 1) if whole else 0.0


def _proves(req: Artifact, link: TraceLink, by_id: dict[UUID, Artifact]) -> bool:
    """A verifies/validates link to a test, or to anything already verified, counts as evidence.

    Both ends are in `by_id`: links are filtered to the artifacts in scope before this is called.
    """
    if link.link_type not in EVIDENCE_LINKS:
        return False
    other = by_id[link.source_id if link.target_id == req.id else link.target_id]
    return other.kind in TEST_KINDS or other.status in VERIFICATION_STATUSES


def compute_quality(
    db: Session,
    project_id: UUID,
    selection: dict[str, Any] | None = None,
    config_id: UUID | None = None,
    config_name: str = "",
) -> dict[str, Any]:
    all_arts = db.query(Artifact).filter(Artifact.project_id == project_id).all()
    keep = matched_artifact_ids(all_arts, selection)
    artifacts = [a for a in all_arts if a.id in keep]
    links = [
        link
        for link in db.query(TraceLink).filter(TraceLink.project_id == project_id).all()
        if link.source_id in keep and link.target_id in keep
    ]
    if selection is None:
        findings = (
            db.query(QualityFinding)
            .filter(QualityFinding.project_id == project_id, QualityFinding.status == "open")
            .all()
        )
    else:
        findings = collect_findings(db, project_id, artifacts, persist=False)

    by_id = {a.id: a for a in artifacts}
    outgoing: dict[UUID, list[TraceLink]] = defaultdict(list)
    incoming: dict[UUID, list[TraceLink]] = defaultdict(list)
    for link in links:
        outgoing[link.source_id].append(link)
        incoming[link.target_id].append(link)

    reqs = [a for a in artifacts if a.kind in REQUIREMENT_KINDS and a.id not in {x.parent_id for x in artifacts if x.parent_id}]
    tests = [a for a in artifacts if a.kind in TEST_KINDS]
    verified_reqs = []
    for req in reqs:
        related = incoming[req.id] + outgoing[req.id]
        if req.status in VERIFICATION_STATUSES or any(_proves(req, link, by_id) for link in related):
            verified_reqs.append(req)

    tests_passed = [t for t in tests if t.status == LifecycleStatus.VERIFIED]
    progress_vals = [a.progress for a in artifacts] or [0]
    avg_progress = sum(progress_vals) / len(progress_vals)

    by_viewpoint: dict[str, dict[str, float]] = {}
    for vp in Viewpoint:
        group = [a for a in artifacts if a.viewpoint == vp]
        if not group:
            continue
        by_viewpoint[vp.value] = {
            "count": len(group),
            "progress": round(sum(a.progress for a in group) / len(group), 1),
            "verified": _pct(sum(1 for a in group if a.status == LifecycleStatus.VERIFIED), len(group)),
        }

    by_domain: dict[str, dict[str, float]] = {}
    for domain in Domain:
        group = [a for a in artifacts if a.domain == domain]
        if not group:
            continue
        by_domain[domain.value] = {
            "count": len(group),
            "progress": round(sum(a.progress for a in group) / len(group), 1),
            "verified": _pct(sum(1 for a in group if a.status == LifecycleStatus.VERIFIED), len(group)),
        }

    coverage = _pct(len(verified_reqs), len(reqs))
    open_gaps = sum(1 for f in findings if f.severity in {FindingSeverity.GAP, FindingSeverity.CRITICAL})
    critical = sum(1 for f in findings if f.severity == FindingSeverity.CRITICAL)
    test_pass_rate = _pct(len(tests_passed), len(tests))
    # Weights sum to 100 and every component is 0..100, so the score is too.
    components = {
        "coverage": coverage,
        "progress": avg_progress,
        "test_pass_rate": test_pass_rate,
        "gap_health": max(0, 100 - open_gaps * GAP_PENALTY),
    }
    score = round(sum(components[k] * w for k, w in SCORE_WEIGHTS.items()) / 100)

    return {
        "score": score,
        "components": {k: round(v, 1) for k, v in components.items()},  # 0..100 each, see SCORE_WEIGHTS
        "coverage": coverage,
        "progress": round(avg_progress, 1),
        "requirements": len(reqs),
        "verified_requirements": len(verified_reqs),
        "tests": len(tests),
        "tests_passed": len(tests_passed),
        "open_gaps": open_gaps,
        "critical": critical,
        "by_viewpoint": by_viewpoint,
        "by_domain": by_domain,
        "config_id": str(config_id) if config_id else None,
        "config_name": config_name,
        "mode": "100" if selection is not None else "150",
    }


def v_model_enriched(
    db: Session, project_id: UUID, selection: dict[str, Any] | None = None
) -> list[dict[str, Any]]:
    nodes = db.query(VModelNode).filter(VModelNode.project_id == project_id).order_by(VModelNode.row).all()
    all_arts = db.query(Artifact).filter(Artifact.project_id == project_id).all()
    keep = matched_artifact_ids(all_arts, selection)
    artifacts = [a for a in all_arts if a.id in keep]
    if selection is None:
        findings = (
            db.query(QualityFinding)
            .filter(QualityFinding.project_id == project_id, QualityFinding.status == "open")
            .all()
        )
    else:
        findings = collect_findings(db, project_id, artifacts, persist=False)
    artifact_ids_by_node: dict[str, set[UUID]] = defaultdict(set)
    grouped: dict[str, list[Artifact]] = defaultdict(list)
    for art in artifacts:
        if art.v_node_key:
            grouped[art.v_node_key].append(art)
            artifact_ids_by_node[art.v_node_key].add(art.id)

    finding_by_artifact = defaultdict(int)
    for finding in findings:
        if finding.artifact_id:
            finding_by_artifact[finding.artifact_id] += 1

    result = []
    for node in nodes:
        group = grouped.get(node.key, [])
        gaps = sum(finding_by_artifact[a.id] for a in group)
        verified = sum(1 for a in group if a.status == LifecycleStatus.VERIFIED)
        failed = sum(1 for a in group if a.status == LifecycleStatus.FAILED)
        progress = round(sum(a.progress for a in group) / len(group), 1) if group else 0
        coverage = _pct(verified, len(group))
        if failed or gaps >= STATION_FAILED_FINDINGS:
            status = "failed"
        elif coverage >= STATION_VERIFIED_COVERAGE and progress >= STATION_VERIFIED_PROGRESS:
            status = "verified"
        elif progress >= STATION_IN_PROGRESS:
            status = "in_progress"
        else:
            status = "draft"
        result.append(
            {
                "id": node.id,
                "key": node.key,
                "name": node.name,
                "domain": node.domain.value,
                "side": node.side.value,
                "row": node.row,
                "counterpart_key": node.counterpart_key,
                "description": node.description,
                "artifact_count": len(group),
                "coverage": coverage,
                "progress": progress,
                "verified": verified,
                "failed": failed,
                "gaps": gaps,  # findings of any severity on the station's artifacts
                "status": status,
            }
        )
    return result


def missing_links(
    db: Session, project_id: UUID, selection: dict[str, Any] | None = None
) -> list[dict[str, Any]]:
    all_arts = db.query(Artifact).filter(Artifact.project_id == project_id).all()
    keep = matched_artifact_ids(all_arts, selection)
    artifacts = [a for a in all_arts if a.id in keep]
    links = [
        link
        for link in db.query(TraceLink).filter(TraceLink.project_id == project_id).all()
        if link.source_id in keep and link.target_id in keep
    ]
    linked = set()
    for link in links:
        linked.add(link.source_id)
        linked.add(link.target_id)

    children_of = {a.parent_id for a in artifacts if a.parent_id}
    rows = []
    for art in artifacts:
        if art.id in children_of:
            continue
        outgoing = [link for link in links if link.source_id == art.id]
        related = [link for link in links if link.source_id == art.id or link.target_id == art.id]
        has_down = bool(outgoing)
        has_verify = any(link.link_type in EVIDENCE_LINKS for link in related)
        missing = []
        if art.kind in {ArtifactKind.STAKEHOLDER_NEED, ArtifactKind.CUSTOMER_FEATURE}:
            if not has_down:
                missing.append("requirement refinement")
            if not has_verify:
                missing.append("validation")
        elif art.kind == ArtifactKind.REQUIREMENT:
            if not has_down:
                missing.append("architecture allocation")
            if not has_verify:
                missing.append("verification")
        elif art.kind in {ArtifactKind.FUNCTION, ArtifactKind.LOGICAL_BLOCK} and not has_down:
            missing.append("implementation")
        if missing:
            rows.append(
                {
                    "id": str(art.id),
                    "identifier": art.identifier,
                    "title": art.title,
                    "viewpoint": art.viewpoint.value,
                    "missing": missing,
                }
            )
    return rows


def collect_findings(
    db: Session,
    project_id: UUID,
    artifacts: list[Artifact],
    *,
    persist: bool,
    selection: dict[str, Any] | None = None,
) -> list[QualityFinding]:
    missing = missing_links(db, project_id, selection)
    rows: list[QualityFinding] = []

    def emit(**kwargs: Any) -> None:
        # Ephemeral (config-scoped) findings still need id/status for API serialization.
        kwargs.setdefault("id", uuid4())
        kwargs.setdefault("status", "open")
        finding = QualityFinding(**kwargs)
        rows.append(finding)
        if persist:
            db.add(finding)

    by_id = {str(a.id): a for a in artifacts}
    for row in missing:
        art = by_id.get(row["id"])
        if not art:  # in the selection, but not among the artifacts being checked
            continue
        emit(
            project_id=project_id,
            artifact_id=art.id,
            rule="traceability.coverage",
            severity=FindingSeverity.GAP,
            title=f"{art.identifier} is missing {', '.join(row['missing'])}",
            detail="Every requirement and function in a complex product should be allocated and verified.",
        )

    for art in artifacts:
        if art.kind in REQUIREMENT_KINDS and not art.owner:
            emit(
                project_id=project_id,
                artifact_id=art.id,
                rule="ownership",
                severity=FindingSeverity.WARNING,
                title=f"{art.identifier} has no owner",
                detail="Program managers cannot track accountability without a named owner.",
            )
        if art.status == LifecycleStatus.FAILED:
            emit(
                project_id=project_id,
                artifact_id=art.id,
                rule="verification.failed",
                severity=FindingSeverity.CRITICAL,
                title=f"{art.identifier} verification failed",
                detail=art.description or "A verification activity returned a fail verdict.",
            )

    sch_parts: dict[str, None] = {}  # ordered set: findings list parts in schematic order, the same on every run
    bom_refs = set()
    for art in artifacts:
        if art.kind == ArtifactKind.KICAD_SCH:
            for comp in (art.extra or {}).get("components", []):
                sch_parts.setdefault(comp.get("value") or comp.get("reference"))
    bom_items = resolve_bom(db.query(BomItem).filter(BomItem.project_id == project_id).all(), selection)
    for item in bom_items:
        bom_refs.add(item.part_number)
        bom_refs.add(item.name)

    if sch_parts and bom_refs:
        unmatched = [p for p in sch_parts if p and p not in bom_refs]
        if unmatched:
            sch = next(a for a in artifacts if a.kind == ArtifactKind.KICAD_SCH)  # exists: sch_parts came from one
            emit(
                project_id=project_id,
                artifact_id=sch.id,
                rule="bom.schematic",
                severity=FindingSeverity.WARNING,
                title="Schematic components not found on the BOM",
                detail="Unmatched: " + ", ".join(unmatched[:BOM_UNMATCHED_SHOWN]),
            )

    from app.services.diagram_verify import diagram_coverage_gaps

    for art in artifacts:
        if art.kind != ArtifactKind.FUNCTION:
            continue
        extra = art.extra or {}
        if not (extra.get("lanes") or extra.get("nodes")):
            continue
        for gap in diagram_coverage_gaps(db, project_id, art):
            try:
                sev = FindingSeverity(gap.get("severity"))
            except ValueError:  # missing or unknown

                sev = FindingSeverity.GAP
            emit(
                project_id=project_id,
                artifact_id=gap.get("artifact_id") or art.id,
                rule=gap["rule"],
                severity=sev,
                title=gap["title"],
                detail=gap.get("detail") or "",
            )

    return rows


def rebuild_findings(db: Session, project_id: UUID) -> None:
    db.query(QualityFinding).filter(QualityFinding.project_id == project_id).delete()
    artifacts = db.query(Artifact).filter(Artifact.project_id == project_id).all()
    collect_findings(db, project_id, artifacts, persist=True, selection=None)


def findings_for_view(
    db: Session, project_id: UUID, selection: dict[str, Any] | None = None
) -> list[QualityFinding]:
    all_arts = db.query(Artifact).filter(Artifact.project_id == project_id).all()
    artifacts = resolve_artifacts(all_arts, selection, keep_ancestors=False)
    if selection is None:
        rebuild_findings(db, project_id)
        return (
            db.query(QualityFinding)
            .filter(QualityFinding.project_id == project_id)
            .order_by(QualityFinding.severity.desc())
            .all()
        )
    return collect_findings(db, project_id, artifacts, persist=False, selection=selection)
