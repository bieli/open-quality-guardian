import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PID } from "../test/fixtures";
import { renderWithProviders } from "../test/render";
import { db, failNext, hang } from "../test/server";
import { ImpactPanel } from "./ImpactPanel";

describe("ImpactPanel", () => {
  it("summarises and lists what a change touches", async () => {
    renderWithProviders(<ImpactPanel projectId={PID} artifactId="r1" />);
    expect(screen.getByText("Loading impact…")).toBeInTheDocument();
    expect(await screen.findByText(/may affect 1 upstream, 1 downstream, 1 tests, 1 BOM lines/)).toBeInTheDocument();
    const refines = screen.getByText("refines");
    expect(refines.parentElement).toHaveTextContent("· refines");
    expect(refines).toHaveAttribute("title", expect.stringMatching(/^refines: The target states the source in more detail/));
    expect(screen.getByText("STM32H7 MCU")).toBeInTheDocument();
  });

  it("handles missing counts, empty columns, long lists and no BOM", async () => {
    const row = db.impact.downstream[0];
    db.impact = {
      ...db.impact,
      counts: {},
      upstream: [],
      downstream: Array.from({ length: 10 }, (_, i) => ({ ...row, id: `d${i}`, identifier: `D-${i}` })),
      tests: [{ ...db.impact.tests[0] }],
      bom: [],
    };
    renderWithProviders(<ImpactPanel projectId={PID} artifactId="r1" />);
    expect(await screen.findByText(/may affect 0 upstream, 0 downstream, 0 tests, 0 BOM lines/)).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("D-7")).toBeInTheDocument();
    expect(screen.queryByText("D-8")).not.toBeInTheDocument();
    expect(screen.queryByText("BOM")).not.toBeInTheDocument();
    expect(screen.getByText("SYS-V-1").parentElement).not.toHaveTextContent("·");
  });

  it("renders nothing when the preview fails or there is no artifact", async () => {
    failNext("get", "/impact/r1", 404);
    const { container } = renderWithProviders(<ImpactPanel projectId={PID} artifactId="r1" />);
    await screen.findByTestId("location");
    await new Promise((r) => setTimeout(r, 50));
    expect(container.querySelector(".impact-panel")).toBeNull();
    expect(screen.queryByText("Loading impact…")).not.toBeInTheDocument();
  });

  it("does not query without an artifact id", () => {
    hang("get", "/impact/");
    const { container } = renderWithProviders(<ImpactPanel projectId={PID} artifactId="" />);
    expect(container.querySelector(".impact-panel")).toBeNull();
  });
});
