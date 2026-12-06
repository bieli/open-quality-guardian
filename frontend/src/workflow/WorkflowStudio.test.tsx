import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/render";
import { http } from "msw";
import { db, hang, lastCall, server } from "../test/server";
import { DND_MIME } from "./convert";

async function openStudio() {
  const view = renderApp("/projects/p1/diagrams", { mode: "150" });
  await screen.findByText("distance < threshold");
  // Let React Flow finish measuring and emit its initial (empty) selection, as it does long before a user clicks.
  await act(() => new Promise((r) => setTimeout(r, 30)));
  const c = view.container;
  return {
    ...view,
    nodeIds: () => [...c.querySelectorAll(".react-flow__node")].map((n) => n.getAttribute("data-id")),
    edgeIds: () => [...c.querySelectorAll(".react-flow__edge")].map((n) => n.getAttribute("data-id")),
    node: (id: string) => c.querySelector(`.react-flow__node[data-id="${id}"]`) as HTMLElement,
    edge: (id: string) => c.querySelector(`.react-flow__edge[data-id="${id}"]`) as HTMLElement,
    canvas: () => c.querySelector(".wf-canvas") as HTMLElement,
    inspector: () => c.querySelector(".wf-inspector") as HTMLElement,
    banner: () => c.querySelector(".diagram-verify .banner.warning"),
  };
}
const paletteItem = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label}`) });
const saveBtn = () => screen.getByRole("button", { name: /^(Save workflow|Saved|Saving…)$/ });

describe("DiagramsPage", () => {
  it("shows linked context and starts clean", async () => {
    await openStudio();
    expect(screen.getByText("Linked context: Safety ISO 13849 · Plain note")).toBeInTheDocument();
    expect(saveBtn()).toHaveTextContent("Saved");
    expect(saveBtn()).toBeDisabled();
    expect(screen.getByText("Select a step or a connection. Drag from the left palette onto a swimlane.")).toBeInTheDocument();
    expect(screen.queryByText(/Drag a Start or Action from the left/)).not.toBeInTheDocument();
  });

  it("switches between diagrams", async () => {
    db.diagrams.push({ ...db.diagrams[0], id: "f2", identifier: "F-DOCK", title: "Dock", nodes: [], edges: [], notes: [] });
    const s = await openStudio();
    fireEvent.click(screen.getByRole("button", { name: "F-DOCK Dock" }));
    await waitFor(() => expect(s.nodeIds()).toEqual(["lane-warn"]));
    expect(screen.getByRole("button", { name: "F-DOCK Dock" })).toHaveClass("ok");
    expect(screen.queryByText(/Linked context/)).not.toBeInTheDocument();
    expect(screen.getByText(/Drag a Start or Action from the left/)).toBeInTheDocument();
  });

  it("explains how to start when there are no diagrams, and opens the function wizard", async () => {
    db.diagrams = [];
    renderApp("/projects/p1/diagrams", { mode: "150" });
    expect(await screen.findByText(/No functional diagrams on this product yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New function diagram" }));
    expect(screen.getByRole("heading", { name: "Function wizard" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Function wizard" })).not.toBeInTheDocument();
  });

  it("shows a loading state", async () => {
    hang("get", "/diagrams");
    renderApp("/projects/p1/diagrams", { mode: "150" });
    expect(await screen.findByText("Loading diagrams…")).toBeInTheDocument();
  });
});

describe("WorkflowStudio", () => {
  it("adds a step from the palette, renames it, and saves the whole diagram", async () => {
    const s = await openStudio();
    fireEvent.click(s.node("s")); // something else selected first
    fireEvent.click(paletteItem("Action"));
    const added = s.nodeIds().find((id) => id!.startsWith("action-"))!;
    expect(s.node(added)).toHaveTextContent("New action");
    // regression: the new step is selected (highlight + inspector), and the previous selection is dropped
    await waitFor(() => expect(s.node(added)).toHaveClass("selected"));
    expect(s.node("s")).not.toHaveClass("selected");
    expect(within(s.inspector()).getByLabelText("Step name")).toHaveValue("New action");
    expect(within(s.inspector()).getByText("Kind: action")).toBeInTheDocument();
    expect(s.banner()).toBeInTheDocument(); // verify panel warns about unsaved edits
    fireEvent.change(within(s.inspector()).getByLabelText("Step name"), { target: { value: "Brake" } });
    expect(s.node(added)).toHaveTextContent("Brake");

    fireEvent.click(saveBtn());
    await waitFor(() => expect(saveBtn()).toHaveTextContent("Saved"));
    const body = lastCall("PUT", "/diagrams/f1").body;
    expect(body).toMatchObject({ identifier: "F-NAV", title: "Navigate", notes: db.diagrams[0].notes });
    expect(body.nodes.map((n: { label: string }) => n.label)).toEqual(["Start", "distance < threshold", "end", "Brake"]);
    expect(body.nodes.at(-1)).toMatchObject({ kind: "action", lane: "warn" });
    expect(s.banner()).toBeNull();
  });

  it("saving updates only that diagram and keeps the other one intact", async () => {
    db.diagrams.push({ ...db.diagrams[0], id: "f2", identifier: "F-DOCK", title: "Dock", notes: [] });
    await openStudio();
    fireEvent.click(paletteItem("Action"));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(saveBtn()).toHaveTextContent("Saved"));
    expect(lastCall("PUT", "/diagrams/f1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "F-DOCK Dock" })).toBeInTheDocument();
  });

  it("shows saving progress", async () => {
    const s = await openStudio();
    server.use(http.put("*/diagrams/f1", () => new Promise<Response>(() => undefined)));
    fireEvent.click(paletteItem("Start"));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(saveBtn()).toHaveTextContent("Saving…"));
    expect(saveBtn()).toBeDisabled();
    expect(s.nodeIds()).toHaveLength(5);
  });

  it("palette items work from the keyboard", async () => {
    const s = await openStudio();
    fireEvent.keyDown(paletteItem("Start"), { key: "Enter" });
    fireEvent.keyDown(paletteItem("End"), { key: " " });
    fireEvent.keyDown(paletteItem("Decision"), { key: "a" });
    expect(s.nodeIds().filter((id) => /^(start|end|decision)-/.test(id!)).map((id) => id!.split("-")[0])).toEqual(["start", "end"]);
  });

  it("adds lanes, drops steps into the selected lane and deletes a lane with its steps", async () => {
    const s = await openStudio();
    fireEvent.click(screen.getByRole("button", { name: /Lane/ }));
    const lane = s.nodeIds().find((id) => id!.startsWith("lane-") && id !== "lane-warn")!;
    expect(s.node(lane)).toHaveTextContent("Partition 2");

    fireEvent.click(s.node(lane));
    await waitFor(() => expect(within(s.inspector()).getByLabelText("Lane name")).toHaveValue("Partition 2"));
    expect(within(s.inspector()).queryByText(/Kind:/)).not.toBeInTheDocument();
    fireEvent.change(within(s.inspector()).getByLabelText("Lane name"), { target: { value: "Act" } });
    expect(s.node(lane)).toHaveTextContent("Act");

    fireEvent.click(paletteItem("Join / sync"));
    const sync = s.nodeIds().find((id) => id!.startsWith("sync-"))!;
    expect(s.node(sync).parentElement).toBeTruthy();
    fireEvent.click(s.node(lane));
    await waitFor(() => expect(within(s.inspector()).getByLabelText("Lane name")).toBeInTheDocument());
    fireEvent.click(within(s.inspector()).getByRole("button", { name: "Delete" }));
    expect(s.nodeIds()).toEqual(["lane-warn", "s", "dec", "e"]);
    expect(screen.getByText("Select a step or a connection. Drag from the left palette onto a swimlane.")).toBeInTheDocument();
  });

  it("places steps without a parent once every lane is gone", async () => {
    const s = await openStudio();
    fireEvent.click(s.node("lane-warn"));
    await waitFor(() => expect(within(s.inspector()).getByLabelText("Lane name")).toBeInTheDocument());
    fireEvent.click(within(s.inspector()).getByRole("button", { name: "Delete" }));
    expect(s.nodeIds()).toEqual([]);
    expect(screen.getByText(/Drag a Start or Action from the left/)).toBeInTheDocument();
    fireEvent.click(paletteItem("Start"));
    await waitFor(() => expect(s.nodeIds()).toHaveLength(1));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(lastCall("PUT", "/diagrams/f1").body).toMatchObject({ lanes: [] }));
    expect(lastCall("PUT", "/diagrams/f1").body.nodes).toEqual([expect.objectContaining({ kind: "start", lane: "main" })]);
  });

  it("placing a step deselects a selected connection", async () => {
    const s = await openStudio();
    await waitFor(() => expect(s.edgeIds()).toHaveLength(2));
    fireEvent.click(s.edge("dec-e-1"));
    await within(s.inspector()).findByLabelText("Flow label (yes / no / signal)");
    fireEvent.click(paletteItem("Action"));
    await waitFor(() => expect(within(s.inspector()).getByLabelText("Step name")).toHaveValue("New action"));
    expect(s.edge("dec-e-1")).not.toHaveClass("selected");
  });

  it("deleting a step removes its connections", async () => {
    const s = await openStudio();
    fireEvent.click(s.node("dec"));
    await waitFor(() => expect(within(s.inspector()).getByLabelText("Step name")).toHaveValue("distance < threshold"));
    fireEvent.click(within(s.inspector()).getByRole("button", { name: "Delete" }));
    expect(s.nodeIds()).toEqual(["lane-warn", "s", "e"]);
    await waitFor(() => expect(s.edgeIds()).toEqual([]));
    expect(saveBtn()).toBeEnabled();
  });

  it("labels and removes a connection", async () => {
    const s = await openStudio();
    await waitFor(() => expect(s.edgeIds()).toHaveLength(2));
    fireEvent.click(s.edge("dec-e-1"));
    const input = await within(s.inspector()).findByLabelText("Flow label (yes / no / signal)");
    expect(input).toHaveValue("yes");
    fireEvent.change(input, { target: { value: "no" } });
    await waitFor(() => expect(s.edge("dec-e-1")).toHaveTextContent("no"));
    fireEvent.click(within(s.inspector()).getByRole("button", { name: "Remove connection" }));
    await waitFor(() => expect(s.edgeIds()).toEqual(["s-dec-0"]));

    fireEvent.click(s.edge("s-dec-0"));
    expect(await within(s.inspector()).findByLabelText("Flow label (yes / no / signal)")).toHaveValue("");
  });

  it("accepts dropped palette steps and ignores foreign drops", async () => {
    const s = await openStudio();
    const setData = vi.fn();
    const dataTransfer = { setData, effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(paletteItem("Decision"), { dataTransfer });
    expect(setData).toHaveBeenCalledWith(DND_MIME, "decision");
    expect(dataTransfer.effectAllowed).toBe("move");

    fireEvent.dragOver(s.canvas(), { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("move");

    const drop = (data: Record<string, string>) =>
      fireEvent.drop(s.canvas(), { clientX: 120, clientY: 160, dataTransfer: { getData: (t: string) => data[t] ?? "" } });
    drop({ [DND_MIME]: "decision" });
    drop({ "text/plain": "end" });
    drop({ "text/plain": "<script>" });
    drop({});
    const added = s.nodeIds().filter((id) => /^(decision|end)-/.test(id!));
    expect(added.map((id) => id!.split("-")[0])).toEqual(["decision", "end"]);
    expect(s.node(added[0]!)).toHaveTextContent("condition?");
  });

  it("arranging marks the diagram dirty", async () => {
    await openStudio();
    fireEvent.click(screen.getByRole("button", { name: /Arrange/ }));
    expect(saveBtn()).toHaveTextContent("Save workflow");
  });

  it("canvas changes count as edits only after the initial measuring settles", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const s = await openStudio();
      fireEvent.click(s.node("s"));
      expect(saveBtn()).toHaveTextContent("Saved"); // selection is not an edit
      act(() => vi.advanceTimersByTime(800));
      fireEvent.click(s.node("dec")); // still only selection changes
      fireEvent.click(s.edge("s-dec-0"));
      fireEvent.click(s.node("s"));
      expect(saveBtn()).toHaveTextContent("Saved");
      fireEvent.keyDown(s.node("s"), { key: "Delete" });
      await waitFor(() => expect(s.nodeIds()).not.toContain("s"));
      expect(saveBtn()).toHaveTextContent("Save workflow");
    } finally {
      vi.useRealTimers();
    }
  });
});
