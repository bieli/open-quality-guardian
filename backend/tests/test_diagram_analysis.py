"""Pure (no-DB) tests for CFG analysis and obligation building."""

from __future__ import annotations

import re

import pytest

from app.services.diagram_verify import (
    _atomic_conditions,
    _boundary_hints,
    _reachability,
    _slug_ident,
    analyze_diagram,
    build_obligations,
)


def _codes(analysis, node_id=None):
    return {i["code"] for i in analysis["issues"] if node_id is None or i["node_id"] == node_id}


def _kinds(obligations):
    return [o["obligation_kind"] for o in obligations]


# --- condition parsing -------------------------------------------------------


@pytest.mark.parametrize(
    "text, expected",
    [
        ("", []),
        ("   ", []),
        ("distance < threshold", ["distance < threshold"]),
        ("a > 1 and b < 2", ["a > 1", "b < 2"]),
        ("ready OR timeout", ["ready", "timeout"]),
        ("x && y || z", ["x", "y", "z"]),
    ],
)
def test_atomic_conditions(text, expected):
    assert _atomic_conditions(text) == expected


@pytest.mark.parametrize(
    "condition, expected",
    [
        ("distance < threshold", ["distance just below threshold", "distance equal to threshold", "distance above threshold"]),
        ("speed <= 5", ["speed just below 5", "speed equal to 5", "speed above 5"]),
        ("temp > -1.5", ["temp just above -1.5", "temp equal to -1.5", "temp below -1.5"]),
        ("level >= max", ["level just above max", "level equal to max", "level below max"]),
        ("mode == idle", ["mode equals idle", "mode differs from idle"]),
        ("mode != idle", ["mode equals idle", "mode differs from idle"]),
        ("Watchdog timeout", ["before timeout", "at timeout", "after timeout"]),
        ("buffer empty", ["empty / null", "non-empty"]),
        ("pointer is NULL", ["empty / null", "non-empty"]),
        ("battery ok", []),
    ],
)
def test_boundary_hints(condition, expected):
    assert _boundary_hints(condition) == expected


# --- reachability -------------------------------------------------------------


def test_reachability_uses_explicit_start_and_end(terrain_extra):
    reach, can_end = _reachability(terrain_extra["nodes"], terrain_extra["edges"])
    assert reach == {"start", "calc", "dec", "trig", "send", "end"}
    assert can_end == reach


def test_reachability_falls_back_to_sources_and_sinks():
    nodes = [{"id": "a"}, {"id": "b"}, {"id": "c"}]
    edges = [{"from": "a", "to": "b"}, {"from": "b", "to": "c"}]
    reach, can_end = _reachability(nodes, edges)
    assert reach == {"a", "b", "c"}
    assert can_end == {"a", "b", "c"}


def test_reachability_handles_cycles_and_ignores_broken_edges():
    nodes = [
        {"id": "s", "kind": "start"},
        {"id": "loop", "kind": "action"},
        {"id": "e", "kind": "end"},
    ]
    edges = [
        {"from": "s", "to": "loop"},
        {"from": "loop", "to": "loop"},
        {"from": "loop", "to": "s"},
        {"from": "loop", "to": "e"},
        {"from": "loop"},  # dangling edge without target
    ]
    reach, can_end = _reachability(nodes, edges)
    assert reach == {"s", "loop", "e"}
    assert can_end == {"s", "loop", "e"}


# --- analyze_diagram ----------------------------------------------------------


def test_analyze_clean_diagram(terrain_extra):
    a = analyze_diagram(terrain_extra, ["dec", "", None])
    assert a["node_count"] == 6
    assert a["edge_count"] == 6
    assert a["decision_count"] == 1
    assert a["action_count"] == 3
    assert a["reachable"] == 6
    assert a["issues"] == []
    assert a["decisions"] == [
        {
            "id": "dec",
            "label": "distance < threshold",
            "branches": [{"to": "trig", "label": "yes"}, {"to": "send", "label": "else"}],
            "conditions": ["distance < threshold"],
        }
    ]
    selected = {s["id"] for s in a["steps"] if s["selected"]}
    assert selected == {"dec"}


