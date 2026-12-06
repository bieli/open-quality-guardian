import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { location, renderApp, renderWithProviders } from "../test/render";
import { GlobalSearch } from "./GlobalSearch";
import { db, failNext, hang, lastCall } from "../test/server";

const input = () => screen.getByPlaceholderText("Search thread… (Ctrl/⌘ K)");
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const box = () => input().closest(".global-search")!;

async function search(term = "sys") {
  renderApp("/projects/p1", { mode: "100", configId: "c-home" });
  await screen.findByText("AuroraVac");
  type(term);
  await screen.findByText("Detect obstacles", { selector: ".global-search-panel span" });
}

describe("GlobalSearch", () => {
  it("waits for two characters, then searches in the active configuration", async () => {
    renderApp("/projects/p1", { mode: "100", configId: "c-home" });
    await screen.findByText("AuroraVac");
    expect(box()).not.toHaveClass("open");
    type("s");
    expect(box()).toHaveClass("open");
    await new Promise((r) => setTimeout(r, 250));
    expect(screen.queryByText("Detect obstacles", { selector: ".global-search-panel span" })).not.toBeInTheDocument();
    type("sys");
    await screen.findByText("Detect obstacles", { selector: ".global-search-panel span" });
    expect(lastCall("GET", "/search").query).toEqual({ q: "sys", config_id: "c-home" });
  });

  it.each([
    ["SYS-1", "/projects/p1/rflp"],
    ["F-NAV", "/projects/p1/diagrams"],
    ["SYS-V-1", "/projects/p1/tests"],
    ["CAD-1", "/projects/p1/artifacts"],
    ["ODD-1", "/projects/p1/rflp"],
  ])("opens the page for artifact %s and clears the box", async (identifier, path) => {
    await search();
    fireEvent.click(screen.getByText(identifier, { selector: ".global-search-panel .mono" }));
    expect(location()).toBe(path);
    expect(input()).toHaveValue("");
  });

  it("opens BOM hits on the artifacts page and findings on the report", async () => {
    await search();
    fireEvent.click(screen.getByText("STM32H7"));
    expect(location()).toBe("/projects/p1/artifacts");
    type("sys");
    fireEvent.click(await screen.findByText("SYS-1.1 has no owner", { selector: ".global-search-panel span" }));
    expect(location()).toBe("/projects/p1/report");
  });

  it("says when nothing matches", async () => {
    db.search = { query: "", artifacts: [], bom: [], findings: [] };
    renderApp("/projects/p1", { mode: "150" });
    await screen.findByText("AuroraVac");
    type("zz");
    expect(await screen.findByText("No matches")).toBeInTheDocument();
  });

  it("shows progress and errors", async () => {
    hang("get", "/search");
    renderApp("/projects/p1", { mode: "150" });
    await screen.findByText("AuroraVac");
    type("zz");
    expect(await screen.findByText("Searching…")).toBeInTheDocument();
    failNext("get", "/search", 500, "search index down");
    type("zzz");
    expect(await screen.findByText("search index down")).toBeInTheDocument();
  });

  it("searches the whole product outside a project configuration context", async () => {
    renderWithProviders(<GlobalSearch projectId="p1" />);
    type("sys");
    await screen.findByText("Detect obstacles", { selector: ".global-search-panel span" });
    expect(lastCall("GET", "/search").query).toEqual({ q: "sys" });
  });

  it("opens with Ctrl+K or ⌘K, closes with Escape, and opens on focus", async () => {
    renderApp("/projects/p1", { mode: "150" });
    await screen.findByText("AuroraVac");
    fireEvent.keyDown(window, { key: "k" });
    expect(box()).not.toHaveClass("open");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(box()).toHaveClass("open");
    expect(input()).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(box()).not.toHaveClass("open");
    fireEvent.keyDown(window, { key: "K", metaKey: true });
    expect(box()).toHaveClass("open");
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.focus(input());
    expect(box()).toHaveClass("open");
  });
});
