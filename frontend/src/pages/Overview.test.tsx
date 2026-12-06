import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { db, failNext, hang } from "../test/server";

const open = (mode: "150" | "100" = "150") => renderApp("/projects/p1", { mode, configId: "c-pro" });
const findingsCard = () => screen.getByText("Findings filter (6W-style)").closest(".card") as HTMLElement;
const findingTitles = () =>
  [...findingsCard().querySelectorAll(".find")].map((f) =>
    [...f.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").trim(),
  );
const facet = (name: string) => within(findingsCard()).getByRole("combobox", { name });

describe("Overview", () => {
  it("explains the scope for 150% and for a SKU", async () => {
    const { unmount } = open();
    expect(await screen.findByText("150% view: every variant, option and common object.")).toBeInTheDocument();
    unmount();
    open("100");
    expect(await screen.findByText(/Scored for Pro LiDAR\./)).toBeInTheDocument();
  });

  it("ticks the program checklist and shows the headline metrics", async () => {
    open();
    await screen.findByText("Requirements verified");
    const checks = screen.getAllByRole("link").filter((l) => l.classList.contains("check-item"));
    expect(checks.map((c) => [c.textContent, c.getAttribute("href")])).toEqual([
      ["✓R Requirements captured", "/projects/p1/rflp"],
      ["✓F Functions / behaviour", "/projects/p1/diagrams"],
      ["✓L Logical allocation", "/projects/p1/rflp"],
      ["✓P Physical design / BOM", "/projects/p1/artifacts"],
      ["✓V Verification evidence", "/projects/p1/tests"],
      ["✓Q Review quality report", "/projects/p1/report"],
    ]);
    const metric = (k: string) => screen.getByText(k, { selector: ".metric span" }).nextSibling?.textContent;
    expect([metric("Coverage"), metric("Progress"), metric("Requirements verified"), metric("Tests passed")]).toEqual(["50%", "41.5%", "1/2", "1/3"]);
  });

  it("leaves the checklist open for an empty product", async () => {
    db.artifacts = [];
    db.quality = { ...db.quality, score: 0 };
    open();
    await screen.findByText("Requirements verified");
    expect(screen.getAllByText("○")).toHaveLength(6);
  });

  it("counts CAD and BOM artifacts as physical design", async () => {
    db.artifacts = db.artifacts.filter((a) => a.viewpoint !== "P");
    open();
    await screen.findByText("Requirements verified");
    expect(screen.getByRole("link", { name: /P Physical design/ })).toHaveClass("done");
  });

  it("filters findings by severity, owner and viewpoint", async () => {
    open();
    await screen.findByText("SYS-V-2 verification failed");
    expect(within(facet("Who (owner)")).getAllByRole("option").map((o) => o.textContent)).toEqual(["All", "Ana", "Arch", "unassigned"]);
    fireEvent.change(facet("Severity"), { target: { value: "warning" } });
    expect(findingTitles()).toEqual(["SYS-1.1 has no owner", "Schematic components not found on the BOM"]);
    fireEvent.change(facet("Severity"), { target: { value: "all" } });
    fireEvent.change(facet("Who (owner)"), { target: { value: "Arch" } });
    expect(findingTitles()).toEqual(["F-NAV is missing implementation", "F-NAV: step is unreachable"]);
    fireEvent.change(facet("Who (owner)"), { target: { value: "all" } });
    fireEvent.change(facet("What (viewpoint)"), { target: { value: "T" } });
    expect(findingTitles()).toEqual(["SYS-V-2 verification failed"]);
    fireEvent.change(facet("Severity"), { target: { value: "info" } });
    expect(within(findingsCard()).getByText("No findings match these filters.")).toBeInTheDocument();
  });

  it("shows findings as unassigned until artifacts have loaded", async () => {
    hang("get", "/artifacts");
    open();
    await screen.findByText("SYS-V-2 verification failed");
    expect(within(facet("Who (owner)")).getAllByRole("option").map((o) => o.textContent)).toEqual(["All", "unassigned"]);
    fireEvent.change(facet("What (viewpoint)"), { target: { value: "R" } });
    expect(within(findingsCard()).getByText("No findings match these filters.")).toBeInTheDocument();
  });

  it("shows at most 12 findings", async () => {
    db.findings = Array.from({ length: 15 }, (_, i) => ({ ...db.findings[0], id: `x${i}`, title: `finding ${i}` }));
    open();
    await screen.findByText("finding 0");
    expect(findingTitles()).toHaveLength(12);
  });

  it("lists the six weakest V-model stations", async () => {
    open();
    await screen.findByText("V-model stations needing attention");
    const table = screen.getByText("V-model stations needing attention").closest(".card") as HTMLElement;
    const rows = await within(table).findAllByRole("row");
    expect(rows).toHaveLength(7);
    expect(rows[1]).toHaveTextContent("Stakeholder Requirements");
  });

  it("shows quality load errors", async () => {
    failNext("get", "/quality", 500, "quality engine down");
    open();
    expect(await screen.findByText("quality engine down")).toBeInTheDocument();
  });
});
