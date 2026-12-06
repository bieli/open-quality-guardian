"""HTTP-level tests for the diagram analyze / generate endpoints and quality wiring."""

from __future__ import annotations

from app.models import Artifact, ArtifactKind, QualityFinding, Viewpoint
from app.services.quality import collect_findings


def _url(project, art, suffix):
    return f"/api/projects/{project.id}/diagrams/{art.id}/{suffix}"


def _requirement(db, project):
    row = Artifact(
        project_id=project.id,
        identifier="R-1",
        title="req",
        viewpoint=Viewpoint.R,
        kind=ArtifactKind.REQUIREMENT,
        extra={},
    )
    db.add(row)
    db.flush()
    return row


def test_analyze_endpoint(client, project, make_function):
    fn = make_function()
    r = client.post(_url(project, fn, "analyze"), json={"selected_step_ids": ["calc"]})
    assert r.status_code == 200
    body = r.json()
    assert body["decision_count"] == 1
    assert [s["id"] for s in body["steps"] if s["selected"]] == ["calc"]


def test_analyze_endpoint_without_body(client, project, make_function):
    r = client.post(_url(project, make_function(), "analyze"))
    assert r.status_code == 200 and r.json()["node_count"] == 6


def test_endpoints_reject_non_function_artifacts(client, db, project):
    req = _requirement(db, project)
    assert client.post(_url(project, req, "analyze")).status_code == 400
    r = client.post(_url(project, req, "generate-verifications"), json={"mode": "branches"})
    assert r.status_code == 400


def test_generate_endpoint_creates_tests_and_findings(client, db, project, make_function):
    fn = make_function()
    r = client.post(_url(project, fn, "generate-verifications"), json={"mode": "conditions"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["mode"] == "conditions"
    assert body["counts"]["created"] == len(body["created"]) == body["counts"]["obligations"]
    assert all(a["kind"] == "test_case" for a in body["created"])

    r2 = client.post(_url(project, fn, "generate-verifications"), json={"mode": "conditions"})
    assert r2.json()["counts"]["created"] == 0
    assert r2.json()["counts"]["updated"] == body["counts"]["created"]


def test_generate_endpoint_invalid_mode_is_400(client, project, make_function):
    r = client.post(_url(project, make_function(), "generate-verifications"), json={"mode": "mcdc"})
    assert r.status_code == 400 and "Invalid mode" in r.json()["detail"]


def test_quality_findings_include_diagram_gaps(db, project, make_function):
    broken = make_function(
        extra={
            "nodes": [{"id": "s", "kind": "start"}, {"id": "d", "kind": "decision", "label": "ok?"}],
            "edges": [{"from": "s", "to": "d"}, {"from": "d", "to": "s"}],
        },
        identifier="F-BROKEN",
    )
    make_function(extra={}, identifier="F-EMPTY")  # no lanes/nodes: skipped entirely
    artifacts = db.query(Artifact).filter(Artifact.project_id == project.id).all()

    rows = collect_findings(db, project.id, artifacts, persist=False)
    diagram_rows = [f for f in rows if f.rule.startswith("diagram.")]
    assert {f.rule for f in diagram_rows} >= {"diagram.decision_incomplete", "diagram.no_end"}
    assert all(f.artifact_id == broken.id for f in diagram_rows)
    assert db.query(QualityFinding).count() == 0  # persist=False


def test_unknown_gap_severity_falls_back_to_gap(db, project, make_function, monkeypatch):
    fn = make_function()
    from app.services import diagram_verify

    monkeypatch.setattr(
        diagram_verify,
        "diagram_coverage_gaps",
        lambda *_: [{"rule": "diagram.custom", "severity": "bogus", "title": "t"}],
    )
    rows = collect_findings(db, project.id, [fn], persist=False)
    custom = next(f for f in rows if f.rule == "diagram.custom")
    assert custom.severity.value == "gap" and custom.detail == "" and custom.artifact_id == fn.id
