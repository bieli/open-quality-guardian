import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/render";
import { buildDb } from "../test/fixtures";
import type { Artifact, Quality, VNode } from "../types";
import {
  FindingHelp,
  LinkTypeHint,
  ScoreExplainer,
  StationExplainer,
  Term,
  linksTestToRequirementWithoutEvidence,
  scoreLevers,
  scoreRows,
  stationChecks,
} from "./Explain";

const quality = (over: Partial<Quality> = {}): Quality => ({ ...buildDb().quality, ...over });
const station = (over: Partial<VNode>): VNode => ({ ...buildDb().vmodel[0], failed: 0, gaps: 0, coverage: 0, progress: 0, ...over });
const artifact = (kind: string): Artifact => ({ ...buildDb().artifacts[0], kind });

describe("Term", () => {
  it("explains a known concept in its tooltip", () => {
    render(<Term group="linkTypes" value="traces" />);
    const term = screen.getByText("traces");
    expect(term).toHaveClass("term");
    expect(term.title).toMatch(/^traces: A generic 'is related to'.* Watch out: Easy to pick by default/);
  });

  it("shows children instead of the raw value", () => {
    render(<Term group="score" value="coverage">Coverage</Term>);
    expect(screen.getByText("Coverage")).toHaveAttribute("title", expect.stringContaining("share of requirements"));
  });

  it("renders unknown values as plain text", () => {
    render(<Term group="linkTypes" value="conflicts" />);
    expect(screen.getByText("conflicts")).not.toHaveClass("term");
  });
});

