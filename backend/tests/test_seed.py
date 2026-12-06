"""Seed data: idempotent startup seeding, the configuration upgrade path, and the demo's quality story."""

from __future__ import annotations

import pytest

from app.models import Artifact, BomItem, ConfigRule, ProductConfiguration, Project, TraceLink, Variant
from app.seed import _slugify, ensure_vacuum_configuration, seed_if_empty, seed_vacuum_configuration
from app.services.quality import missing_links
from tests.api_helpers import ok


@pytest.fixture()
def seeded(db):
    seed_if_empty(db)
    return db.query(Project).filter_by(slug="aurora-vac").one()


def _counts(db, project):
    return {
        "artifacts": db.query(Artifact).filter_by(project_id=project.id).count(),
        "links": db.query(TraceLink).filter_by(project_id=project.id).count(),
        "bom": db.query(BomItem).filter_by(project_id=project.id).count(),
        "variants": db.query(Variant).filter_by(project_id=project.id).count(),
        "configs": db.query(ProductConfiguration).filter_by(project_id=project.id).count(),
        "rules": db.query(ConfigRule).filter_by(project_id=project.id).count(),
    }


@pytest.mark.parametrize("name, slug", [("Aurora Vac 2", "aurora-vac-2"), ("  Hello, World!  ", "hello--world"), ("é", "é")])
def test_slugify(name, slug):
    assert _slugify(name) == slug


def test_seed_if_empty_creates_demo_and_template_once(db, seeded):
    slugs = sorted(p.slug for p in db.query(Project).all())
    assert slugs == ["aurora-vac", "new-product"]
    before = _counts(db, seeded)
    assert before["variants"] == 3 and before["configs"] == 3 and before["rules"] == 1

    seed_if_empty(db)  # second start: no-op
    assert db.query(Project).count() == 2
    assert _counts(db, seeded) == before


def test_ensure_vacuum_configuration_without_demo_project_is_noop(db, project):
    ensure_vacuum_configuration(db)
    assert db.query(Variant).count() == 0


def test_ensure_vacuum_configuration_is_idempotent(db, seeded):
    before = _counts(db, seeded)
    ensure_vacuum_configuration(db)
    assert _counts(db, seeded) == before


def test_ensure_vacuum_configuration_restores_missing_rule(db, seeded):
    db.query(ConfigRule).filter_by(project_id=seeded.id).delete()
    ensure_vacuum_configuration(db)
    assert [r.name for r in db.query(ConfigRule).filter_by(project_id=seeded.id)] == ["Home excludes LiDAR"]


@pytest.mark.parametrize("keep_rules", [False, True])
def test_configuration_upgrade_reuses_existing_artifacts_and_bom(db, seeded, keep_rules):
    """A database seeded before the configuration dictionary existed: artifacts are tagged, not duplicated."""
    before = _counts(db, seeded)
    lidar = db.query(Artifact).filter_by(project_id=seeded.id, identifier="SYS-LIDAR-1").one()
    lidar.effectivity = {}
    psu = db.query(BomItem).filter_by(project_id=seeded.id, part_number="PSU-230-EU").one()
    psu.effectivity = {}
    for model in ((ProductConfiguration, Variant) if keep_rules else (ConfigRule, ProductConfiguration, Variant)):
        for row in db.query(model).filter_by(project_id=seeded.id).all():
            db.delete(row)
    db.flush()

    seed_vacuum_configuration(db, seeded)

    assert _counts(db, seeded) == before
    assert lidar.effectivity == {"sku": ["pro"], "nav": ["lidar"]}
    assert psu.effectivity == {"region": ["eu"]}


# --- the demo tells the quality story the README promises ----------------------------------


def test_demo_project_through_the_api(client, db, seeded):
    projects = {p["slug"]: p for p in ok(client.get("/api/projects"))}
    assert set(projects) == {"aurora-vac", "new-product"}
    assert 0 < projects["aurora-vac"]["quality"]["score"] <= 100

    base = f"/api/projects/{seeded.id}"
    configs = {c["key"]: c for c in ok(client.get(f"{base}/configurations"))}
    assert set(configs) == {"home-ir-eu", "pro-lidar-eu", "pro-lidar-us"}
    for cfg in configs.values():
        assert ok(client.get(f"{base}/config-validate?config_id={cfg['id']}"))["ok"] is True

    home_bom = {b["part_number"] for b in ok(client.get(f"{base}/bom?config_id={configs['home-ir-eu']['id']}"))}
    pro_us_bom = {b["part_number"] for b in ok(client.get(f"{base}/bom?config_id={configs['pro-lidar-us']['id']}"))}
    assert "RPLIDAR-A1M8" not in home_bom and "RPLIDAR-A1M8" in pro_us_bom
    assert "PSU-230-EU" in home_bom and "PSU-230-EU" not in pro_us_bom

    rep = ok(client.get(f"{base}/report"))
    assert rep["narrative"].startswith("Aurora")
    assert len(rep["v_model"]) >= 10


def test_demo_pro_only_gap_is_visible_only_in_pro(db, seeded):
    gaps_pro = {r["identifier"] for r in missing_links(db, seeded.id, {"sku": "pro", "nav": "lidar", "region": "eu"})}
    gaps_home = {r["identifier"] for r in missing_links(db, seeded.id, {"sku": "home", "nav": "ir", "region": "eu"})}
    assert "CF-5" in gaps_pro  # auto-empty dock feature: no validation yet
    assert "CF-5" not in gaps_home


def test_demo_terrain_diagram_generates_tests(client, db, seeded):
    base = f"/api/projects/{seeded.id}"
    diagrams = {d["identifier"]: d for d in ok(client.get(f"{base}/diagrams"))}
    assert diagrams, "seed should ship functional diagrams"
    terrain = next(d for d in diagrams.values() if any(n["label"] == "distance < threshold" for n in d["nodes"]))
    res = ok(client.post(f"{base}/diagrams/{terrain['id']}/generate-verifications", json={"mode": "conditions"}))
    kinds = {o["obligation_kind"] for o in res["obligations"]}
    assert {"branch", "condition_true", "condition_false", "boundary"} <= kinds
    assert res["counts"]["created"] == res["counts"]["obligations"]
