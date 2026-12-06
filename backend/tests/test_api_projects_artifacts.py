"""API: projects, artifacts, trace links, impact, import and bulk operations."""

from __future__ import annotations

from uuid import UUID

from app.models import BomItem, LinkType, TraceLink
from tests.api_helpers import MISSING, artifact, link, ok

# --- projects -----------------------------------------------------------------


def test_project_lifecycle(client):
    assert ok(client.get("/api/projects")) == []

    created = ok(client.post("/api/projects", json={"name": "  Rover X  ", "with_v_model": False}))
    assert created["name"] == "Rover X" and created["slug"] == "rover-x"
    pid = created["id"]

    listed = ok(client.get("/api/projects"))
    assert [p["id"] for p in listed] == [pid]
    assert {"score", "coverage"} <= listed[0]["quality"].keys()

    patched = ok(client.patch(f"/api/projects/{pid}", json={"description": "AMR"}))
    assert patched["description"] == "AMR" and patched["name"] == "Rover X"
    assert ok(client.get(f"/api/projects/{pid}"))["description"] == "AMR"

    ok(client.delete(f"/api/projects/{pid}"), 204)
    assert client.get(f"/api/projects/{pid}").status_code == 404


def test_project_slugs_are_unique_and_explicit_slug_is_respected(client):
    a = ok(client.post("/api/projects", json={"name": "Robot", "with_v_model": False}))
    b = ok(client.post("/api/projects", json={"name": "Robot", "with_v_model": False}))
    c = ok(client.post("/api/projects", json={"name": "Whatever", "slug": "custom", "with_v_model": False}))
    assert (a["slug"], b["slug"], c["slug"]) == ("robot", "robot-2", "custom")


def test_project_with_v_model_seeds_stations(client):
    pid = ok(client.post("/api/projects", json={"name": "V"}))["id"]
    stations = ok(client.get(f"/api/projects/{pid}/v-model"))
    keys = {s["key"] for s in stations}
    assert {"stakeholder_req", "validation", "system_req", "system_verification"} <= keys


def test_unknown_project_is_404_everywhere(client):
    base = f"/api/projects/{MISSING}"
    for path in ["", "/artifacts", "/quality", "/findings", "/traceability", "/trace-matrix", "/diagrams", "/bom", "/tests", "/report", "/v-model", "/config-dictionary", "/variants", "/configurations", "/config-rules", "/search?q=x"]:
        assert client.get(base + path).status_code == 404, path
    assert client.patch(base, json={"name": "x"}).status_code == 404
    assert client.delete(base).status_code == 404


# --- artifacts ----------------------------------------------------------------


def test_artifact_crud(client, base):
    req = artifact(client, base, "R-1", description="Detect cliffs", owner="ana")
    assert (req["viewpoint"], req["kind"], req["status"], req["progress"]) == ("R", "requirement", "draft", 10)

    upd = ok(client.patch(f"{base}/artifacts/{req['id']}", json={"status": "approved", "progress": 250, "title": "Cliffs", "extra": {"a": 1}, "effectivity": {"nav": ["lidar"]}, "owner": None}))
    assert upd["status"] == "approved" and upd["progress"] == 100 and upd["title"] == "Cliffs"
    assert upd["extra"] == {"a": 1} and upd["effectivity"] == {"nav": ["lidar"]}
    assert upd["owner"] == "ana"  # None values are ignored

    ok(client.delete(f"{base}/artifacts/{req['id']}"), 204)
    assert client.delete(f"{base}/artifacts/{req['id']}").status_code == 404


def test_artifact_invalid_enum_is_400(client, base):
    r = client.post(f"{base}/artifacts", json={"identifier": "X", "title": "x", "kind": "spaceship"})
    assert r.status_code == 400 and "Invalid kind" in r.json()["detail"]
    req = artifact(client, base, "R-1")
    assert client.patch(f"{base}/artifacts/{req['id']}", json={"status": "done"}).status_code == 400


def test_artifact_with_unknown_parent_is_404(client, base):
    r = client.post(f"{base}/artifacts", json={"identifier": "C", "title": "c", "parent_id": MISSING})
    assert r.status_code == 404


