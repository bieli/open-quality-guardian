"""API: configuration dictionary — variants, values, named configurations, rules, validate, compare."""

from __future__ import annotations

import pytest

from app.models import ConfigRule
from tests.api_helpers import MISSING, artifact, configuration, ok


@pytest.fixture()
def other(client):
    return f"/api/projects/{ok(client.post('/api/projects', json={'name': 'Other', 'with_v_model': False}))['id']}"


# --- variants & values ----------------------------------------------------------


def test_variant_crud_with_values(client, base):
    v = ok(
        client.post(
            f"{base}/variants",
            json={
                "key": " nav ",
                "name": " Navigation ",
                "values": [{"key": "lidar", "name": "LiDAR"}, {"key": "cam", "name": "Camera", "sort_order": 7}],
            },
        )
    )
    assert (v["key"], v["name"]) == ("nav", "Navigation")
    assert [(x["key"], x["sort_order"]) for x in v["values"]] == [("lidar", 0), ("cam", 7)]

    upd = ok(client.patch(f"{base}/variants/{v['id']}", json={"name": "  Nav  ", "sort_order": 3}))
    assert (upd["name"], upd["sort_order"]) == ("Nav", 3)

    listed = ok(client.get(f"{base}/variants"))
    assert [x["key"] for x in listed] == ["nav"]

    ok(client.delete(f"{base}/variants/{v['id']}"), 204)
    assert ok(client.get(f"{base}/variants")) == []


def test_variant_value_index_used_when_sort_order_is_zero(client, base):
    v = ok(client.post(f"{base}/variants", json={"key": "k", "name": "K", "values": [{"key": "a", "name": "A"}, {"key": "b", "name": "B"}]}))
    assert [x["sort_order"] for x in v["values"]] == [0, 1]


def test_variant_value_crud(client, base):
    v = ok(client.post(f"{base}/variants", json={"key": "nav", "name": "Nav"}))
    val = ok(client.post(f"{base}/variants/{v['id']}/values", json={"key": " lidar ", "name": " LiDAR ", "sort_order": 2}))
    assert (val["key"], val["name"], val["sort_order"]) == ("lidar", "LiDAR", 2)

    upd = ok(client.patch(f"{base}/variant-values/{val['id']}", json={"name": " Laser ", "sort_order": 5}))
    assert (upd["name"], upd["sort_order"]) == ("Laser", 5)

    ok(client.delete(f"{base}/variant-values/{val['id']}"), 204)
    assert client.delete(f"{base}/variant-values/{val['id']}").status_code == 404
    assert client.patch(f"{base}/variant-values/{val['id']}", json={"name": "x"}).status_code == 404


def test_variants_of_other_projects_are_404(client, base, other):
    v = ok(client.post(f"{other}/variants", json={"key": "nav", "name": "Nav", "values": [{"key": "a", "name": "A"}]}))
    val_id = v["values"][0]["id"]
    assert client.patch(f"{base}/variants/{v['id']}", json={"name": "x"}).status_code == 404
    assert client.delete(f"{base}/variants/{v['id']}").status_code == 404
    assert client.post(f"{base}/variants/{v['id']}/values", json={"key": "b", "name": "B"}).status_code == 404
    assert client.patch(f"{base}/variant-values/{val_id}", json={"name": "x"}).status_code == 404
    assert client.delete(f"{base}/variant-values/{val_id}").status_code == 404
    assert client.patch(f"{base}/variants/{MISSING}", json={"name": "x"}).status_code == 404


# --- duplicate keys: every unique constraint answers 409, never 500 -------------------------


def _dictionary(client, base):
    """Two of everything, so any key can be renamed onto an existing one."""
    nav = ok(client.post(f"{base}/variants", json={"key": "nav", "name": "Nav", "values": [{"key": "ir", "name": "IR"}, {"key": "lidar", "name": "LiDAR"}]}))
    ok(client.post(f"{base}/variants", json={"key": "sku", "name": "SKU"}))
    home = ok(client.post(f"{base}/configurations", json={"key": "home", "name": "Home", "selection": {}}))
    ok(client.post(f"{base}/configurations", json={"key": "pro", "name": "Pro", "selection": {}}))
    return {"nav": nav["id"], "ir": nav["values"][0]["id"], "home": home["id"]}


DUPLICATES = [
    ("create variant", "post", "/variants", {"key": " nav ", "name": "Nav again"}, "Variant key 'nav'"),
    ("rename variant", "patch", "/variants/{nav}", {"key": "sku"}, "Variant key 'sku'"),
    ("create value", "post", "/variants/{nav}/values", {"key": "lidar ", "name": "L"}, "Value key 'lidar'"),
    ("rename value", "patch", "/variant-values/{ir}", {"key": "lidar"}, "Value key 'lidar'"),
    ("create configuration", "post", "/configurations", {"key": "home", "name": "H", "selection": {}}, "Configuration key 'home'"),
    ("rename configuration", "patch", "/configurations/{home}", {"key": " pro"}, "Configuration key 'pro'"),
]


