import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { db, failNext, lastCall } from "../test/server";

const open = (mode: "150" | "100" = "150") => renderApp("/projects/p1/artifacts", { mode, configId: "c-home" });
const tree = () => screen.getByText("Configured structure").closest(".architect-tree") as HTMLElement;
const inspector = () => screen.getByText(/./, { selector: ".architect-inspector .eyebrow" }).closest(".architect-inspector") as HTMLElement;
const pick = (identifier: string) => fireEvent.click(within(tree()).getByText(identifier, { selector: ".id" }));

describe("ArtifactsPage", () => {
  it("shows the configured structure as a tree, defaulting to the 3D model", async () => {
    open();
    await within(tree()).findByText("Housing");
    const ids = within(tree()).getAllByText(/./, { selector: ".id" }).map((e) => e.textContent);
    expect(ids).toEqual(["SWC-1", "HW-1", "CAD-1", "M3D-1", "SCH-1", "PCB-1", "SPEC-1", "STM32H7", "RPLIDAR"]);
    expect(within(tree()).getByText("M3D-1").closest("button")).toHaveClass("on");
    expect(within(inspector()).getByRole("heading", { name: "Robot model" })).toBeInTheDocument();
    expect(within(inspector()).getByText("common")).toBeInTheDocument(); // no description -> effectivity
  });

  it("follows the 100% configuration", async () => {
    open("100");
    await within(tree()).findByText("Housing");
    expect(within(tree()).queryByText("HW-1")).not.toBeInTheDocument();
    expect(within(tree()).queryByText("RPLIDAR")).not.toBeInTheDocument();
    expect(lastCall("GET", "/bom").query).toEqual({ config_id: "c-home" });
  });

  it("inspects each kind of design artifact", async () => {
    open();
    await within(tree()).findByText("Housing");

    pick("CAD-1");
    expect(within(inspector()).getByText("Upper shell")).toBeInTheDocument();
    expect(within(inspector()).getByText("CAD CAD-1: STEP · mass 3200 g · ⌀ 350 mm")).toBeInTheDocument();

    pick("SPEC-1");
    expect(within(inspector()).getByRole("row", { name: "runtime_min 90" })).toBeInTheDocument();

    pick("SCH-1");
    expect(within(inspector()).getByText("NETS VBAT GND")).toBeInTheDocument();
    expect(within(inspector()).getByText(/U1\s+STM32 · LQFP/)).toBeInTheDocument();

    pick("PCB-1");
    expect(within(inspector()).getByText("LAYERS F.Cu · B.Cu")).toBeInTheDocument();
    expect(within(inspector()).getByText("BOARD 100 × 80 mm")).toBeInTheDocument();
    expect(within(inspector()).getByText("DRC errors 0")).toBeInTheDocument();

    pick("HW-1");
    expect(within(inspector()).getByText(/unassigned · 10% · sku=pro/)).toBeInTheDocument();

    pick("SWC-1");
    expect(within(inspector()).getByText(/SW lead · 10% · common/)).toBeInTheDocument();
  });

  it("tolerates a PCB without layout data and an empty schematic", async () => {
    db.artifacts = db.artifacts.map((a) => (a.kind === "kicad_pcb" || a.kind === "kicad_sch" ? { ...a, extra: {} } : a));
    open();
    await within(tree()).findByText("Housing");
    pick("PCB-1");
    expect(within(inspector()).getByText("DRC errors –")).toBeInTheDocument();
    expect(within(inspector()).getByText("LAYERS")).toBeInTheDocument();
    pick("SCH-1");
    expect(within(inspector()).getByText("NETS")).toBeInTheDocument();
  });

  it("falls back to the first structure item without a 3D model, and handles an empty configuration", async () => {
    db.artifacts = db.artifacts.filter((a) => a.kind !== "model_3d");
    const { unmount } = open();
    await within(tree()).findByText("Housing");
    expect(within(inspector()).getByRole("heading", { name: "Planner" })).toBeInTheDocument();
    unmount();

    db.artifacts = [];
    db.bom = [];
    open();
    expect(await screen.findByText("Nothing in this configuration yet.")).toBeInTheDocument();
    expect(screen.getByText("Select a structure node or BOM line.")).toBeInTheDocument();
  });

  it("inspects and removes BOM lines", async () => {
    open();
    await within(tree()).findByText("MCU");
    fireEvent.click(within(tree()).getByText("RPLIDAR"));
    expect(within(tree()).getByText("RPLIDAR").closest("button")).toHaveClass("on");
    expect(within(inspector()).getByRole("heading", { name: "LiDAR module" })).toBeInTheDocument();
    expect(within(inspector()).getByRole("row", { name: "Supplier Slamtec" })).toBeInTheDocument();
    expect(within(inspector()).getByRole("row", { name: "Effectivity sku=pro" })).toBeInTheDocument();
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(within(inspector()).getByRole("heading", { name: "Robot model" })).toBeInTheDocument());
    expect(lastCall("DELETE", "/bom/b2")).toBeTruthy();
  });

  it("opens the editor from the inspector", async () => {
    open();
    await within(tree()).findByText("Housing");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("heading", { name: "Edit M3D-1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Edit M3D-1" })).not.toBeInTheDocument();
  });

  it("adds a BOM line", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Add BOM line" }));
    fireEvent.change(screen.getByLabelText("MPN"), { target: { value: "TMC2209" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Driver" } });
    fireEvent.change(screen.getByLabelText("Qty"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "mechanical" } });
    fireEvent.change(screen.getByLabelText("Supplier"), { target: { value: "Trinamic" } });
    fireEvent.click(screen.getByRole("button", { name: "Add part" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "BOM line" })).not.toBeInTheDocument());
    expect(lastCall("POST", "/bom").body).toEqual({
      part_number: "TMC2209",
      name: "Driver",
      qty: 2,
      unit: "ea",
      category: "mechanical",
      supplier: "Trinamic",
    });
  });

  it("shows BOM errors and closes on cancel", async () => {
    failNext("post", "/bom", 409, "Duplicate MPN");
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Add BOM line" }));
    fireEvent.submit(screen.getByRole("heading", { name: "BOM line" }).closest("form")!);
    expect(await screen.findByText("Duplicate MPN")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "BOM line" })).not.toBeInTheDocument();
  });

  it.each([
    ["specification", "product", "system_req", {}],
    ["cad", "mechanical", "hw_detailed_design", { format: "STEP" }],
    ["kicad_sch", "electrical", "hw_detailed_design", { components: [], nets: [] }],
    ["kicad_pcb", "electrical", "hw_detailed_design", { layers: ["F.Cu", "B.Cu"], size_mm: [100, 80], drc_errors: 0 }],
    ["electrical", "electrical", "hw_detailed_design", {}],
  ])("adds a %s design artifact with matching defaults", async (kind, domain, v_node_key, extra) => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Add CAD / KiCad / spec" }));
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "cad" } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: kind } });
    fireEvent.change(screen.getByLabelText("ID"), { target: { value: "D-1" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Design" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "d" } });
    fireEvent.click(screen.getByRole("button", { name: "Add artifact" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Design artifact" })).not.toBeInTheDocument());
    expect(lastCall("POST", "/artifacts").body).toEqual({
      identifier: "D-1",
      title: "Design",
      kind,
      domain,
      v_node_key,
      description: "d",
      viewpoint: "A",
      status: "draft",
      progress: 20,
      extra,
    });
  });

  it("shows design artifact errors", async () => {
    failNext("post", "/artifacts", 409, "Identifier exists");
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Add CAD / KiCad / spec" }));
    fireEvent.submit(screen.getByRole("heading", { name: "Design artifact" }).closest("form")!);
    expect(await screen.findByText("Identifier exists")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("heading", { name: "Design artifact" })).not.toBeInTheDocument();
  });
});