def test_artifact_from_other_project_is_404(client, base):
    other = ok(client.post("/api/projects", json={"name": "Other", "with_v_model": False}))
    foreign = artifact(client, f"/api/projects/{other['id']}", "R-9")
    assert client.patch(f"{base}/artifacts/{foreign['id']}", json={"title": "x"}).status_code == 404


def test_delete_artifact_cascades_children_links_and_unlinks_bom(client, base, db):
    parent = artifact(client, base, "R-1")
    child = artifact(client, base, "R-1.1", parent_id=parent["id"])
    fn = artifact(client, base, "F-1", viewpoint="F", kind="function")
    link(client, base, child, fn)
    bom = ok(client.post(f"{base}/bom", json={"part_number": "P-1", "name": "Bumper", "linked_artifact_id": parent["id"]}))

    ok(client.delete(f"{base}/artifacts/{parent['id']}"), 204)

    ids = {a["id"] for a in ok(client.get(f"{base}/artifacts"))}
    assert ids == {fn["id"]}
    assert db.query(TraceLink).count() == 0
    assert db.get(BomItem, UUID(bom["id"])).linked_artifact_id is None


def test_list_artifacts_filters_and_pagination(client, base):
    artifact(client, base, "R-1", title="Cliff sensing", owner="ana")
    artifact(client, base, "R-2", title="Battery", description="cliff margin")
    artifact(client, base, "F-1", viewpoint="F", kind="function", title="Navigate")
    artifact(client, base, "T-1", viewpoint="T", kind="test_case", title="Drop test", owner="bob")

    def ids(query=""):
        return [a["identifier"] for a in ok(client.get(f"{base}/artifacts{query}"))]

    assert ids() == ["F-1", "R-1", "R-2", "T-1"]
    assert ids("?viewpoint=R") == ["R-1", "R-2"]
    assert ids("?kind=function") == ["F-1"]
    assert ids("?kind=function,test_case") == ["F-1", "T-1"]
    assert ids("?kind=,%20,") == ["F-1", "R-1", "R-2", "T-1"]  # only separators: no filter
    assert ids("?q=CLIFF") == ["R-1", "R-2"]  # title + description, case-insensitive
    assert ids("?q=bob") == ["T-1"]  # owner
    assert ids("?offset=1&limit=2") == ["R-1", "R-2"]
    assert ids("?limit=-5") == []


def test_list_artifacts_in_configuration_keeps_ancestors(client, base):
    parent = artifact(client, base, "R-1")
    artifact(client, base, "R-1.1", parent_id=parent["id"], effectivity={"nav": ["lidar"]})
    artifact(client, base, "R-2", effectivity={"nav": ["camera"]})
    cfg = ok(client.post(f"{base}/configurations", json={"key": "pro", "name": "Pro", "selection": {"nav": "lidar"}}))
    got = [a["identifier"] for a in ok(client.get(f"{base}/artifacts?config_id={cfg['id']}"))]
    assert got == ["R-1", "R-1.1"]


# --- trace links ----------------------------------------------------------------


def test_trace_link_crud(client, base):
    req = artifact(client, base, "R-1", title="Need")
    fn = artifact(client, base, "F-1", viewpoint="F", kind="function", title="Func")
    created = link(client, base, req, fn, "satisfies")
    assert created["source_identifier"] == "R-1" and created["target_title"] == "Func"
    assert link(client, base, req, fn, "satisfies")["id"] == created["id"]  # idempotent

    rows = ok(client.get(f"{base}/traceability"))
    assert [(r["source_identifier"], r["target_identifier"], r["link_type"]) for r in rows] == [("R-1", "F-1", "satisfies")]

    ok(client.delete(f"{base}/traceability/{created['id']}"), 204)
    assert client.delete(f"{base}/traceability/{created['id']}").status_code == 404


def test_trace_link_validation(client, base):
    req = artifact(client, base, "R-1")
    assert client.post(f"{base}/traceability", json={"source_id": req["id"], "target_id": req["id"]}).status_code == 400
    assert client.post(f"{base}/traceability", json={"source_id": req["id"], "target_id": MISSING}).status_code == 404
    fn = artifact(client, base, "F-1", viewpoint="F", kind="function")
    bad = client.post(f"{base}/traceability", json={"source_id": req["id"], "target_id": fn["id"], "link_type": "loves"})
    assert bad.status_code == 400