@pytest.mark.parametrize("method, path, body, message", [d[1:] for d in DUPLICATES], ids=[d[0] for d in DUPLICATES])
def test_duplicate_keys_are_a_409_conflict(client, base, method, path, body, message):
    """Regression: these hit the DB unique constraint and surfaced as 500 Internal Server Error."""
    ids = _dictionary(client, base)
    before = ok(client.get(f"{base}/config-dictionary"))

    r = getattr(client, method)(base + path.format(**ids), json=body)

    assert r.status_code == 409, r.text
    assert r.json()["detail"].startswith(message)
    assert ok(client.get(f"{base}/config-dictionary")) == before  # nothing half-written
    ok(client.post(f"{base}/variants", json={"key": "region", "name": "Region"}))  # session still usable


def test_same_keys_are_fine_across_scopes(client, base, other):
    ids = _dictionary(client, base)
    ok(client.post(f"{other}/variants", json={"key": "nav", "name": "Nav"}))  # another project
    ok(client.post(f"{other}/configurations", json={"key": "home", "name": "Home", "selection": {}}))
    sku = ok(client.get(f"{base}/variants"))[1]
    ok(client.post(f"{base}/variants/{sku['id']}/values", json={"key": "ir", "name": "IR"}))  # another variant
    ok(client.patch(f"{base}/variants/{ids['nav']}", json={"key": "nav", "name": "Same key"}))  # unchanged key


@pytest.mark.parametrize("path", ["/variants/{nav}", "/variant-values/{ir}", "/configurations/{home}"])
@pytest.mark.parametrize("field", ["key", "name"])
def test_patch_cannot_null_required_fields(client, base, path, field):
    """Regression: an explicit null reached NOT NULL columns and surfaced as 500."""
    ids = _dictionary(client, base)
    before = ok(client.get(f"{base}/config-dictionary"))
    r = client.patch(base + path.format(**ids), json={field: None, "sort_order": 1} if "config" not in path else {field: None})
    assert r.status_code == 422
    assert f"{field} cannot be null" in r.text
    assert ok(client.get(f"{base}/config-dictionary")) == before


@pytest.mark.parametrize("keys", [["home", "home"], ["home", " home "]])
def test_a_new_variant_cannot_repeat_a_value_key(client, base, keys):
    r = client.post(f"{base}/variants", json={"key": "sku", "name": "SKU", "values": [{"key": k, "name": k} for k in keys]})
    assert r.status_code == 422
    assert "duplicate value key 'home'" in r.text
    assert ok(client.get(f"{base}/variants")) == []


# --- configurations -------------------------------------------------------------------


def test_configuration_crud(client, base):
    cfg = ok(client.post(f"{base}/configurations", json={"key": " home ", "name": " Home ", "selection": {"nav": "cam"}}))
    assert (cfg["key"], cfg["name"], cfg["selection"]) == ("home", "Home", {"nav": "cam"})

    upd = ok(client.patch(f"{base}/configurations/{cfg['id']}", json={"name": "  Home+ ", "selection": {"nav": "lidar"}}))
    assert (upd["name"], upd["selection"]) == ("Home+", {"nav": "lidar"})
    assert [c["key"] for c in ok(client.get(f"{base}/configurations"))] == ["home"]

    ok(client.delete(f"{base}/configurations/{cfg['id']}"), 204)
    assert client.delete(f"{base}/configurations/{cfg['id']}").status_code == 404


def test_configuration_of_other_project_is_404(client, base, other):
    cfg = configuration(client, other, "x", {})
    assert client.patch(f"{base}/configurations/{cfg['id']}", json={"name": "y"}).status_code == 404
    assert client.get(f"{base}/artifacts?config_id={cfg['id']}").status_code == 404


def test_config_dictionary(client, base):
    ok(client.post(f"{base}/variants", json={"key": "nav", "name": "Nav", "values": [{"key": "a", "name": "A"}]}))
    configuration(client, base, "home", {"nav": "a"})
    ok(client.post(f"{base}/config-rules", json={"name": "r1", "rule_type": "require"}))
    d = ok(client.get(f"{base}/config-dictionary"))
    assert [v["key"] for v in d["variants"]] == ["nav"]
    assert [c["key"] for c in d["configurations"]] == ["home"]
    assert [r["name"] for r in d["rules"]] == ["r1"]


# --- rules & validation ---------------------------------------------------------------