def test_action_count_counts_only_actions():
    a = analyze_diagram({"nodes": [{"id": "a", "kind": "action"}, {"id": "s", "kind": "start"}, {"id": "d", "kind": "decision"}]})
    assert (a["node_count"], a["action_count"]) == (3, 1)


def test_reachability_without_start_ignores_edges_missing_a_source():
    """A malformed edge {"to": "a"} must not make "a" look like it has a predecessor."""
    nodes = [{"id": "a"}, {"id": "b"}]
    reach, _ = _reachability(nodes, [{"from": "a", "to": "b"}, {"to": "a"}])
    assert reach == {"a", "b"}


def test_analyze_empty_diagram():
    a = analyze_diagram({})
    assert a["node_count"] == 0 and a["issues"] == [] and a["steps"] == []


def test_analyze_reports_structural_issues():
    extra = {
        "nodes": [
            {"id": "s", "kind": "start", "label": "Go"},
            {"id": "d", "kind": "decision", "label": "ok?"},
            {"id": "one", "kind": "decision", "label": "single"},
            {"id": "orphan", "kind": "action", "label": "  "},
            {"id": "stuck", "kind": "action", "label": "Stuck"},
            {"id": "e", "kind": "end"},
        ],
        "edges": [
            {"from": "s", "to": "d"},
            {"from": "d", "to": "e", "label": "yes"},
            {"from": "d", "to": "one", "label": "  "},
            {"from": "one", "to": "stuck"},
        ],
    }
    a = analyze_diagram(extra)
    assert "unlabeled_branch" in _codes(a, "d")
    assert "decision_incomplete" not in _codes(a, "d")
    assert {"decision_incomplete", "unlabeled_branch"} <= _codes(a, "one")
    assert {"unreachable", "no_end"} <= _codes(a, "orphan")
    assert _codes(a, "stuck") == {"no_end"}
    assert "no_end" not in _codes(a, "e")
    branches = a["decisions"][0]["branches"]
    assert {"to": "one", "label": "(unlabeled)"} in branches
    # A whitespace-only label is truthy, so it is stripped to "" rather than falling back to the id.
    orphan = next(s for s in a["steps"] if s["id"] == "orphan")
    assert orphan["label"] == ""


def test_label_falls_back_to_id_and_step():
    a = analyze_diagram({"nodes": [{"id": "n1"}, {"id": "n2", "label": None}]})
    labels = {s["id"]: s["label"] for s in a["steps"]}
    assert labels == {"n1": "n1", "n2": "n2"}
    assert all(s["kind"] == "action" for s in a["steps"])


# --- build_obligations --------------------------------------------------------


def test_invalid_mode_rejected(terrain_extra):
    with pytest.raises(ValueError, match="Invalid mode"):
        build_obligations(terrain_extra, mode="mcdc")


def test_steps_mode_defaults_to_all_actionable_steps(terrain_extra):
    obl = build_obligations(terrain_extra, mode="steps")
    assert [o["obligation_key"] for o in obl] == ["step:calc", "step:dec", "step:trig", "step:send"]
    assert set(_kinds(obl)) == {"step"}


def test_steps_mode_uses_selection_and_ignores_unknown_ids(terrain_extra):
    obl = build_obligations(terrain_extra, mode="steps", selected_step_ids=["trig", "nope", ""])
    assert [o["obligation_key"] for o in obl] == ["step:trig"]
    assert obl[0]["node_label"] == "Trigger Warning"


def test_branches_mode(terrain_extra):
    obl = build_obligations(terrain_extra, mode="branches")
    assert _kinds(obl) == ["decision_reach", "branch", "branch"]
    keys = [o["obligation_key"] for o in obl]
    assert keys == ["decision-reach:dec", "branch:dec:yes:trig", "branch:dec:else:send"]


