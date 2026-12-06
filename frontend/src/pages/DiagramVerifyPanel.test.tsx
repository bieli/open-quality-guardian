import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import type { Diagram, DiagramAnalysis, DiagramGenerateResult } from "../types";

vi.mock("../api", () => ({
  api: {
    analyzeDiagram: vi.fn(),
    generateDiagramVerifications: vi.fn(),
  },
}));

import { api } from "../api";
import { DiagramVerifyPanel } from "./DiagramsPage";

const mocked = vi.mocked(api);

const diagram: Diagram = {
  id: "d1",
  identifier: "F-TA",
  title: "Terrain",
  description: "",
  lanes: [{ id: "warn", title: "Warn" }],
  nodes: [
    { id: "s", lane: "warn", label: "Start", kind: "start", x: 0, y: 0 },
    { id: "calc", lane: "warn", label: "Calculate", kind: "action", x: 0, y: 0 },
    { id: "dec", lane: "warn", label: "distance < threshold", kind: "decision", x: 0, y: 0 },
  ],
  edges: [],
  notes: [],
};

const analysis: DiagramAnalysis = {
  node_count: 3,
  edge_count: 2,
  decision_count: 1,
  action_count: 1,
  reachable: 3,
  issues: [{ severity: "warning", code: "unlabeled_branch", node_id: "dec", detail: "Decision has unlabeled edge(s)" }],
  decisions: [],
  steps: [],
};

function renderPanel(props: { unsaved?: boolean; d?: Diagram } = {}) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrap = (ui: ReactNode) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(wrap(<DiagramVerifyPanel projectId="p1" diagram={props.d ?? diagram} unsaved={props.unsaved} />));
  return {
    ...view,
    rerenderWith: (next: { unsaved?: boolean; d?: Diagram }) =>
      view.rerender(wrap(<DiagramVerifyPanel projectId="p1" diagram={next.d ?? diagram} unsaved={next.unsaved} />)),
  };
}

const analyzeBtn = () => screen.getByRole("button", { name: /Analyze CFG/ });
const generateBtn = () => screen.getByRole("button", { name: /Create \/ re-create tests/ });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DiagramVerifyPanel", () => {
  it("blocks analysis and generation while the diagram has unsaved changes (fix #5)", () => {
    const { rerenderWith } = renderPanel({ unsaved: true });
    expect(screen.getByRole("status")).toHaveTextContent(/unsaved changes/);
    expect(analyzeBtn()).toBeDisabled();
    expect(generateBtn()).toBeDisabled();

    rerenderWith({ unsaved: false });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(analyzeBtn()).toBeEnabled();
    expect(generateBtn()).toBeEnabled();
  });

  it("shows the analysis summary and issues", async () => {
    mocked.analyzeDiagram.mockResolvedValue(analysis);
    renderPanel();
    fireEvent.click(analyzeBtn());
    expect(await screen.findByText("3 nodes")).toBeInTheDocument();
    expect(screen.getByText("1 decisions")).toBeInTheDocument();
    expect(screen.getByText("Decision has unlabeled edge(s)")).toHaveClass("warning");
    expect(mocked.analyzeDiagram).toHaveBeenCalledWith("p1", "d1", []);
  });

  it("shows API errors", async () => {
    mocked.analyzeDiagram.mockRejectedValue(new Error("boom"));
    renderPanel();
    fireEvent.click(analyzeBtn());
    expect(await screen.findByText("boom")).toBeInTheDocument();
  });

  it("generates with the chosen mode and reports protected tests", async () => {
    const result: DiagramGenerateResult = {
      mode: "conditions",
      analysis,
      obligations: Array.from({ length: 14 }, (_, i) => ({
        obligation_kind: "boundary",
        obligation_key: `k${i}`,
        title: `Corner case ${i}`,
        detail: "",
      })),
      created: [],
      updated: [],
      obsolete: ["DG-1"],
      skipped_verified: ["DG-2"],
      counts: { obligations: 14, created: 10, updated: 4, obsolete: 1, skipped_verified: 1 },
    };
    mocked.generateDiagramVerifications.mockResolvedValue(result);
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /Conditions/ }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(generateBtn());

    await waitFor(() =>
      expect(mocked.generateDiagramVerifications).toHaveBeenCalledWith("p1", "d1", {
        mode: "conditions",
        selected_step_ids: [],
        include_boundaries: false,
        replace_drafts: true,
      }),
    );
    expect(await screen.findByText(/1 obsolete/)).toBeInTheDocument();
    expect(screen.getByText(/1 verified\/failed kept/)).toBeInTheDocument();
    expect(screen.getByText("…and 2 more")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "V&V tests" })).toHaveAttribute("href", "/projects/p1/tests");
  });

  it("requires a step selection in steps mode", async () => {
    mocked.generateDiagramVerifications.mockResolvedValue({
      mode: "steps",
      analysis,
      obligations: [],
      created: [],
      updated: [],
      obsolete: [],
      skipped_verified: [],
      counts: { obligations: 0, created: 0, updated: 0, obsolete: 0, skipped_verified: 0 },
    });
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Selected steps/ }));
    expect(generateBtn()).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Start/ })).not.toBeInTheDocument(); // start is not selectable

    expect(screen.getByRole("group", { name: "Select steps to verify" })).toBeInTheDocument();
    const calc = screen.getByRole("button", { name: "Calculate · action" });
    fireEvent.click(calc);
    expect(calc).toHaveAttribute("aria-pressed", "true");
    expect(calc).toHaveClass("ok");
    fireEvent.click(screen.getByRole("button", { name: "distance < threshold · decision" }));
    fireEvent.click(calc); // toggle off again
    expect(calc).toHaveAttribute("aria-pressed", "false");
    // Clicking the caption must not toggle a step (it did while the picker was a <label>).
    fireEvent.click(screen.getByText("Select steps to verify"));
    expect(calc).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(generateBtn());
    await waitFor(() =>
      expect(mocked.generateDiagramVerifications).toHaveBeenCalledWith("p1", "d1", {
        mode: "steps",
        selected_step_ids: ["dec"],
        include_boundaries: false,
        replace_drafts: true,
      }),
    );
    expect(await screen.findByText(/0 obligations/)).toBeInTheDocument();
    expect(screen.queryByText(/obsolete/)).not.toBeInTheDocument();
  });

  it("labels unnamed steps by id", () => {
    renderPanel({ d: { ...diagram, nodes: [{ ...diagram.nodes[1], label: "" }] } });
    fireEvent.click(screen.getByRole("button", { name: /Selected steps/ }));
    expect(screen.getByRole("button", { name: `${diagram.nodes[1].id} · ${diagram.nodes[1].kind}` })).toBeInTheDocument();
  });

  it("says so when a diagram has no selectable steps", () => {
    renderPanel({ d: { ...diagram, nodes: [diagram.nodes[0]] } });
    fireEvent.click(screen.getByRole("button", { name: /Selected steps/ }));
    expect(screen.getByText(/No action \/ decision steps/)).toBeInTheDocument();
  });

  it("resets its state when another diagram is shown", async () => {
    mocked.analyzeDiagram.mockResolvedValue(analysis);
    const { rerenderWith } = renderPanel();
    fireEvent.click(analyzeBtn());
    expect(await screen.findByText("3 nodes")).toBeInTheDocument();
    rerenderWith({ d: { ...diagram, id: "d2" } });
    expect(screen.queryByText("3 nodes")).not.toBeInTheDocument();
  });
});
