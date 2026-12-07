"""Quality engine: score, requirement coverage, V-model station health, missing links, finding rules."""

from __future__ import annotations

from uuid import uuid4

import pytest

from app.models import (
    Artifact,
    ArtifactKind as K,
    BomItem,
    Domain,
    FindingSeverity,
    LifecycleStatus as S,
    LinkType as L,
    QualityFinding,
    Viewpoint as V,
)
from app.seed import seed_v_model
from app.services.quality import (
    collect_findings,
    compute_quality,
    findings_for_view,
    missing_links,
    rebuild_findings,
    v_model_enriched,
)


def _rules(rows):
    return sorted(f.rule for f in rows)


# --- compute_quality -----------------------------------------------------------


def test_empty_project_score(db, project):
    q = compute_quality(db, project.id)
    assert q["score"] == 15  # only the "no open gaps" component contributes
    assert (q["coverage"], q["progress"], q["requirements"], q["tests"]) == (0.0, 0.0, 0, 0)
    assert q["by_viewpoint"] == {} and q["by_domain"] == {}
    assert (q["mode"], q["config_id"], q["config_name"]) == ("150", None, "")


def test_requirement_verification_paths(db, project, mk, mklink):
    test = mk("T-1", viewpoint=V.T, kind=K.TEST_CASE)
    verified_block = mk("L-1", viewpoint=V.L, kind=K.LOGICAL_BLOCK, status=S.VERIFIED)
    plain_block = mk("L-2", viewpoint=V.L, kind=K.LOGICAL_BLOCK)

    by_test = mk("R-TEST")  # verified by a test case (incoming link)
    mklink(test, by_test, L.VERIFIES)
    by_verified = mk("R-VAL", kind=K.CUSTOMER_FEATURE)  # validates link to a verified, non-test artifact (outgoing)
    mklink(by_verified, verified_block, L.VALIDATES)
    by_status = mk("R-STATUS", status=S.VERIFIED)  # own status
    weak = mk("R-WEAK")  # verifies link, but the other side is neither a test nor verified
    mklink(plain_block, weak, L.VERIFIES)
    wrong_type = mk("R-ALLOC", kind=K.STAKEHOLDER_NEED)  # linked to a test, but not by verifies/validates
    mklink(wrong_type, test, L.ALLOCATES)
    parent = mk("R-PARENT")  # has children -> not counted itself
    mk("R-CHILD", parent_id=parent.id, status=S.VERIFIED)

    q = compute_quality(db, project.id)
    # Counted: R-TEST, R-VAL, R-STATUS, R-WEAK, R-ALLOC, R-CHILD (R-PARENT excluded)
    assert q["requirements"] == 6
    assert q["verified_requirements"] == 4  # R-TEST, R-VAL, R-STATUS, R-CHILD
    assert q["coverage"] == pytest.approx(66.7)
    assert (q["tests"], q["tests_passed"]) == (1, 0)


@pytest.mark.parametrize(
    "other, link_type, req_is_source, counts",
    [
        (dict(viewpoint=V.T, kind=K.TEST_CASE), L.VERIFIES, False, True),  # test -> requirement
        (dict(viewpoint=V.T, kind=K.TEST_CASE), L.VERIFIES, True, True),  # stored the other way round
        (dict(viewpoint=V.L, kind=K.LOGICAL_BLOCK, status=S.VERIFIED), L.VALIDATES, True, True),  # verified, not a test
        (dict(viewpoint=V.L, kind=K.LOGICAL_BLOCK), L.VERIFIES, False, False),  # neither a test nor verified
        (dict(viewpoint=V.T, kind=K.TEST_CASE), L.ALLOCATES, True, False),  # not a verification link
    ],
)
def test_what_counts_as_verification_evidence(db, project, mk, mklink, other, link_type, req_is_source, counts):
    req, peer = mk("R-1"), mk("X-1", **other)
    mklink(req, peer, link_type) if req_is_source else mklink(peer, req, link_type)
    assert compute_quality(db, project.id)["verified_requirements"] == int(counts)


def test_averages_keep_one_decimal(db, project, mk, stations):
    for i, progress in enumerate((0, 0, 100)):
        mk(f"R-{i}", progress=progress, v_node_key="sw_req")
    q = compute_quality(db, project.id)
    assert q["progress"] == q["by_viewpoint"]["R"]["progress"] == q["by_domain"]["system"]["progress"] == 33.3
    assert _by_key(v_model_enriched(db, project.id))["sw_req"]["progress"] == 33.3


