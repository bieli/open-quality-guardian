import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { db } from "../test/server";

const open = () => renderApp("/projects/p1/rflp", { mode: "150" });
const view = (k: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${k}`) }));
const column = (eyebrow: string) => screen.getByText(eyebrow).closest(".card") as HTMLElement;
const idsIn = (el: HTMLElement) => within(el).queryAllByText(/./, { selector: ".id" }).map((e) => e.textContent);

describe("RflpPage", () => {
  it("starts on the functional viewpoint", async () => {
    open();
    expect(await screen.findByText("F-NAV")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^F/ })).toHaveClass("on");
    expect(screen.getByText("1 items")).toBeInTheDocument();
    expect(screen.getByText(/Arch · 40%/)).toBeInTheDocument();
  });

  it("splits requirements into stakeholder and system columns and nests children", async () => {
    open();
    await screen.findByText("F-NAV");
    view("R");
    expect(idsIn(column("Stakeholder / customer features"))).toEqual(["CF-1"]);
    expect(idsIn(column("System · software · hardware requirements"))).toEqual(["SYS-1", "SYS-1.1"]);
    expect(screen.getByText("SYS-1.1").closest(".tree-item")).toHaveStyle({ marginLeft: "16px" });
    expect(within(screen.getByText("SYS-1.1").closest(".tree-item") as HTMLElement).getByText(/unassigned · 10% · nav=lidar/)).toBeInTheDocument();
  });

  it("shows search hits whose parent is filtered out (regression: they vanished from the tree)", async () => {
    open();
    await screen.findByText("F-NAV");
    view("R");
    fireEvent.change(screen.getByPlaceholderText("Filter this viewpoint…"), { target: { value: "lidar" } });
    expect(screen.getByText("1 items")).toBeInTheDocument();
    expect(idsIn(column("System · software · hardware requirements"))).toEqual(["SYS-1.1"]);
  });

  it("shows a requirement refining a customer feature (regression: parent in the other column hid it)", async () => {
    db.artifacts[1].parent_id = "cf1";
    open();
    await screen.findByText("F-NAV");
    view("R");
    expect(idsIn(column("System · software · hardware requirements"))).toEqual(["SYS-1", "SYS-1.1"]);
  });

  it("filters by owner and status", async () => {
    open();
    await screen.findByText("F-NAV");
    view("R");
    fireEvent.change(screen.getByPlaceholderText("Filter this viewpoint…"), { target: { value: "product owner" } });
    expect(idsIn(column("Stakeholder / customer features"))).toEqual(["CF-1"]);
    expect(within(column("System · software · hardware requirements")).getByText("Nothing captured in this viewpoint yet.")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Filter this viewpoint…"), { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "in_progress" } });
    expect(screen.getByText("1 items")).toBeInTheDocument();
  });

  it("splits physical items into software and hardware", async () => {
    open();
    await screen.findByText("F-NAV");
    view("P");
    expect(idsIn(column("Software architecture"))).toEqual(["SWC-1"]);
    expect(idsIn(column("Hardware architecture"))).toEqual(["HW-1"]);
  });

  it("falls back to component kinds when domains are unusual", async () => {
    db.artifacts = db.artifacts.map((a) => (a.viewpoint === "P" ? { ...a, domain: "mechanical" } : a));
    open();
    await screen.findByText("F-NAV");
    view("P");
    expect(idsIn(column("Software architecture"))).toEqual(["SWC-1"]);
    expect(idsIn(column("Hardware architecture"))).toEqual(["HW-1"]);
  });

  it.each([
    ["R", "Requirement wizard"],
    ["F", "Function wizard"],
    ["L", "Logical architecture wizard"],
    ["P", "Physical architecture wizard"],
  ])("Add to %s opens the matching wizard", async (k, title) => {
    open();
    await screen.findByText("F-NAV");
    view(k);
    fireEvent.click(screen.getByRole("button", { name: `Add to ${k}` }));
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: title })).not.toBeInTheDocument();
  });

  it("opens the editor for a clicked item, child clicks open the child only", async () => {
    open();
    await screen.findByText("F-NAV");
    view("L");
    fireEvent.click(screen.getByText("Sense block"));
    expect(screen.getByRole("heading", { name: "Edit L-SENSE" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    view("R");
    fireEvent.click(screen.getByText("LiDAR range"));
    expect(screen.getByRole("heading", { name: "Edit SYS-1.1" })).toBeInTheDocument();
  });
});
