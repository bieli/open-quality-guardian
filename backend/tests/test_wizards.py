"""Wizards: project bootstrap and the R / F / L / P / V creation flows."""

from __future__ import annotations

import pytest

from tests.api_helpers import MISSING, artifact, ok


def _wiz(client, base, name, **body):
    return client.post(f"{base}/wizards/{name}", json=body)


def _links(client, base):
    return sorted((l["source_identifier"], l["link_type"], l["target_identifier"]) for l in ok(client.get(f"{base}/traceability")))


# --- project wizard -----------------------------------------------------------------


def test_project_wizard_full_thread(client):
    p = ok(
        client.post(
            "/api/wizards/project",
            json={
                "name": " Lawn Bot ",
                "product_type": "  ",
                "owner": "ana",
                "first_feature": "Mows edges",
                "first_requirement": "Cut within 2 cm of walls",
                "first_function": "Follow boundary",
            },
        )
    )
    assert (p["name"], p["slug"], p["product_type"]) == ("Lawn Bot", "lawn-bot", "complex product")
    base = f"/api/projects/{p['id']}"
    arts = {a["identifier"]: a for a in ok(client.get(f"{base}/artifacts"))}
    assert set(arts) == {"CF-1", "SYS-1", "F-1"}
    assert {a["owner"] for a in arts.values()} == {"ana"}
    assert [l["title"] for l in arts["F-1"]["extra"]["lanes"]] == ["Sense", "Decide", "Act"]
    assert _links(client, base) == [("CF-1", "refines", "SYS-1"), ("SYS-1", "allocates", "F-1")]
    assert ok(client.get(f"{base}/v-model"))  # V-model seeded


@pytest.mark.parametrize(
    "extra, expected",
    [
        ({}, set()),
        ({"first_feature": "F"}, {"CF-1"}),
        ({"first_feature": "F", "first_requirement": "R"}, {"CF-1", "SYS-1"}),
        ({"first_requirement": "R", "first_function": "Fn"}, set()),  # nothing hangs without a feature
    ],
)
def test_project_wizard_partial_threads(client, extra, expected):
    p = ok(client.post("/api/wizards/project", json={"name": "Bot", "product_type": "AMR", **extra}))
    assert p["product_type"] == "AMR"
    got = {a["identifier"] for a in ok(client.get(f"/api/projects/{p['id']}/artifacts"))}
    assert got == expected


# --- requirement wizard ---------------------------------------------------------------


@pytest.mark.parametrize(
    "body, v_node, domain",
    [
        ({}, "system_req", "system"),  # schema default v_node_key
        ({"v_node_key": ""}, "system_req", "system"),
        ({"kind": "customer_feature", "v_node_key": ""}, "stakeholder_req", "system"),
        ({"kind": "stakeholder_need", "v_node_key": ""}, "stakeholder_req", "system"),
        ({"domain": "software", "v_node_key": ""}, "sw_req", "software"),
        ({"domain": "hardware", "v_node_key": ""}, "hw_req", "hardware"),
        ({"domain": "software", "v_node_key": "custom"}, "custom", "software"),
        ({"kind": "document", "domain": "hardware", "v_node_key": ""}, "system_req", "hardware"),  # no kind default
    ],
)
def test_requirement_wizard_v_node_defaults(client, base, body, v_node, domain):
    res = ok(_wiz(client, base, "requirement", identifier="R-1", title="Req", **body))
    art = res["created"][0]
    assert (art["v_node_key"], art["domain"], art["viewpoint"]) == (v_node, domain, "R")
    assert res["links"] == []


def test_requirement_wizard_refines_and_parent(client, base):
    need = artifact(client, base, "N-1", kind="stakeholder_need")
    res = ok(_wiz(client, base, "requirement", identifier="R-1", title="Req", refines_from_id=need["id"], parent_id=need["id"], status="approved", progress=30))
    art = res["created"][0]
    assert (art["parent_id"], art["status"], art["progress"]) == (need["id"], "approved", 30)
    assert [(l["source_identifier"], l["link_type"]) for l in res["links"]] == [("N-1", "refines")]


@pytest.mark.parametrize("field", ["kind", "domain", "status"])
def test_requirement_wizard_rejects_bad_enums(client, base, field):
    assert _wiz(client, base, "requirement", identifier="R", title="t", **{field: "nope"}).status_code == 400


# --- function / logical / physical ------------------------------------------------------


def test_function_wizard(client, base):
    req = artifact(client, base, "R-1")
    res = ok(_wiz(client, base, "function", identifier="F-1", title="Fn", lanes=["Sense & Plan", "!!!"], allocate_from_ids=[req["id"]]))
    fn = res["created"][0]
    assert [(l["id"], l["title"]) for l in fn["extra"]["lanes"]] == [("sense---plan", "Sense & Plan"), ("lane-1", "!!!")]
    assert (fn["viewpoint"], fn["kind"], fn["status"], fn["progress"]) == ("F", "function", "in_progress", 15)
    assert [(l["source_identifier"], l["link_type"]) for l in res["links"]] == [("R-1", "allocates")]


def test_function_wizard_default_lanes_and_without_diagram(client, base):
    default = ok(_wiz(client, base, "function", identifier="F-1", title="Fn", lanes=[]))["created"][0]
    assert [l["id"] for l in default["extra"]["lanes"]] == ["sense", "decide", "act"]
    plain = ok(_wiz(client, base, "function", identifier="F-2", title="Fn", with_diagram=False))["created"][0]
    assert plain["extra"] == {}