@pytest.mark.parametrize("gaps, score", [(1, 14), (5, 12)])  # 96 * .15 = 14.4; 80 * .15 = 12
def test_each_open_gap_costs_four_points_of_the_gap_component(db, project, gaps, score):
    for i in range(gaps):
        db.add(QualityFinding(project_id=project.id, rule="x", severity=FindingSeverity.GAP, title=f"g{i}"))
    db.flush()
    assert compute_quality(db, project.id)["score"] == score


def test_score_breakdown_by_viewpoint_and_domain(db, project, mk):
    mk("R-1", progress=40, domain=Domain.SOFTWARE)
    mk("T-1", viewpoint=V.T, kind=K.TEST_CASE, status=S.VERIFIED, progress=100)
    mk("T-2", viewpoint=V.T, kind=K.TEST_CASE, status=S.DRAFT, progress=0)
    q = compute_quality(db, project.id)
    assert q["by_viewpoint"]["T"] == {"count": 2, "progress": 50.0, "verified": 50.0}
    assert q["by_viewpoint"]["R"] == {"count": 1, "progress": 40.0, "verified": 0.0}
    assert q["by_domain"] == {
        "system": {"count": 2, "progress": 50.0, "verified": 50.0},
        "software": {"count": 1, "progress": 40.0, "verified": 0.0},
    }
    assert (q["tests"], q["tests_passed"]) == (2, 1)
    assert q["progress"] == pytest.approx(46.7)
    # The components are what the score weighs; the UI explains the score from them.
    assert q["components"] == {"coverage": 0.0, "progress": 46.7, "test_pass_rate": 50.0, "gap_health": 100}


def test_open_gaps_and_critical_lower_the_score(db, project, mk):
    for i in range(30):
        db.add(QualityFinding(project_id=project.id, rule="x", severity=FindingSeverity.GAP, title=f"g{i}"))
    db.add(QualityFinding(project_id=project.id, rule="x", severity=FindingSeverity.CRITICAL, title="c"))
    db.add(QualityFinding(project_id=project.id, rule="x", severity=FindingSeverity.WARNING, title="w"))
    db.add(QualityFinding(project_id=project.id, rule="x", severity=FindingSeverity.GAP, title="closed", status="closed"))
    mk("L-1", viewpoint=V.L, kind=K.LOGICAL_BLOCK, progress=98)
    db.flush()
    q = compute_quality(db, project.id)
    assert (q["open_gaps"], q["critical"]) == (31, 1)
    # Only progress counts: .25 * 98 = 24.5 -> 24. The gap component floors at exactly 0 (not negative, not more).
    assert q["score"] == 24


def test_configuration_scope_filters_artifacts_links_and_computes_findings(db, project, mk, mklink):
    req = mk("R-1", owner="ana", effectivity={"nav": ["lidar"]})
    mk("R-2", effectivity={"nav": ["cam"]})
    test = mk("T-CAM", viewpoint=V.T, kind=K.TEST_CASE, effectivity={"nav": ["cam"]})
    mklink(test, req, L.VERIFIES)  # crosses configurations: must be ignored for lidar

    q = compute_quality(db, project.id, selection={"nav": "lidar"}, config_id=uuid4(), config_name="Pro")
    assert (q["mode"], q["config_name"], q["requirements"], q["verified_requirements"]) == ("100", "Pro", 1, 0)
    assert q["config_id"] is not None
    assert q["open_gaps"] >= 1  # findings were computed on the fly for this scope
    assert db.query(QualityFinding).count() == 0  # ...and not persisted


# --- V-model station health -------------------------------------------------------


@pytest.fixture()
def stations(db, project):
    seed_v_model(db, project)
    db.flush()


def _by_key(rows):
    return {r["key"]: r for r in rows}