def test_config_rule_crud(client, base, other):
    rule = ok(client.post(f"{base}/config-rules", json={"name": "  No lidar at home ", "when_expr": {"sku": "home"}, "then_expr": {"nav": "lidar"}}))
    assert rule["name"] == "No lidar at home" and rule["rule_type"] == "exclude"
    assert [r["id"] for r in ok(client.get(f"{base}/config-rules"))] == [rule["id"]]
    assert client.post(f"{base}/config-rules", json={"name": "x", "rule_type": "maybe"}).status_code == 400

    foreign = ok(client.post(f"{other}/config-rules", json={"name": "f"}))
    assert client.delete(f"{base}/config-rules/{foreign['id']}").status_code == 404
    ok(client.delete(f"{base}/config-rules/{rule['id']}"), 204)
    assert client.delete(f"{base}/config-rules/{rule['id']}").status_code == 404


def test_config_validate(client, base, db, project):
    rules = [
        # exclude: home must not use lidar (scalar values)
        {"name": "excl", "rule_type": "exclude", "when_expr": {"sku": "home"}, "then_expr": {"nav": "lidar"}},
        # require: pro needs a dock from the list
        {"name": "req", "rule_type": "require", "when_expr": {"sku": ["pro"]}, "then_expr": {"dock": ["auto", "wash"]}},
        # unconditional require that every config satisfies
        {"name": "always", "rule_type": "require", "when_expr": {}, "then_expr": {"bat": ["std", "xl"]}},
    ]
    for r in rules:
        ok(client.post(f"{base}/config-rules", json=r))
    # A rule type the API refuses but the table can hold: ignored by validation.
    db.add(ConfigRule(project_id=project.id, name="legacy", rule_type="prefer", when_expr={}, then_expr={"nav": "x"}))
    db.flush()

    home_bad = configuration(client, base, "home", {"sku": "home", "nav": "lidar", "bat": "std"})
    home_ok = configuration(client, base, "home2", {"sku": "home", "nav": "cam", "bat": "std"})
    pro_bad = configuration(client, base, "pro", {"sku": "pro", "dock": "none", "bat": "xl"})
    pro_ok = configuration(client, base, "pro2", {"sku": "pro", "dock": "wash", "bat": "xl"})

    def check(cfg):
        return ok(client.get(f"{base}/config-validate?config_id={cfg['id']}"))

    res = check(home_bad)
    assert res["ok"] is False and [v["rule"] for v in res["violations"]] == ["excl"]
    assert "excluded" in res["violations"][0]["detail"] and res["config"]["key"] == "home"
    res = check(home_ok)
    assert res["ok"] is True and res["violations"] == []
    res = check(pro_bad)
    assert [v["rule"] for v in res["violations"]] == ["req"] and "must set dock" in res["violations"][0]["detail"]
    assert check(pro_ok)["ok"] is True


def test_config_validate_unknown_config_is_404(client, base, other):
    assert client.get(f"{base}/config-validate?config_id={MISSING}").status_code == 404
    foreign = configuration(client, other, "x", {})
    assert client.get(f"{base}/config-validate?config_id={foreign['id']}").status_code == 404


# --- compare ----------------------------------------------------------------------------


def test_config_compare(client, base):
    artifact(client, base, "R-COMMON")
    artifact(client, base, "R-LIDAR", effectivity={"nav": ["lidar"]})
    artifact(client, base, "R-CAM", effectivity={"nav": ["cam"]})
    artifact(client, base, "T-LIDAR", viewpoint="T", kind="test_case", effectivity={"nav": ["lidar"]})
    ok(client.post(f"{base}/bom", json={"part_number": "P-LIDAR", "name": "LiDAR", "effectivity": {"nav": ["lidar"]}}))
    ok(client.post(f"{base}/bom", json={"part_number": "P-COMMON", "name": "Wheel"}))
    left = configuration(client, base, "pro", {"nav": "lidar"})
    right = configuration(client, base, "home", {"nav": "cam"})

    res = ok(client.get(f"{base}/config-compare?left={left['id']}&right={right['id']}"))
    assert (res["left"]["key"], res["right"]["key"]) == ("pro", "home")
    assert [r["identifier"] for r in res["requirements"]["only_left"]] == ["R-LIDAR"]
    assert [r["identifier"] for r in res["requirements"]["only_right"]] == ["R-CAM"]
    assert res["requirements"]["shared"] == 1
    assert [t["identifier"] for t in res["tests"]["only_left"]] == ["T-LIDAR"] and res["tests"]["only_right"] == []
    assert [b["part_number"] for b in res["bom"]["only_left"]] == ["P-LIDAR"] and res["bom"]["shared"] == 1
    assert set(res["quality_delta"]) == {"score", "coverage", "open_gaps"}