def test_link_of_other_project_cannot_be_deleted(client, base):
    other = f"/api/projects/{ok(client.post('/api/projects', json={'name': 'O', 'with_v_model': False}))['id']}"
    a, b = artifact(client, other, "A"), artifact(client, other, "B")
    foreign = link(client, other, a, b)
    assert client.delete(f"{base}/traceability/{foreign['id']}").status_code == 404


def test_traceability_in_configuration_hides_links_to_excluded_artifacts(client, base):
    req = artifact(client, base, "R-1")
    lidar = artifact(client, base, "F-LIDAR", viewpoint="F", kind="function", effectivity={"nav": ["lidar"]})
    cam = artifact(client, base, "F-CAM", viewpoint="F", kind="function", effectivity={"nav": ["camera"]})
    link(client, base, req, lidar)
    link(client, base, req, cam)
    cfg = ok(client.post(f"{base}/configurations", json={"key": "c", "name": "C", "selection": {"nav": "camera"}}))
    rows = ok(client.get(f"{base}/traceability?config_id={cfg['id']}"))
    assert [r["target_identifier"] for r in rows] == ["F-CAM"]
    assert len(ok(client.get(f"{base}/traceability"))) == 2


def test_trace_matrix(client, base):
    r1 = artifact(client, base, "R-1")
    artifact(client, base, "R-2", kind="customer_feature")
    fn = artifact(client, base, "F-1", viewpoint="F", kind="function")
    artifact(client, base, "L-1", viewpoint="L", kind="logical_block")
    link(client, base, r1, fn)
    m = ok(client.get(f"{base}/trace-matrix"))
    assert sorted(f["identifier"] for f in m["functions"]) == ["F-1", "L-1"]
    rows = {r["identifier"]: r for r in m["rows"]}
    assert [x["identifier"] for x in rows["R-1"]["linked"]] == ["F-1"] and rows["R-1"]["missing"] == 0
    assert rows["R-2"]["linked"] == [] and rows["R-2"]["missing"] == 1


# --- impact -----------------------------------------------------------------------


def test_impact_preview_buckets(client, base):
    need = artifact(client, base, "N-1", kind="stakeholder_need")
    req = artifact(client, base, "R-1")
    fn = artifact(client, base, "F-1", viewpoint="F", kind="function")
    test = artifact(client, base, "T-1", viewpoint="T", kind="test_case")
    spec = artifact(client, base, "TS-1", viewpoint="R", kind="test_spec")
    unrelated = artifact(client, base, "X-1")
    link(client, base, need, req, "refines")  # upstream
    link(client, base, req, fn, "allocates")  # downstream
    link(client, base, req, fn, "traces")  # same neighbour twice -> listed once
    link(client, base, test, req, "verifies")  # test via viewpoint T
    link(client, base, req, spec, "traces")  # test via kind test_spec
    link(client, base, unrelated, need, "traces")  # does not touch R-1
    ok(client.post(f"{base}/bom", json={"part_number": "P-1", "name": "Sensor", "linked_artifact_id": req["id"]}))

    imp = ok(client.get(f"{base}/impact/{req['id']}"))
    assert imp["artifact"]["identifier"] == "R-1"
    assert [r["identifier"] for r in imp["upstream"]] == ["N-1"]
    assert [r["identifier"] for r in imp["downstream"]] == ["F-1"]
    assert sorted(r["identifier"] for r in imp["tests"]) == ["T-1", "TS-1"]
    assert [b["part_number"] for b in imp["bom"]] == ["P-1"]
    assert imp["counts"] == {"upstream": 1, "downstream": 1, "tests": 2, "bom": 1}


def test_impact_ignores_legacy_cross_project_links(client, base, db, project):
    """Links created before the bug #3 fix may point into another project; the preview must not leak or crash."""
    other = f"/api/projects/{ok(client.post('/api/projects', json={'name': 'O', 'with_v_model': False}))['id']}"
    req = artifact(client, base, "R-1")
    foreign = artifact(client, other, "R-X")
    db.add(TraceLink(project_id=project.id, source_id=UUID(req["id"]), target_id=UUID(foreign["id"]), link_type=LinkType.TRACES))
    db.commit()

    imp = ok(client.get(f"{base}/impact/{req['id']}"))
    assert imp["downstream"] == [] and imp["counts"]["downstream"] == 0