def test_v_model_station_statuses(db, project, mk, stations):
    mk("R-FAIL", v_node_key="system_req", status=S.FAILED, progress=90)
    mk("T-OK", viewpoint=V.T, kind=K.TEST_CASE, v_node_key="system_verification", status=S.VERIFIED, progress=100)
    mk("SW-1", v_node_key="sw_req", progress=50)
    mk("HW-1", v_node_key="hw_req", progress=10)
    mk("NO-STATION", v_node_key="", progress=100)
    gappy = mk("N-1", kind=K.STAKEHOLDER_NEED, v_node_key="stakeholder_req", progress=100, status=S.VERIFIED)
    for i in range(3):
        db.add(QualityFinding(project_id=project.id, artifact_id=gappy.id, rule="x", severity=FindingSeverity.GAP, title=f"{i}"))
    db.add(QualityFinding(project_id=project.id, artifact_id=None, rule="x", severity=FindingSeverity.GAP, title="project-level"))
    db.flush()

    rows = _by_key(v_model_enriched(db, project.id))
    assert (rows["system_req"]["status"], rows["system_req"]["failed"]) == ("failed", 1)
    sv = rows["system_verification"]
    assert (sv["status"], sv["coverage"], sv["progress"], sv["verified"], sv["artifact_count"]) == ("verified", 100.0, 100.0, 1, 1)
    assert rows["sw_req"]["status"] == "in_progress"
    assert rows["hw_req"]["status"] == "draft"
    assert (rows["stakeholder_req"]["status"], rows["stakeholder_req"]["gaps"]) == ("failed", 3)
    assert (rows["validation"]["artifact_count"], rows["validation"]["progress"], rows["validation"]["status"]) == (0, 0, "draft")
    assert [r["row"] for r in v_model_enriched(db, project.id)] == sorted(r["row"] for r in rows.values())


def test_v_model_in_configuration_uses_computed_findings(db, project, mk, stations):
    mk("R-1", v_node_key="system_req", effectivity={"nav": ["lidar"]})
    mk("R-2", v_node_key="system_req", effectivity={"nav": ["cam"]})
    rows = _by_key(v_model_enriched(db, project.id, {"nav": "lidar"}))
    assert rows["system_req"]["artifact_count"] == 1
    assert rows["system_req"]["gaps"] >= 1
    assert db.query(QualityFinding).count() == 0  # computed for the view, not saved


def test_v_model_station_thresholds(db, project, mk, stations):
    for i in range(5):  # 4 of 5 verified, average progress exactly 80
        mk(f"SW-{i}", v_node_key="sw_req", progress=80, status=S.VERIFIED if i else S.DRAFT)
    mk("HW-1", v_node_key="hw_req", progress=79, status=S.VERIFIED)  # fully covered, not far enough along
    mk("SYS-1", v_node_key="system_req", progress=40)
    rows = _by_key(v_model_enriched(db, project.id))
    assert (rows["sw_req"]["coverage"], rows["sw_req"]["progress"], rows["sw_req"]["status"]) == (80.0, 80.0, "verified")
    assert (rows["hw_req"]["coverage"], rows["hw_req"]["status"]) == (100.0, "in_progress")
    assert rows["system_req"]["status"] == "in_progress"


# --- missing links -------------------------------------------------------------------


def test_missing_links_rules(db, project, mk, mklink):
    mk("N-1", kind=K.STAKEHOLDER_NEED)
    full_feature = mk("CF-1", kind=K.CUSTOMER_FEATURE)
    mk("R-1")
    full_req = mk("R-2")
    fn = mk("F-1", viewpoint=V.F, kind=K.FUNCTION)
    block = mk("L-1", viewpoint=V.L, kind=K.LOGICAL_BLOCK)
    sw = mk("SW-1", viewpoint=V.P, kind=K.SW_COMPONENT)
    test = mk("T-1", viewpoint=V.T, kind=K.TEST_CASE)
    parent = mk("R-P")
    mk("R-P.1", parent_id=parent.id)

    mklink(full_feature, full_req, L.REFINES)
    mklink(test, full_feature, L.VALIDATES)
    mklink(full_req, fn, L.ALLOCATES)
    mklink(test, full_req, L.VERIFIES)
    mklink(block, sw, L.IMPLEMENTS)

    rows = {r["identifier"]: r["missing"] for r in missing_links(db, project.id)}
    assert rows.pop("N-1") == ["requirement refinement", "validation"]
    assert rows.pop("R-1") == ["architecture allocation", "verification"]
    assert rows.pop("F-1") == ["implementation"]
    assert rows.pop("R-P.1") == ["architecture allocation", "verification"]
    assert rows == {}  # CF-1, R-2, L-1, SW-1, T-1 complete; R-P is a parent and skipped


def test_missing_links_ignores_links_outside_configuration(db, project, mk, mklink):
    req = mk("R-1", effectivity={"nav": ["lidar"]})
    fn = mk("F-1", viewpoint=V.F, kind=K.FUNCTION, effectivity={"nav": ["cam"]})
    mklink(req, fn, L.ALLOCATES)
    rows = {r["identifier"]: r["missing"] for r in missing_links(db, project.id, {"nav": "lidar"})}
    assert rows == {"R-1": ["architecture allocation", "verification"]}


# --- finding rules ----------------------------------------------------------------------


