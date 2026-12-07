import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GROUPS } from "../concepts";
import { renderApp } from "../test/render";
import { notesOf } from "./ConceptsPage";

describe("ConceptsPage", () => {
  const original = Element.prototype.scrollIntoView;
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  it("is in the navigation and lists every group with its entries", async () => {
    renderApp("/projects/p1", { mode: "150" });
    fireEvent.click(await screen.findByRole("link", { name: "Concepts & rules" }));
    expect(await screen.findByRole("heading", { name: "What each term means, and what it changes" })).toBeInTheDocument();
    for (const g of GROUPS) expect(screen.getByRole("heading", { level: 2, name: g.title })).toBeInTheDocument();
    const toc = screen.getByRole("navigation", { name: "Concept groups" });
    expect(within(toc).getByRole("link", { name: "The quality score" })).toHaveAttribute("href", "#score");

    const traces = document.getElementById("linkTypes-traces")!;
    expect(traces).toHaveTextContent("traces");
    expect(within(traces).getByText(/Easy to pick by default/).closest("li")).toHaveClass("pitfall");
    const ownership = document.getElementById("findingRules-ownership")!;
    expect(ownership).toHaveTextContent("How to fix: Set the Owner field on the artifact.");
  });

  it("scrolls to the section named in the address", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderApp("/projects/p1/concepts#score", { mode: "150" });
    await screen.findByRole("heading", { name: "The quality score" });
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    expect(scroll.mock.contexts[0]).toBe(document.getElementById("score"));
  });

  it("ignores an anchor that matches nothing, and browsers without scrollIntoView", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderApp("/projects/p1/concepts#nope", { mode: "150" });
    await screen.findByRole("heading", { name: "The quality score" });
    expect(scroll).not.toHaveBeenCalled();

    Element.prototype.scrollIntoView = undefined as unknown as typeof original;
    renderApp("/projects/p1/concepts#score", { mode: "150" });
    expect((await screen.findAllByRole("heading", { name: "The quality score" })).length).toBeGreaterThan(0);
  });
});

describe("notesOf", () => {
  it("orders notes like the docs, and has none for a bare entry", () => {
    expect(notesOf({ label: "A", summary: "s", like: "l", fix: "f", pitfall: "p", affects: ["a1", "a2"] })).toEqual([
      ["Changes", "a1"],
      ["Changes", "a2"],
      ["Watch out", "p"],
      ["How to fix", "f"],
      ["Like", "l"],
    ]);
    expect(notesOf({ label: "A", summary: "s" })).toEqual([]);
  });
});