def test_impact_unknown_artifact_is_404(client, base):
    assert client.get(f"{base}/impact/{MISSING}").status_code == 404


# --- import & bulk ------------------------------------------------------------------


def test_import_requirements_creates_and_updates(client, base):
    artifact(client, base, "R-1", title="old", owner="x")
    body = {
        "rows": [
            {"identifier": " R-1 ", "title": "  new title ", "description": "d", "owner": "ana"},
            {"identifier": "R-2", "title": "fresh", "kind": "customer_feature", "domain": "software", "v_node_key": ""},
        ]
    }
    res = ok(client.post(f"{base}/import/requirements", json=body))
    assert res["created"] == 2
    by_id = {a["identifier"]: a for a in ok(client.get(f"{base}/artifacts"))}
    assert (by_id["R-1"]["title"], by_id["R-1"]["owner"], by_id["R-1"]["description"]) == ("new title", "ana", "d")
    assert (by_id["R-2"]["kind"], by_id["R-2"]["domain"], by_id["R-2"]["v_node_key"]) == ("customer_feature", "software", "system_req")


def test_import_requirements_rejects_bad_kind(client, base):
    r = client.post(f"{base}/import/requirements", json={"rows": [{"identifier": "R", "title": "t", "kind": "nope"}]})
    assert r.status_code == 400


def test_bulk_status(client, base):
    a, b = artifact(client, base, "R-1"), artifact(client, base, "R-2")
    res = ok(client.post(f"{base}/bulk/status", json={"artifact_ids": [a["id"], b["id"]], "status": "approved", "progress": 140}))
    assert res == {"updated": 2}
    rows = ok(client.get(f"{base}/artifacts"))
    assert {(r["status"], r["progress"]) for r in rows} == {("approved", 100)}

    ok(client.post(f"{base}/bulk/status", json={"artifact_ids": [a["id"]], "status": "in_review"}))
    a_now = next(r for r in ok(client.get(f"{base}/artifacts")) if r["id"] == a["id"])
    assert (a_now["status"], a_now["progress"]) == ("in_review", 100)  # progress untouched when omitted

    assert client.post(f"{base}/bulk/status", json={"artifact_ids": [a["id"]], "status": "nope"}).status_code == 400
    assert client.post(f"{base}/bulk/status", json={"artifact_ids": [MISSING], "status": "draft"}).status_code == 404


def test_bulk_links(client, base):
    r1, r2 = artifact(client, base, "R-1"), artifact(client, base, "R-2")
    fn = artifact(client, base, "F-1", viewpoint="F", kind="function")
    res = ok(client.post(f"{base}/bulk/links", json={"source_ids": [r1["id"], r2["id"]], "target_id": fn["id"], "link_type": "allocates"}))
    assert res["created"] == 2 and {l["source_identifier"] for l in res["links"]} == {"R-1", "R-2"}
    assert client.post(f"{base}/bulk/links", json={"source_ids": [r1["id"]], "target_id": MISSING}).status_code == 404
    assert client.post(f"{base}/bulk/links", json={"source_ids": [r1["id"]], "target_id": fn["id"], "link_type": "x"}).status_code == 400


def test_delete_populated_project(client, db):
    """With foreign keys enforced (as on PostgreSQL), deleting a project with a full thread must work."""
    pid = ok(client.post("/api/projects", json={"name": "Full"}))["id"]
    base = f"/api/projects/{pid}"
    parent = artifact(client, base, "R-1")
    child = artifact(client, base, "R-1.1", parent_id=parent["id"])
    fn = artifact(client, base, "F-1", viewpoint="F", kind="function")
    link(client, base, child, fn)
    ok(client.post(f"{base}/bom", json={"part_number": "P-1", "name": "x", "linked_artifact_id": fn["id"]}))
    ok(client.post(f"{base}/variants", json={"key": "nav", "name": "Nav", "values": [{"key": "a", "name": "A"}]}))
    ok(client.post(f"{base}/configurations", json={"key": "c", "name": "C"}))
    ok(client.post(f"{base}/config-rules", json={"name": "r"}))
    ok(client.get(f"{base}/findings"))  # persists findings that reference artifacts

    ok(client.delete(base), 204)
    assert client.get(base).status_code == 404