def test_ownership_and_failed_verification_findings(db, project, mk):
    mk("R-1")  # requirement without owner
    mk("R-2", owner="ana")
    mk("F-1", viewpoint=V.F, kind=K.FUNCTION)  # no owner, but not a requirement kind
    mk("T-1", viewpoint=V.T, kind=K.TEST_CASE, status=S.FAILED, owner="qa")
    mk("T-2", viewpoint=V.T, kind=K.TEST_CASE, status=S.FAILED, owner="qa", description="Overcurrent at 2 A")
    arts = db.query(Artifact).filter_by(project_id=project.id).all()

    rows = collect_findings(db, project.id, arts, persist=False)
    owner_titles = [f.title for f in rows if f.rule == "ownership"]
    assert owner_titles == ["R-1 has no owner"]
    failed = {f.title: f for f in rows if f.rule == "verification.failed"}
    assert set(failed) == {"T-1 verification failed", "T-2 verification failed"}
    assert failed["T-1 verification failed"].severity == FindingSeverity.CRITICAL
    assert failed["T-1 verification failed"].detail == "A verification activity returned a fail verdict."
    assert failed["T-2 verification failed"].detail == "Overcurrent at 2 A"
    assert all(f.id and f.status == "open" for f in rows)


def test_coverage_findings_point_at_their_artifact(db, project, mk):
    a, b = mk("R-A"), mk("R-B")
    rows = [f for f in collect_findings(db, project.id, [a, b], persist=False) if f.rule == "traceability.coverage"]
    assert sorted((f.title.split()[0], f.artifact_id) for f in rows) == [("R-A", a.id), ("R-B", b.id)]


def test_schematic_finding_lists_the_first_eight_unmatched_parts(db, project, mk):
    parts = [{"reference": f"U{i}"} for i in range(1, 11)]
    mk("SCH-1", viewpoint=V.P, kind=K.KICAD_SCH, owner="hw", extra={"components": parts})
    db.add(BomItem(project_id=project.id, part_number="STM32", name="MCU"))
    db.flush()
    arts = db.query(Artifact).filter_by(project_id=project.id).all()
    (row,) = [f for f in collect_findings(db, project.id, arts, persist=False) if f.rule == "bom.schematic"]
    assert row.detail == "Unmatched: " + ", ".join(f"U{i}" for i in range(1, 9))


@pytest.mark.parametrize(
    "components, bom, expected",
    [
        ([{"value": "STM32"}, {"reference": "U2"}, {}], ["STM32"], "Unmatched: U2"),
        ([{"value": "STM32"}], ["STM32"], None),  # everything on the BOM
        ([{"value": "STM32"}], [], None),  # no BOM yet: nothing to compare
        ([], ["STM32"], None),  # schematic without components
    ],
)
def test_schematic_vs_bom_finding(db, project, mk, components, bom, expected):
    mk("SCH-1", viewpoint=V.P, kind=K.KICAD_SCH, owner="hw", extra={"components": components})
    for pn in bom:
        db.add(BomItem(project_id=project.id, part_number=pn, name=f"{pn} part"))
    db.flush()
    arts = db.query(Artifact).filter_by(project_id=project.id).all()
    rows = [f for f in collect_findings(db, project.id, arts, persist=False) if f.rule == "bom.schematic"]
    assert [f.detail for f in rows] == ([expected] if expected else [])


def test_rebuild_findings_replaces_persisted_rows(db, project, mk):
    r = mk("R-1")
    rebuild_findings(db, project.id)
    first = _rules(db.query(QualityFinding).all())
    assert "ownership" in first

    r.owner = "ana"
    rebuild_findings(db, project.id)
    assert "ownership" not in _rules(db.query(QualityFinding).all())


def test_findings_for_view_full_vs_configuration(db, project, mk):
    mk("R-1", effectivity={"nav": ["lidar"]})
    mk("R-2", effectivity={"nav": ["cam"]})
    full = findings_for_view(db, project.id, None)
    scoped = findings_for_view(db, project.id, {"nav": "cam"})
    assert any("R-1" in f.title for f in full) and any("R-2" in f.title for f in full)
    assert not any("R-1" in f.title for f in scoped) and any("R-2" in f.title for f in scoped)


def test_scoped_findings_skip_out_of_scope_ancestors_and_are_not_saved(db, project, mk):
    parent = mk("R-P", effectivity={"nav": ["cam"]})
    mk("R-C", parent_id=parent.id, effectivity={"nav": ["lidar"]})
    titles = " ".join(f.title for f in findings_for_view(db, project.id, {"nav": "lidar"}))
    assert "R-C" in titles and "R-P" not in titles
    assert db.query(QualityFinding).count() == 0
