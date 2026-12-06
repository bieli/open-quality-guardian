"""API: quality, findings, v-model, diagrams CRUD, BOM, tests, report (+ Markdown) and search."""

from __future__ import annotations

from tests.api_helpers import MISSING, artifact, configuration, link, ok

DIAGRAM = {
    "identifier": "F-NAV",
    "title": "Navigate",
    "lanes": [{"id": "main", "title": "Main"}],
    "nodes": [{"id": "s", "kind": "start", "lane": "main"}, {"id": "e", "kind": "end", "lane": "main"}],
    "edges": [{"from": "s", "to": "e"}],
    "notes": [{"label": "ref"}],
}


# --- quality / findings / v-model -------------------------------------------------


def test_quality_and_findings_full_product(client, base):
    artifact(client, base, "R-1")  # no owner, no links -> findings
    q = ok(client.get(f"{base}/quality"))
    assert q["mode"] == "150" and q["requirements"] == 1 and q["config_id"] is None
    findings = ok(client.get(f"{base}/findings"))
    assert findings and all(f["status"] == "open" for f in findings)
    assert any("R-1" in f["title"] for f in findings)


def test_quality_and_findings_in_configuration(client, base):
    artifact(client, base, "R-1", effectivity={"nav": ["lidar"]})
    artifact(client, base, "R-2", effectivity={"nav": ["cam"]})
    cfg = configuration(client, base, "pro", {"nav": "lidar"})
    q = ok(client.get(f"{base}/quality?config_id={cfg['id']}"))
    assert q["requirements"] == 1 and q["config_id"] == cfg["id"] and q["config_name"] == "Pro"
    titles = " ".join(f["title"] for f in ok(client.get(f"{base}/findings?config_id={cfg['id']}")))
    assert "R-1" in titles and "R-2" not in titles


def test_v_model_in_configuration(client):
    pid = ok(client.post("/api/projects", json={"name": "V"}))["id"]
    base = f"/api/projects/{pid}"
    cfg = configuration(client, base, "pro", {})
    assert ok(client.get(f"{base}/v-model?config_id={cfg['id']}"))


# --- diagrams CRUD ---------------------------------------------------------------------


def test_diagram_crud(client, base):
    req = artifact(client, base, "R-1")
    d = ok(client.post(f"{base}/diagrams", json={**DIAGRAM, "allocate_from_ids": [req["id"]]}))
    assert d["identifier"] == "F-NAV" and d["edges"] == [{"from": "s", "to": "e"}]

    trace = ok(client.get(f"{base}/traceability"))
    assert [(t["source_identifier"], t["link_type"]) for t in trace] == [("R-1", "allocates")]

    got = ok(client.get(f"{base}/diagrams/{d['id']}"))
    assert got["notes"] == [{"label": "ref"}]

    upd = ok(client.put(f"{base}/diagrams/{d['id']}", json={**DIAGRAM, "title": "Navigate v2", "edges": []}))
    assert upd["title"] == "Navigate v2" and upd["edges"] == []

    # A function artifact without lanes/nodes is not listed as a diagram.
    artifact(client, base, "F-PLAIN", viewpoint="F", kind="function")
    assert [x["identifier"] for x in ok(client.get(f"{base}/diagrams"))] == ["F-NAV"]


def test_diagram_not_found(client, base):
    assert client.get(f"{base}/diagrams/{MISSING}").status_code == 404
    assert client.put(f"{base}/diagrams/{MISSING}", json=DIAGRAM).status_code == 404


def test_diagrams_filtered_by_configuration(client, base):
    ok(client.post(f"{base}/diagrams", json=DIAGRAM))
    d2 = ok(client.post(f"{base}/diagrams", json={**DIAGRAM, "identifier": "F-LIDAR"}))
    ok(client.patch(f"{base}/artifacts/{d2['id']}", json={"effectivity": {"nav": ["lidar"]}}))
    cfg = configuration(client, base, "home", {"nav": "cam"})
    assert [x["identifier"] for x in ok(client.get(f"{base}/diagrams?config_id={cfg['id']}"))] == ["F-NAV"]


# --- BOM & tests -------------------------------------------------------------------------


def test_bom_crud(client, base):
    item = ok(client.post(f"{base}/bom", json={"part_number": "P-2", "name": "Wheel", "qty": 2, "category": "mechanical"}))
    ok(client.post(f"{base}/bom", json={"part_number": "P-1", "name": "MCU"}))
    assert [b["part_number"] for b in ok(client.get(f"{base}/bom"))] == ["P-1", "P-2"]  # category, part number

    upd = ok(client.patch(f"{base}/bom/{item['id']}", json={"qty": 4, "supplier": "ACME"}))
    assert (upd["qty"], upd["supplier"], upd["name"]) == (4, "ACME", "Wheel")

    ok(client.delete(f"{base}/bom/{item['id']}"), 204)
    assert client.delete(f"{base}/bom/{item['id']}").status_code == 404
    assert client.patch(f"{base}/bom/{item['id']}", json={"qty": 1}).status_code == 404


