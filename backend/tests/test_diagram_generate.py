"""DB-backed tests for test-case generation, regeneration and coverage gaps."""

from __future__ import annotations

import re

import pytest

from app.crud import delete_artifact
from app.models import Artifact, ArtifactKind, LifecycleStatus, LinkType, TraceLink, Viewpoint
from app.services.diagram_verify import (
    GENERATOR_TAG,
    _slug_ident,
    diagram_coverage_gaps,
    existing_generated_tests,
    generate_tests_from_diagram,
)


def _by_key(db, project, diagram):
    return {(t.extra or {})["obligation_key"]: t for t in existing_generated_tests(db, project.id, diagram.id)}


def _gen(db, project, diagram, mode="branches", **kw):
    return generate_tests_from_diagram(db, project.id, diagram, mode=mode, **kw)


def test_first_generation_creates_linked_drafts(db, project, make_function):
    fn = make_function()
    res = _gen(db, project, fn)

    assert res["counts"] == {"obligations": 3, "created": 3, "updated": 0, "obsolete": 0, "skipped_verified": 0}
    for art in res["created"]:
        assert art.kind == ArtifactKind.TEST_CASE and art.viewpoint == Viewpoint.T
        assert art.status == LifecycleStatus.DRAFT and art.progress == 10
        assert art.owner == GENERATOR_TAG and art.v_node_key == "system_verification"
        assert art.extra["source"] == GENERATOR_TAG and art.extra["mode"] == "branches"
        assert art.extra["diagram_id"] == str(fn.id)

    links = db.query(TraceLink).filter(TraceLink.target_id == fn.id).all()
    assert len(links) == 3 and {l.link_type for l in links} == {LinkType.VERIFIES}
    assert fn.extra["verification_generation"]["mode"] == "branches"
    assert fn.extra["verification_generation"]["obligation_count"] == 3


def test_regeneration_is_idempotent(db, project, make_function):
    fn = make_function()
    first = _gen(db, project, fn)
    second = _gen(db, project, fn)
    assert second["counts"]["created"] == 0
    assert second["counts"]["updated"] == 3
    assert {a.id for a in second["updated"]} == {a.id for a in first["created"]}


