import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { db, failNext, lastCall } from "../test/server";

const open = (mode: "150" | "100" = "150") => renderApp("/projects/p1/tests", { mode, configId: "c-home" });
const row = (identifier: string) => screen.getByRole("cell", { name: identifier }).closest("tr")!;
const ids = () => screen.queryAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[1].textContent);

describe("TestsPage", () => {
  it("lists tests with subjects or notes, responsible, verdict styling and effectivity", async () => {
    open();
    expect(await screen.findByRole("cell", { name: "SYS-V-1" })).toBeInTheDocument();
    expect(ids()).toEqual(["SYS-V-1", "SYS-V-2", "SYS-V-3"]);
    expect(within(row("SYS-V-1")).getByText("bumper, switch")).toBeInTheDocument();
    expect(within(row("SYS-V-2")).getByText("Overcurrent at 2 A")).toBeInTheDocument();
    expect(within(row("SYS-V-1")).getByText("QA")).toBeInTheDocument();
    expect(within(row("SYS-V-2")).getByText("Set responsible")).toBeInTheDocument();
    expect(row("SYS-V-1")).toHaveClass("ok-cell");
    expect(row("SYS-V-2")).toHaveClass("missing");
    expect(row("SYS-V-3").className).toBe("");
    expect(within(row("SYS-V-3")).getByText(/test spec · system_verification · nav=lidar/)).toBeInTheDocument();
    expect(screen.getByText("Page 1 / 1 · 3 tests")).toBeInTheDocument();
  });

  it("is scoped to the active configuration in 100% mode", async () => {
    open("100");
    await screen.findByRole("cell", { name: "SYS-V-1" });
    expect(ids()).toEqual(["SYS-V-1", "SYS-V-2"]);
    expect(lastCall("GET", "/tests").query).toEqual({ config_id: "c-home" });
  });

  it.each([
    ["sys-v-2", ["SYS-V-2"]],
    ["lidar", ["SYS-V-3"]],
    ["qa", ["SYS-V-1"]],
  ])("searches id, title and owner: %s", async (term, expected) => {
    open();
    await screen.findByRole("cell", { name: "SYS-V-1" });
    fireEvent.change(screen.getByPlaceholderText("Filter tests…"), { target: { value: term } });
    expect(ids()).toEqual(expected);
  });

  it("filters by status and says when nothing matches", async () => {
    open();
    await screen.findByRole("cell", { name: "SYS-V-1" });
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "failed" } });
    expect(ids()).toEqual(["SYS-V-2"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "blocked" } });
    expect(screen.getByText("No tests match this filter.")).toBeInTheDocument();
  });

  it.each([
    ["verified", 100],
    ["failed", 30],
    ["blocked", 50],
  ])("setting verdict %s sends progress %i", async (status, progress) => {
    open();
    await screen.findByRole("cell", { name: "SYS-V-3" });
    fireEvent.change(within(row("SYS-V-3")).getByRole("combobox"), { target: { value: status } });
    await waitFor(() => expect(lastCall("PATCH", "/artifacts/t3").body).toEqual({ status, progress }));
  });

  it("bulk verifies or fails the selected tests and then clears the selection", async () => {
    open();
    await screen.findByRole("cell", { name: "SYS-V-1" });
    expect(screen.queryByRole("button", { name: /Bulk verify/ })).not.toBeInTheDocument();
    fireEvent.click(within(row("SYS-V-2")).getByRole("checkbox"));
    fireEvent.click(within(row("SYS-V-3")).getByRole("checkbox"));
    fireEvent.click(within(row("SYS-V-1")).getByRole("checkbox"));
    fireEvent.click(within(row("SYS-V-1")).getByRole("checkbox")); // toggled off again
    fireEvent.click(screen.getByRole("button", { name: "Bulk verify (2)" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Bulk verify/ })).not.toBeInTheDocument());
    expect(lastCall("POST", "/bulk/status").body).toEqual({ artifact_ids: ["t2", "t3"], status: "verified", progress: 100 });

    fireEvent.click(within(row("SYS-V-1")).getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Bulk fail" }));
    await waitFor(() => expect(lastCall("POST", "/bulk/status").body).toEqual({ artifact_ids: ["t1"], status: "failed", progress: 30 }));
  });

  it("pages through long lists and resets to page 1 when filtering", async () => {
    db.artifacts.push(
      ...Array.from({ length: 60 }, (_, i) => ({ ...db.artifacts[12], id: `tx${i}`, identifier: `BULK-${String(i).padStart(2, "0")}` })),
    );
    open();
    await screen.findByText("Page 1 / 2 · 63 tests");
    const prev = screen.getByRole("button", { name: "Previous" });
    const next = screen.getByRole("button", { name: "Next" });
    expect(prev).toBeDisabled();
    fireEvent.click(next);
    expect(screen.getByText("Page 2 / 2 · 63 tests")).toBeInTheDocument();
    expect(ids()).toHaveLength(13);
    expect(next).toBeDisabled();
    fireEvent.click(prev);
    expect(screen.getByText("Page 1 / 2 · 63 tests")).toBeInTheDocument();
    fireEvent.click(next);
    fireEvent.change(screen.getByPlaceholderText("Filter tests…"), { target: { value: "bulk" } });
    expect(screen.getByText("Page 1 / 2 · 60 tests")).toBeInTheDocument();
    fireEvent.click(next);
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "verified" } });
    expect(screen.getByText("Page 1 / 2 · 60 tests")).toBeInTheDocument(); // back on page 1
  });

  it("opens the verification wizard and the editor", async () => {
    open();
    fireEvent.click(await screen.findByRole("cell", { name: "SYS-V-2" }));
    expect(screen.getByRole("heading", { name: "Edit SYS-V-2" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByText("Motor current"));
    expect(screen.getByRole("heading", { name: "Edit SYS-V-2" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: /^Edit/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New test / verdict" }));
    expect(screen.getByRole("heading", { name: "Verification & validation wizard" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Verification & validation wizard" })).not.toBeInTheDocument();
  });

  it("shows load errors", async () => {
    failNext("get", "/tests", 500, "database down");
    open();
    expect(await screen.findByText("database down")).toBeInTheDocument();
  });
});
