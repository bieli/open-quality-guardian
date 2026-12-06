"""Configuration (150% -> 100%) resolution: effectivity matching, ancestor padding, BOM filtering."""

from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.models import ProductConfiguration, Project
from app.services.config import (
    get_configuration,
    matched_artifact_ids,
    matches_effectivity,
    resolve_artifacts,
    resolve_bom,
)


@pytest.mark.parametrize(
    "expr, selection, expected",
    [
        (None, None, True),  # common item, full product
        ({}, {"nav": "lidar"}, True),  # common item, any configuration
        ({"nav": ["lidar"]}, None, False),  # variant item needs a configuration
        ({"nav": ["lidar"]}, {}, False),
        ({"nav": []}, {"nav": "lidar"}, False),  # empty allow-list never matches
        ({"nav": ["lidar"]}, {"nav": "cam"}, False),
        ({"nav": ["lidar"]}, {"sku": "pro"}, False),  # dimension not chosen
        ({"nav": ["lidar", "cam"], "sku": ["pro"]}, {"nav": "cam", "sku": "pro"}, True),
        ({"nav": ["lidar"], "sku": ["pro"]}, {"nav": "lidar", "sku": "home"}, False),
    ],
)
def test_matches_effectivity(expr, selection, expected):
    assert matches_effectivity(expr, selection) is expected


def _art(name, parent=None, effectivity=None):
    return SimpleNamespace(id=name, parent_id=parent, effectivity=effectivity or {})


TREE = [
    _art("root"),
    _art("mid", parent="root", effectivity={"nav": ["cam"]}),  # excluded on its own
    _art("leaf", parent="mid", effectivity={"nav": ["lidar"]}),
    _art("orphan", parent="gone", effectivity={"nav": ["lidar"]}),  # parent not in the list
    _art("cam-only", effectivity={"nav": ["cam"]}),
]


def _ids(rows):
    return [a.id for a in rows]


def test_resolve_artifacts_without_selection_returns_everything():
    assert _ids(resolve_artifacts(TREE, None)) == _ids(TREE)
    assert _ids(resolve_artifacts(iter(TREE), {})) == _ids(TREE)


def test_resolve_artifacts_filters_by_effectivity():
    assert _ids(resolve_artifacts(TREE, {"nav": "lidar"})) == ["root", "leaf", "orphan"]


def test_resolve_artifacts_keeps_excluded_ancestors_for_tree_views():
    got = _ids(resolve_artifacts(TREE, {"nav": "lidar"}, keep_ancestors=True))
    assert got == ["root", "mid", "leaf", "orphan"]  # "mid" pulled in as leaf's parent; walk stops at matched root


def test_resolve_artifacts_ancestor_walk_stops_at_unknown_parent():
    rows = [_art("a", parent="ghost", effectivity={"nav": ["x"]}), _art("b", parent="a", effectivity={"nav": ["y"]})]
    assert _ids(resolve_artifacts(rows, {"nav": "y"}, keep_ancestors=True)) == ["a", "b"]


def test_matched_artifact_ids_never_pads_ancestors():
    assert matched_artifact_ids(TREE, None) == {a.id for a in TREE}
    assert matched_artifact_ids(TREE, {"nav": "lidar"}) == {"root", "leaf", "orphan"}


def test_resolve_bom():
    bom = [SimpleNamespace(effectivity={}), SimpleNamespace(effectivity={"region": ["us"]})]
    assert resolve_bom(bom, None) == bom
    assert resolve_bom(iter(bom), {"region": "eu"}) == bom[:1]


def test_get_configuration(db, project):
    other = Project(slug="other", name="Other")
    db.add(other)
    db.flush()
    cfg = ProductConfiguration(project_id=project.id, key="pro", name="Pro", selection={"nav": "lidar"})
    db.add(cfg)
    db.flush()

    assert get_configuration(db, project.id, None) is None
    assert get_configuration(db, project.id, cfg.id) is cfg
    for pid, cid in [(other.id, cfg.id), (project.id, uuid4())]:
        with pytest.raises(HTTPException) as exc:
            get_configuration(db, pid, cid)
        assert exc.value.status_code == 404