def test_unlabeled_branch_gets_placeholder_label():
    extra = {
        "nodes": [{"id": "d", "kind": "decision", "label": "x?"}, {"id": "t", "kind": "action"}],
        "edges": [{"from": "d", "to": "t"}, {"from": "d", "to": "ghost", "label": "no"}],
    }
    obl = build_obligations(extra, mode="branches")
    keys = [o["obligation_key"] for o in obl]
    assert "branch:d:unlabeled:t" in keys
    ghost = next(o for o in obl if o["obligation_key"] == "branch:d:no:ghost")
    assert "toward 'ghost'" in ghost["detail"]


def test_graph_mode_covers_path_edges_nodes_and_branches(terrain_extra):
    obl = build_obligations(terrain_extra, mode="graph")
    kinds = _kinds(obl)
    assert kinds[0] == "path" and obl[0]["node_id"] == "start"
    assert kinds.count("edge") == 6
    assert kinds.count("node") == 4  # calc, dec, trig, send
    assert kinds.count("branch") == 2
    labelled = next(o for o in obl if o["obligation_key"] == "edge:dec->trig:yes")
    assert labelled["title"].endswith("[yes]") and "under branch 'yes'" in labelled["detail"]
    plain = next(o for o in obl if o["obligation_key"] == "edge:start->calc:")
    assert "[" not in plain["title"] and "under branch" not in plain["detail"]


def test_graph_mode_without_start_and_with_unknown_edge_nodes():
    extra = {"nodes": [{"id": "a", "kind": "action"}], "edges": [{"from": "x", "to": "y"}]}
    obl = build_obligations(extra, mode="graph")
    assert obl[0]["node_id"] == ""
    edge = next(o for o in obl if o["obligation_kind"] == "edge")
    assert edge["title"] == "Cover transition: x → y"


def test_conditions_mode_with_and_without_boundaries(terrain_extra):
    with_b = build_obligations(terrain_extra, mode="conditions", include_boundaries=True)
    kinds = _kinds(with_b)
    assert kinds.count("condition_true") == 1
    assert kinds.count("condition_false") == 1
    assert kinds.count("boundary") == 3
    assert kinds.count("branch") == 2

    without_b = build_obligations(terrain_extra, mode="conditions", include_boundaries=False)
    assert "boundary" not in _kinds(without_b)
    assert build_obligations(terrain_extra, mode="conditions") == with_b  # boundaries are on by default


def test_obligations_are_deduplicated():
    # Two identical edges produce the same edge key; only one obligation must survive.
    extra = {
        "nodes": [{"id": "s", "kind": "start"}, {"id": "e", "kind": "end"}],
        "edges": [{"from": "s", "to": "e"}, {"from": "s", "to": "e"}],
    }
    obl = build_obligations(extra, mode="graph")
    keys = [o["obligation_key"] for o in obl]
    assert len(keys) == len(set(keys))
    assert keys.count("edge:s->e:") == 1


def test_titles_are_truncated():
    extra = {"nodes": [{"id": "n", "kind": "action", "label": "x" * 500}], "edges": []}
    obl = build_obligations(extra, mode="steps")
    assert len(obl[0]["title"]) == 300


# --- identifiers --------------------------------------------------------------


class _Diagram:
    def __init__(self, identifier):
        self.identifier = identifier


def test_slug_ident_is_stable_and_sanitised():
    a = _slug_ident(_Diagram("F-TA / v2"), "branch:dec:yes:trig")
    b = _slug_ident(_Diagram("F-TA / v2"), "branch:dec:yes:trig")
    c = _slug_ident(_Diagram("F-TA / v2"), "branch:dec:else:send")
    assert a == b != c
    assert a.startswith("DG-F-TA-v2-")


def test_slug_ident_falls_back_when_identifier_has_no_alphanumerics():
    assert _slug_ident(_Diagram("///"), "k").startswith("DG-FN-")
    long = _slug_ident(_Diagram("A" * 200), "k")
    assert re.fullmatch(r"DG-A{48}-[0-9a-f]{8}", long)  # prefix capped at 48: 60 chars, room for a clash suffix