def test_in_progress_test_is_refreshed_but_keeps_status(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:yes:trig"]
    t.status = LifecycleStatus.IN_PROGRESS
    t.progress = 60
    t.title = "edited"

    _gen(db, project, fn)
    assert t.status == LifecycleStatus.IN_PROGRESS and t.progress == 60
    assert t.title == "Branch 'yes' of distance < threshold"


@pytest.mark.parametrize("status", [LifecycleStatus.VERIFIED, LifecycleStatus.FAILED])
@pytest.mark.parametrize("replace_drafts", [True, False])
def test_tests_with_a_verdict_are_never_rewritten(db, project, make_function, status, replace_drafts):
    """Regression for fix #1: failed tests used to be overwritten when replace_drafts=True."""
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:yes:trig"]
    t.status = status
    t.title = "HIL run 42"
    t.description = "Observed: warning raised 120 ms late"

    res = _gen(db, project, fn, replace_drafts=replace_drafts)

    assert t.identifier in res["skipped_verified"]
    assert t not in res["updated"]
    assert (t.status, t.title, t.description) == (status, "HIL run 42", "Observed: warning raised 120 ms late")


def _drop_else_branch(fn):
    extra = dict(fn.extra)
    extra["edges"] = [e for e in extra["edges"] if e.get("label") != "else"]
    fn.extra = extra


def test_removed_obligation_marks_draft_obsolete(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    else_test = _by_key(db, project, fn)["branch:dec:else:send"]

    _drop_else_branch(fn)
    res = _gen(db, project, fn)
    assert res["obsolete"] == [else_test.identifier]
    assert else_test.status == LifecycleStatus.BLOCKED
    assert else_test.description.endswith("[Obsolete: diagram regenerated without this obligation]")

    # Running again does not re-report or append the note twice.
    res2 = _gen(db, project, fn)
    assert res2["obsolete"] == []
    assert else_test.description.count("[Obsolete:") == 1


def test_obsolete_note_is_not_duplicated_for_reactivated_rows(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:else:send"]
    t.status = LifecycleStatus.DRAFT
    t.description = "x\n[Obsolete: diagram regenerated without this obligation]"
    _drop_else_branch(fn)
    _gen(db, project, fn)
    assert t.description.count("[Obsolete:") == 1


@pytest.mark.parametrize("status", [LifecycleStatus.VERIFIED, LifecycleStatus.FAILED])
def test_tests_with_a_verdict_are_never_obsoleted(db, project, make_function, status):
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:else:send"]
    t.status = status

    _drop_else_branch(fn)
    res = _gen(db, project, fn)
    assert t.status == status
    assert res["obsolete"] == [] and res["skipped_verified"] == [t.identifier]


def test_replace_drafts_false_skips_obsolete_pass(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:else:send"]
    _drop_else_branch(fn)
    res = _gen(db, project, fn, replace_drafts=False)
    assert res["obsolete"] == [] and t.status == LifecycleStatus.DRAFT


def test_obsolete_pass_only_touches_the_same_mode(db, project, make_function):
    fn = make_function()
    steps = _gen(db, project, fn, mode="steps", selected_step_ids=["calc"])
    res = _gen(db, project, fn, mode="branches")
    assert res["obsolete"] == []
    assert steps["created"][0].status == LifecycleStatus.DRAFT


def test_blocked_test_is_revived_when_obligation_returns(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:else:send"]
    original_edges = list(fn.extra["edges"])

    _drop_else_branch(fn)
    _gen(db, project, fn)
    assert t.status == LifecycleStatus.BLOCKED

    fn.extra = {**fn.extra, "edges": original_edges}
    res = _gen(db, project, fn)
    assert t in res["updated"]
    assert t.status == LifecycleStatus.DRAFT and t.progress == 10
    assert "[Obsolete:" not in t.description


def test_blocked_obsolete_row_is_left_alone(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:else:send"]
    t.status = LifecycleStatus.BLOCKED
    t.description = "blocked by hand"
    _drop_else_branch(fn)
    res = _gen(db, project, fn)
    assert res["obsolete"] == [] and t.description == "blocked by hand"


def test_identifier_clash_with_manual_test_gets_suffix(db, project, make_function):
    fn = make_function()
    ident = _slug_ident(fn, "decision-reach:dec")
    manual = Artifact(
        project_id=project.id,
        identifier=ident,
        title="Hand-written",
        viewpoint=Viewpoint.T,
        kind=ArtifactKind.TEST_CASE,
        extra={},
    )
    db.add(manual)
    db.flush()

    res = _gen(db, project, fn)
    clashed = next(a for a in res["created"] if a.extra["obligation_key"] == "decision-reach:dec")
    assert clashed.identifier == f"{ident}-1"  # first obligation created in this run
    assert manual.title == "Hand-written"


def test_existing_generated_tests_filters_by_diagram_and_source(db, project, make_function):
    a = make_function(identifier="F-A")
    b = make_function(identifier="F-B")
    _gen(db, project, a)
    _gen(db, project, b)
    db.add(
        Artifact(
            project_id=project.id,
            identifier="T-manual",
            title="manual",
            viewpoint=Viewpoint.T,
            kind=ArtifactKind.TEST_CASE,
            extra={"diagram_id": str(a.id)},
        )
    )
    db.flush()
    assert len(existing_generated_tests(db, project.id, a.id)) == 3


def test_invalid_mode_raises(db, project, make_function):
    with pytest.raises(ValueError):
        _gen(db, project, make_function(), mode="mcdc")


# --- coverage gaps feeding the quality engine ---------------------------------


def test_gaps_before_generation_are_structural_only(db, project, make_function):
    extra = {
        "nodes": [{"id": "s", "kind": "start"}, {"id": "d", "kind": "decision", "label": "ok?"}],
        "edges": [{"from": "s", "to": "d", "label": ""}],
    }
    fn = make_function(extra=extra)
    gaps = diagram_coverage_gaps(db, project.id, fn)
    rules = {g["rule"] for g in gaps}
    assert "diagram.decision_incomplete" in rules
    assert "diagram.branch.untested" not in rules
    assert all(g["artifact_id"] == fn.id for g in gaps)


def test_clean_diagram_without_generation_has_no_gaps(db, project, make_function):
    assert diagram_coverage_gaps(db, project.id, make_function()) == []


def test_untested_branches_reported_after_generation(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn, mode="steps", selected_step_ids=["calc"])
    gaps = diagram_coverage_gaps(db, project.id, fn)
    untested = [g for g in gaps if g["rule"] == "diagram.branch.untested"]
    assert len(untested) == 2 and all(g["severity"] == "gap" for g in untested)

    _gen(db, project, fn, mode="branches")
    assert [g for g in diagram_coverage_gaps(db, project.id, fn) if g["rule"] == "diagram.branch.untested"] == []


def test_blocked_branch_test_counts_as_untested(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    _by_key(db, project, fn)["branch:dec:yes:trig"].status = LifecycleStatus.BLOCKED
    titles = [g["title"] for g in diagram_coverage_gaps(db, project.id, fn) if g["rule"] == "diagram.branch.untested"]
    assert titles == ["F-TA: untested branch — Branch 'yes' of distance < threshold"]


# --- details pinned by mutation testing ---------------------------------------------------


def test_identifiers_are_derived_from_the_diagram_and_never_suffixed_without_a_clash(db, project, make_function):
    fn = make_function()  # the function itself is a non-generated artifact in the project
    res = _gen(db, project, fn)
    assert all(re.fullmatch(r"DG-F-TA-[0-9a-f]{8}", a.identifier) for a in res["created"])
    assert len({a.identifier for a in res["created"]}) == 3


def test_regeneration_keeps_foreign_extra_keys_and_resets_draft_progress(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:yes:trig"]
    t.extra = {**t.extra, "reviewer_note": "keep me"}
    t.progress = 40
    _gen(db, project, fn)
    assert t.extra["reviewer_note"] == "keep me" and t.extra["source"] == GENERATOR_TAG
    assert t.progress == 10


def test_obsolete_marking_keeps_the_original_description(db, project, make_function):
    fn = make_function()
    _gen(db, project, fn)
    t = _by_key(db, project, fn)["branch:dec:else:send"]
    original = t.description
    _drop_else_branch(fn)
    _gen(db, project, fn)
    assert t.description.startswith(original) and t.description != original


def test_generation_metadata_and_default_boundaries(db, project, make_function):
    fn = make_function()
    res = _gen(db, project, fn, mode="conditions")
    assert fn.extra["verification_generation"] == {
        "mode": "conditions",
        "obligation_count": res["counts"]["obligations"],
        "selected_step_ids": [],
        "include_boundaries": True,
    }
    assert sum(1 for a in res["created"] if a.extra["boundary"]) == 3


def test_subjects_name_the_step_the_condition_or_the_function(db, project, make_function):
    fn = make_function()
    subjects = lambda res: {a.extra["obligation_key"]: a.extra["subjects"] for a in res["created"]}  # noqa: E731
    steps = subjects(_gen(db, project, fn, mode="steps", selected_step_ids=["calc"]))
    assert steps == {"step:calc": ["F-TA", "Calculate Distances"]}
    conds = subjects(_gen(db, project, fn, mode="conditions"))
    assert conds["branch:dec:yes:trig"] == ["F-TA", "Terrain awareness"]
    assert next(v for k, v in conds.items() if k.startswith("cond-true:")) == ["F-TA", "distance < threshold"]


@pytest.mark.parametrize("lose", ["tests", "metadata"])
def test_gaps_are_reported_once_generation_happened(db, project, make_function, lose):
    """Either trace of an earlier generation (metadata or generated tests) is enough to report untested branches."""
    fn = make_function()
    _gen(db, project, fn, mode="steps", selected_step_ids=["calc"])  # no branch tests
    if lose == "tests":
        for t in existing_generated_tests(db, project.id, fn.id):
            delete_artifact(db, project.id, t.id)  # as the API does (links go too)
        db.flush()
    else:
        fn.extra = {k: v for k, v in fn.extra.items() if k != "verification_generation"}
    gaps = diagram_coverage_gaps(db, project.id, fn)
    assert [g["rule"] for g in gaps] == ["diagram.branch.untested"] * 2


def test_diagrams_whose_identifiers_slug_alike_get_distinct_test_identifiers(db, project, make_function):
    a = make_function(identifier="F-TA")
    b = make_function(identifier="F/TA")
    first = {t.identifier for t in _gen(db, project, a)["created"]}
    second = {t.identifier for t in _gen(db, project, b)["created"]}
    assert len(first) == len(second) == 3 and not first & second