describe("the score", () => {
  it("splits the score into weighted parts that add up to it", () => {
    const rows = scoreRows(quality());
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      ["coverage", 50],
      ["progress", 41.5],
      ["test_pass_rate", 33.3],
      ["gap_health", 88],
    ]);
    [17.5, 10.375, 8.325, 13.2].forEach((points, i) => expect(rows[i].points).toBeCloseTo(points, 6));
    expect(rows[0].label).toBe("Requirement coverage (35%)");
    expect(Math.round(rows.reduce((s, r) => s + r.points, 0))).toBe(quality().score);
  });

  it("says what one more verified requirement, passed test or closed gap is worth", () => {
    // 2 requirements, 3 tests, 3 open gaps
    expect(scoreLevers(quality())).toEqual([
      "Verify one more requirement: +17.5 points.",
      "Pass one more test: +8.3 points.",
      "Close one gap: +0.6 points.",
    ]);
  });

  it("explains that closing a gap changes nothing while the gap component is at 0", () => {
    const [gaps] = scoreLevers(quality({ requirements: 0, verified_requirements: 0, tests: 0, tests_passed: 0, open_gaps: 30 }));
    expect(gaps).toBe("Close one gap: no change yet. With 30 open gaps the gap component is at 0; it recovers below 25.");
    // At 26 gaps closing one still leaves 25 * 4 = 100 points off: no gain either.
    expect(scoreLevers(quality({ requirements: 0, tests: 0, open_gaps: 26 }))[0]).toMatch(/no change yet/);
    expect(scoreLevers(quality({ requirements: 0, tests: 0, open_gaps: 25 }))[0]).toBe("Close one gap: +0.6 points.");
  });

  it("has nothing to suggest when everything is done", () => {
    expect(scoreLevers(quality({ verified_requirements: 2, tests_passed: 3, open_gaps: 0 }))).toEqual([]);
  });

  it("opens and closes the breakdown", () => {
    renderWithProviders(<ScoreExplainer quality={quality()} />);
    const toggle = screen.getByRole("button", { name: "Why 49?" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("region", { name: "How the score is calculated" });
    expect(within(panel).getByRole("row", { name: /Gap health \(15%\) 88% 13.2/ })).toBeInTheDocument();
    expect(within(panel).getByText("49.4 →")).toBeInTheDocument();
    expect(within(panel).getByText("Pass one more test: +8.3 points.")).toBeInTheDocument();
    expect(within(panel).getByText("Progress is self-reported and nothing checks it.")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByRole("region", { name: "How the score is calculated" })).not.toBeInTheDocument();
  });

  it("says so when there is nothing left to gain, and renders nothing without data", () => {
    const { unmount } = renderWithProviders(<ScoreExplainer quality={undefined} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    unmount();
    renderWithProviders(<ScoreExplainer quality={quality({ verified_requirements: 2, tests_passed: 3, open_gaps: 0 })} />);
    fireEvent.click(screen.getByRole("button", { name: "Why 49?" }));
    expect(screen.getByText("Every requirement is verified, every test passed and no gap is open.")).toBeInTheDocument();
  });
});

describe("station status", () => {
  const decisive = () => screen.getByText("← decides").closest("li")!;

  it.each([
    ["a failed artifact", { failed: 1, gaps: 5, coverage: 100, progress: 100 }, "failed", /1 failed artifact/],
    ["findings of any severity", { gaps: 3, coverage: 100, progress: 100 }, "failed", /3 finding\(s\)/],
    ["coverage and progress", { coverage: 80, progress: 80 }, "verified", /80% verified and 80% progress/],
    ["progress alone", { coverage: 100, progress: 79 }, "in_progress", /^○ 100% verified/],
  ])("is decided by %s", (_why, over, status, decidingText) => {
    render(<StationExplainer node={station({ ...over, status })} />);
    expect(screen.getByText(/^Status:/)).toHaveTextContent(`Status: ${{ failed: "Failed", verified: "Verified", in_progress: "In progress" }[status]}`);
    if (status === "in_progress") {
      expect(screen.getByText(decidingText)).not.toHaveClass("decides"); // verified needs both: not met
      expect(decisive()).toHaveTextContent("79% progress. At least 40% makes it in progress.");
    } else {
      expect(decisive()).toHaveTextContent(decidingText);
    }
  });

  it("explains a draft station: none of the checks applies", () => {
    render(<StationExplainer node={station({ progress: 39, status: "draft" })} />);
    expect(screen.queryByText("← decides")).not.toBeInTheDocument();
    expect(screen.getByText("None of the checks applies, so the station is draft.")).toBeInTheDocument();
    expect(screen.getByText(/Anything else, including a station with no artifacts/)).toBeInTheDocument();
  });

  it("lists every check in the backend's order with the registry's thresholds", () => {
    expect(stationChecks(station({ failed: 0, gaps: 1, coverage: 50, progress: 45 })).map((c) => c.met)).toEqual([false, false, false, true]);
  });

  it("shows an unknown status as it is", () => {
    render(<StationExplainer node={station({ status: "paused" })} />);
    expect(screen.getByText(/^Status:/)).toHaveTextContent("Status: paused");
  });
});

describe("FindingHelp", () => {
  it("explains a finding and how to fix it, with the pitfall when there is one", () => {
    const { container, rerender } = render(<FindingHelp rule="diagram.branch.untested" />);
    fireEvent.click(screen.getByText("What is this?"));
    expect(screen.getByText(/A decision branch has no active generated test/)).toBeInTheDocument();
    expect(screen.getByText(/Generate tests in Branches or Conditions mode/)).toBeInTheDocument();
    expect(screen.getByText(/Watch out: Deleting generated tests/)).toBeInTheDocument();
    rerender(<FindingHelp rule="ownership" />);
    expect(container.querySelector(".finding-help")).toHaveTextContent("How to fix: Set the Owner field on the artifact.");
    expect(screen.queryByText(/Watch out/)).not.toBeInTheDocument();
  });

  it("renders nothing for a rule the registry does not know", () => {
    const { container } = render(<FindingHelp rule="custom.rule" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("link types", () => {
  const test = artifact("test_case");
  const req = artifact("requirement");
  const fn = artifact("function");

  it("flags a non-evidence link between a test and a requirement, either way round", () => {
    expect(linksTestToRequirementWithoutEvidence("traces", test, req)).toBe(true);
    expect(linksTestToRequirementWithoutEvidence("allocates", req, test)).toBe(true);
  });

  it("does not flag evidence links, other pairs or an incomplete choice", () => {
    expect(linksTestToRequirementWithoutEvidence("verifies", test, req)).toBe(false);
    expect(linksTestToRequirementWithoutEvidence("validates", req, test)).toBe(false);
    expect(linksTestToRequirementWithoutEvidence("traces", test, fn)).toBe(false);
    expect(linksTestToRequirementWithoutEvidence("traces", fn, req)).toBe(false);
    expect(linksTestToRequirementWithoutEvidence("traces", undefined, req)).toBe(false);
    expect(linksTestToRequirementWithoutEvidence("traces", test, undefined)).toBe(false);
  });

  it("describes the chosen type and warns when it will not prove anything", () => {
    const { rerender } = render(<LinkTypeHint type="traces" from={[fn, test]} to={req} />);
    expect(screen.getByText(/A generic 'is related to'/)).toBeInTheDocument();
    expect(screen.getByText(/A traces link between a test and a requirement is not evidence/)).toBeInTheDocument();
    rerender(<LinkTypeHint type="verifies" from={[test]} to={req} />);
    expect(screen.queryByText(/is not evidence/)).not.toBeInTheDocument();
  });
});
