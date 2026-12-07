"""Tests for scripts/concepts.py: it must notice every way the registry can drift from the code.

    python3 -m unittest discover -s scripts -p "test_*.py"
"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import concepts  # noqa: E402

REG = json.loads(concepts.REGISTRY.read_text(encoding="utf-8"))


def group(reg: dict, gid: str) -> dict:
    return next(g for g in reg["groups"] if g["id"] == gid)


class RegistryMatchesCode(unittest.TestCase):
    def setUp(self):
        self.reg = copy.deepcopy(REG)

    def assertProblem(self, fragment: str):
        errs = concepts.problems(self.reg)
        self.assertTrue(any(fragment in e for e in errs), f"no problem mentioning {fragment!r} in {errs}")

    def test_the_real_registry_is_clean(self):
        self.assertEqual(concepts.problems(self.reg), [])

    def test_every_source_is_checked_against_the_code(self):
        sources = {g["source"] for g in self.reg["groups"]}
        self.assertEqual(sources - {"manual"}, {
            "enum:Viewpoint", "enum:Domain", "enum:ArtifactKind", "enum:LinkType", "enum:LifecycleStatus",
            "enum:FindingSeverity", "rules", "score", "stations", "modes",
        })

    def test_a_concept_in_the_code_without_an_entry_is_reported(self):
        for gid, key in [("linkTypes", "traces"), ("findingRules", "diagram.branch.untested"),
                         ("generationModes", "steps"), ("score", "gap_health"), ("stationStatuses", "draft")]:
            with self.subTest(gid=gid):
                self.reg = copy.deepcopy(REG)
                del group(self.reg, gid)["entries"][key]
                self.assertProblem(f"no entry for '{key}'")

    def test_an_entry_for_something_removed_from_the_code_is_reported(self):
        group(self.reg, "statuses")["entries"]["archived"] = {"label": "Archived", "summary": "Gone."}
        self.assertProblem("entry 'archived' no longer exists")

    def test_a_number_that_differs_from_the_code_is_reported(self):
        self.reg["facts"]["score_weights"]["coverage"] = 40
        self.assertProblem("facts: 'score_weights'")
        self.reg = copy.deepcopy(REG)
        self.reg["facts"]["protected_statuses"] = ["verified"]
        self.assertProblem("facts: 'protected_statuses'")

    def test_findings_need_a_fix(self):
        del group(self.reg, "findingRules")["entries"]["ownership"]["fix"]
        self.assertProblem("ownership: findings need a 'fix'")

    def test_kind_sets_follow_the_code(self):
        self.reg["facts"]["test_kinds"] = ["test_case"]
        self.assertProblem("facts: 'test_kinds'")

    def test_facts_must_all_be_checked(self):
        self.reg["facts"]["made_up"] = 1
        self.assertProblem("'made_up' is not checked")
        self.reg = copy.deepcopy(REG)
        del self.reg["facts"]["gap_penalty"]
        self.assertProblem("'gap_penalty' is missing")

    def test_prose_may_only_reference_facts(self):
        group(self.reg, "score")["entries"]["progress"]["pitfall"] = "Costs {{nope}} points."
        self.assertProblem("{{nope}} does not name a fact")

    def test_entries_need_a_label_and_summary_and_known_fields(self):
        entry = group(self.reg, "domains")["entries"]["system"]
        entry["summary"] = " "
        entry["tooltip"] = "x"
        self.assertProblem("system: 'summary' is missing or empty")
        self.assertProblem("unknown fields ['tooltip']")

    def test_unknown_source_is_reported(self):
        group(self.reg, "domains")["source"] = "enum:Nope"
        self.assertProblem("group 'domains'")


class Rendering(unittest.TestCase):
    def test_fill_formats_numbers_nested_facts_and_lists(self):
        facts = {"n": 4, "w": {"a": 35}, "s": ["verified", "failed"]}
        self.assertEqual(concepts.fill("{{n}} / {{ w.a }}% / {{s}}", facts), "4 / 35% / verified or failed")

    def test_docs_on_disk_are_current(self):
        self.assertEqual(concepts.DOCS.read_text(encoding="utf-8"), concepts.render(REG), "run `make concepts`")

    def test_docs_list_every_entry_with_its_key(self):
        docs = concepts.render(REG)
        for g in REG["groups"]:
            for key in g["entries"]:
                self.assertIn(f"`{key}`", docs)


if __name__ == "__main__":
    unittest.main()