def test_bom_in_configuration(client, base):
    ok(client.post(f"{base}/bom", json={"part_number": "P-L", "name": "LiDAR", "effectivity": {"nav": ["lidar"]}}))
    ok(client.post(f"{base}/bom", json={"part_number": "P-C", "name": "Common"}))
    cfg = configuration(client, base, "home", {"nav": "cam"})
    assert [b["part_number"] for b in ok(client.get(f"{base}/bom?config_id={cfg['id']}"))] == ["P-C"]


def test_tests_endpoint_lists_viewpoint_t(client, base):
    artifact(client, base, "T-2", viewpoint="T", kind="test_case")
    artifact(client, base, "T-1", viewpoint="T", kind="test_spec")
    artifact(client, base, "R-1")
    assert [t["identifier"] for t in ok(client.get(f"{base}/tests"))] == ["T-1", "T-2"]


# --- report ------------------------------------------------------------------------------


def test_report_with_v_model_names_weakest_stations(client):
    pid = ok(client.post("/api/projects", json={"name": "Rover"}))["id"]
    base = f"/api/projects/{pid}"
    artifact(client, base, "R-1")
    rep = ok(client.get(f"{base}/report"))
    assert rep["project"]["name"] == "Rover"
    assert "across the 150% product definition" in rep["narrative"]
    assert "Weakest V-model stations:" in rep["narrative"]
    assert rep["missing_links"] and rep["findings"]


def test_report_without_v_model_and_in_configuration(client, base):
    cfg = configuration(client, base, "home", {})
    rep = ok(client.get(f"{base}/report?config_id={cfg['id']}"))
    assert " for Home" in rep["narrative"] and "Weakest" not in rep["narrative"]
    assert rep["v_model"] == []


def test_report_markdown_empty_project(client, base):
    r = client.get(f"{base}/report.md")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/markdown")
    body = r.text
    assert body.startswith("# Quality report — Robot vacuum")
    assert "## Missing links\n- None" in body and "## Findings\n- None" in body


def test_report_markdown_lists_gaps_findings_and_stations(client):
    pid = ok(client.post("/api/projects", json={"name": "Rover"}))["id"]
    base = f"/api/projects/{pid}"
    artifact(client, base, "R-1", title="Cliff")
    body = client.get(f"{base}/report.md").text
    assert "- `R-1` Cliff:" in body
    assert "- **" in body  # at least one finding line
    assert "## V-model stations\n- " in body


# --- global search ---------------------------------------------------------------------------


def test_search_blank_query_short_circuits(client, base):
    assert ok(client.get(f"{base}/search?q=%20%20")) == {"query": "  ", "artifacts": [], "bom": [], "findings": []}


def test_search_artifacts_bom_and_findings(client, base):
    artifact(client, base, "R-CLIFF", title="Cliff detection")
    artifact(client, base, "R-OTHER", title="Battery")
    ok(client.post(f"{base}/bom", json={"part_number": "CLIFF-IR", "name": "IR sensor"}))
    res = ok(client.get(f"{base}/search?q=cliff"))
    assert res["query"] == "cliff"
    assert [a["identifier"] for a in res["artifacts"]] == ["R-CLIFF"]
    assert [b["part_number"] for b in res["bom"]] == ["CLIFF-IR"]
    assert res["findings"] and all("CLIFF" in (f["title"] + f["detail"]).upper() for f in res["findings"])


def test_search_respects_limit_and_configuration(client, base):
    for i in range(3):
        artifact(client, base, f"R-{i}", title="match", effectivity={"nav": ["lidar"]} if i == 2 else {})
    assert len(ok(client.get(f"{base}/search?q=match&limit=2"))["artifacts"]) == 2
    cfg = configuration(client, base, "home", {"nav": "cam"})
    got = ok(client.get(f"{base}/search?q=match&config_id={cfg['id']}"))
    assert [a["identifier"] for a in got["artifacts"]] == ["R-0", "R-1"]


def test_report_counts_linked_requirement_as_covered(client, base):
    req = artifact(client, base, "R-1", owner="ana")
    test = artifact(client, base, "T-1", viewpoint="T", kind="test_case", status="verified")
    link(client, base, test, req, "verifies")
    q = ok(client.get(f"{base}/quality"))
    assert q["verified_requirements"] == 1 and q["coverage"] == 100