def test_logical_wizard(client, base):
    fn = artifact(client, base, "F-1", viewpoint="F", kind="function")
    res = ok(_wiz(client, base, "logical", identifier="L-1", title="Blk", v_node_key="", allocate_from_ids=[fn["id"]]))
    blk = res["created"][0]
    assert (blk["viewpoint"], blk["kind"], blk["v_node_key"]) == ("L", "logical_block", "system_architecture")
    assert len(res["links"]) == 1
    custom = ok(_wiz(client, base, "logical", identifier="L-2", title="Blk", v_node_key="sw_architecture"))["created"][0]
    assert custom["v_node_key"] == "sw_architecture"


@pytest.mark.parametrize(
    "body, v_node",
    [
        ({"domain": "software", "v_node_key": ""}, "sw_architecture"),
        ({"domain": "hardware", "kind": "hw_component", "v_node_key": ""}, "hw_architecture"),
        ({"domain": "mechanical", "kind": "cad", "v_node_key": ""}, "hw_architecture"),
        ({}, "sw_architecture"),  # schema default
    ],
)
def test_physical_wizard_v_node(client, base, body, v_node):
    art = ok(_wiz(client, base, "physical", identifier="P-1", title="Part", **body))["created"][0]
    assert (art["viewpoint"], art["v_node_key"]) == ("P", v_node)


def test_physical_wizard_implements_links_and_validation(client, base):
    blk = artifact(client, base, "L-1", viewpoint="L", kind="logical_block")
    res = ok(_wiz(client, base, "physical", identifier="SW-1", title="Planner", implement_from_ids=[blk["id"]]))
    assert [(l["source_identifier"], l["link_type"]) for l in res["links"]] == [("L-1", "implements")]
    assert _wiz(client, base, "physical", identifier="X", title="x", kind="nope").status_code == 400
    assert _wiz(client, base, "physical", identifier="X", title="x", domain="nope").status_code == 400


# --- verification wizard ------------------------------------------------------------------


@pytest.mark.parametrize(
    "body, status, progress, domain",
    [
        ({"verdict": "verified"}, "verified", 100, "system"),
        ({"verdict": "in_progress", "v_node_key": "sw_verification"}, "in_progress", 40, "software"),
        ({"verdict": "failed", "v_node_key": "hw_unit_verif"}, "failed", 10, "hardware"),
        ({"verdict": "verified", "progress": 55}, "verified", 55, "system"),
    ],
)
def test_verification_wizard_verdicts(client, base, body, status, progress, domain):
    art = ok(_wiz(client, base, "verification", identifier="T-1", title="Test", subjects=["bumper"], **body))["created"][0]
    assert (art["status"], art["progress"], art["domain"], art["viewpoint"]) == (status, progress, domain, "T")
    assert art["extra"] == {"subjects": ["bumper"]}


def test_verification_wizard_links(client, base):
    req = artifact(client, base, "R-1")
    need = artifact(client, base, "N-1", kind="stakeholder_need")
    res = ok(_wiz(client, base, "verification", identifier="T-1", title="Test", verifies_id=req["id"], validates_id=need["id"]))
    assert sorted((l["target_identifier"], l["link_type"]) for l in res["links"]) == [("N-1", "validates"), ("R-1", "verifies")]
    assert _wiz(client, base, "verification", identifier="T", title="t", verdict="maybe").status_code == 400
    assert _wiz(client, base, "verification", identifier="T", title="t", kind="nope").status_code == 400


# --- errors -----------------------------------------------------------------------------------


@pytest.mark.parametrize("name", ["requirement", "function", "logical", "physical", "verification"])
def test_wizards_on_unknown_project_are_404(client, name):
    r = _wiz(client, f"/api/projects/{MISSING}", name, identifier="X", title="x")
    assert r.status_code == 404


# Every field that creates a trace link, as (endpoint suffix, extra body, field, is_list).
LINK_FIELDS = [
    ("wizards/requirement", {}, "refines_from_id", False),
    ("wizards/function", {}, "allocate_from_ids", True),
    ("wizards/logical", {}, "allocate_from_ids", True),
    ("wizards/physical", {}, "implement_from_ids", True),
    ("wizards/verification", {}, "verifies_id", False),
    ("wizards/verification", {}, "validates_id", False),
    ("diagrams", {}, "allocate_from_ids", True),
]


@pytest.fixture()
def foreign_id(client):
    other = f"/api/projects/{ok(client.post('/api/projects', json={'name': 'O', 'with_v_model': False}))['id']}"
    return artifact(client, other, "R-X")["id"]


@pytest.mark.parametrize("path, extra, field, is_list", LINK_FIELDS, ids=[f"{p}:{f}" for p, _, f, _ in LINK_FIELDS])
@pytest.mark.parametrize("source", ["unknown", "other-project"])
def test_link_targets_must_belong_to_the_project(client, base, foreign_id, path, extra, field, is_list, source):
    """Regression for bugs #2 (unknown ids -> 500) and #3 (cross-project links accepted)."""
    own = artifact(client, base, "R-OWN")
    bad = MISSING if source == "unknown" else foreign_id
    body = {"identifier": "NEW-1", "title": "new", **extra, field: [own["id"], bad] if is_list else bad}

    r = client.post(f"{base}/{path}", json=body)

    assert r.status_code == 404, r.text
    assert [a["identifier"] for a in ok(client.get(f"{base}/artifacts"))] == ["R-OWN"]  # nothing half-created
    assert ok(client.get(f"{base}/traceability")) == []
