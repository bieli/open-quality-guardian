import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { db, hang, failNext, lastCall } from "../test/server";


const open = () => renderApp("/projects/p1/traceability", { mode: "150" });
const matrixTable = () => screen.getAllByRole("table")[0];
const matrixRows = () => within(matrixTable()).getAllByRole("row").slice(1);

describe("TraceabilityPage", () => {
  it("shows linked items, missing links and gap counts", async () => {
    open();
    await screen.findByText("1 gap");
    const [connected, gap] = matrixRows();
    expect(connected).toHaveTextContent("F-NAV Navigate");
    expect(connected).toHaveTextContent("connected");
    expect(connected.className).toBe("");
    expect(gap).toHaveTextContent("— links missing");
    expect(gap).toHaveTextContent("1 gap");
    expect(gap).toHaveClass("missing");
  });

  it("filters by text and by gaps only", async () => {
    open();
    await screen.findByText("1 gap");
    fireEvent.change(screen.getByPlaceholderText("Filter requirements…"), { target: { value: "avoid" } });
    expect(matrixRows()).toHaveLength(1);
    fireEvent.change(screen.getByPlaceholderText("Filter requirements…"), { target: { value: "sys-1" } });
    expect(matrixRows()[0]).toHaveTextContent("SYS-1");
    fireEvent.click(screen.getByRole("checkbox", { name: "Gaps only" }));
    expect(screen.getByText("No requirements match this filter.")).toBeInTheDocument();
  });

  it("pages a large matrix", async () => {
    db.matrix.rows = Array.from({ length: 45 }, (_, i) => ({ ...db.matrix.rows[1], id: `m${i}`, identifier: `REQ-${i}` }));
    open();
    await screen.findByText("Page 1 / 2 · 45 rows");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(matrixRows()).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
  });

  it("lists and removes links", async () => {
    open();
    await screen.findByText("All links (2)");
    const links = within(screen.getAllByRole("table")[1]).getAllByRole("row").slice(1);
    expect(links[1]).toHaveTextContent("SYS-V-1 Bumper testverifiesSYS-1 Detect obstacles");
    fireEvent.click(within(links[0]).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(lastCall("DELETE", "/traceability/lk1")).toBeTruthy());
  });

  it("opens and closes the link wizard", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Add link" }));
    expect(screen.getByRole("heading", { name: "Add traceability link" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Add traceability link" })).not.toBeInTheDocument();
  });

  it("shows matrix load errors", async () => {
    failNext("get", "/trace-matrix", 500, "matrix broke");
    open();
    expect(await screen.findByText("matrix broke")).toBeInTheDocument();
  });
});

describe("BulkLinkModal", () => {
  async function openBulk() {
    open();
    await screen.findByText("1 gap");
    fireEvent.click(screen.getByRole("button", { name: "Bulk link" }));
    return screen.getByRole("heading", { name: "Bulk link" }).closest("form")!;
  }

  it("needs sources and a target, then links them all and closes", async () => {
    const form = await openBulk();
    const submit = within(form).getByRole("button", { name: "Link 0" });
    expect(submit).toBeDisabled();
    const sources = within(form).getByPlaceholderText("Search and add…");
    fireEvent.change(sources, { target: { value: "SYS-1" } });
    fireEvent.click(await within(form).findByRole("button", { name: /^SYS-1 Detect/ }));
    fireEvent.change(sources, { target: { value: "SYS-1.1" } });
    fireEvent.keyDown(sources, { key: "Enter" });
    expect(within(form).getByRole("button", { name: "Link 2" })).toBeDisabled();
    fireEvent.change(within(form).getByRole("combobox", { name: "Link type" }), { target: { value: "satisfies" } });
    const target = within(form).getByRole("group", { name: "Target" });
    fireEvent.click(within(target).getByRole("button"));
    fireEvent.click(within(target).getByRole("button", { name: /^CF-1 / }));
    fireEvent.click(within(form).getByRole("button", { name: "Link 2" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Bulk link" })).not.toBeInTheDocument());
    expect(lastCall("POST", "/bulk/links").body).toEqual({ source_ids: ["r1", "r11"], target_id: "cf1", link_type: "satisfies" });
  });

  async function readyToSubmit() {
    const form = await openBulk();
    fireEvent.change(within(form).getByPlaceholderText("Search and add…"), { target: { value: "SYS-1.1" } });
    fireEvent.keyDown(within(form).getByPlaceholderText("Search and add…"), { key: "Enter" });
    const target = within(form).getByRole("group", { name: "Target" });
    fireEvent.click(within(target).getByRole("button"));
    fireEvent.click(within(target).getByRole("button", { name: /^CF-1 / }));
    return form;
  }

  it("shows a pending label while linking", async () => {
    hang("post", "/bulk/links");
    const form = await readyToSubmit();
    fireEvent.submit(form);
    expect(await within(form).findByRole("button", { name: "Linking…" })).toBeDisabled();
  });

  it("keeps the modal open on errors", async () => {
    failNext("post", "/bulk/links", 400, "Duplicate link");
    const form = await readyToSubmit();
    fireEvent.submit(form);
    expect(await within(form).findByText("Duplicate link")).toBeInTheDocument();
  });

  it("offers no artifacts while they are still loading", async () => {
    hang("get", "/artifacts");
    open();
    await screen.findByText("1 gap");
    fireEvent.click(screen.getByRole("button", { name: "Bulk link" }));
    const form = screen.getByRole("heading", { name: "Bulk link" }).closest("form")!;
    fireEvent.change(within(form).getByPlaceholderText("Search and add…"), { target: { value: "SYS" } });
    expect(within(form).getByText("No matches")).toBeInTheDocument();
  });

  it.each(["Close", "Cancel"])("closes with %s, from the backdrop, but not when clicking inside", async (name) => {
    let form = await openBulk();
    fireEvent.click(within(form).getByText("Scale"));
    expect(form).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name }));
    expect(screen.queryByRole("heading", { name: "Bulk link" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bulk link" }));
    form = screen.getByRole("heading", { name: "Bulk link" }).closest("form")!;
    fireEvent.click(form.parentElement!);
    expect(screen.queryByRole("heading", { name: "Bulk link" })).not.toBeInTheDocument();
  });
});
