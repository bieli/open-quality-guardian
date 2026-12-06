import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Finding } from "../types";
import { renderApp } from "../test/render";
import { db, failNext, hang, lastCall } from "../test/server";
import { classifyFinding } from "./ReportPage";

const f = (rule: string, title: string): Finding => ({ id: "x", artifact_id: null, rule, severity: "gap", title, detail: "", status: "open" });

describe("classifyFinding", () => {
  it.each([
    ["verification.failed", "anything", "fix-test"],
    ["other", "SYS-1 Verification FAILED", "fix-test"],
    ["ownership", "x", "owner"],
    ["other", "R-1 has no owner", "owner"],
    ["bom.schematic", "x", "bom"],
    ["other", "Schematic drift", "bom"],
    ["traceability.coverage", "R-1 is missing verification", "verify"],
    ["traceability.coverage", "CF-1 is missing validation", "verify"],
    ["traceability.coverage", "R-1 is missing allocation", "allocate"],
    ["traceability.coverage", "L-1 is missing implementation", "allocate"],
    ["traceability.coverage", "CF-1 is missing refinement", "allocate"],
    ["diagram.unreachable", "step is unreachable", "view"],
  ])("%s / %s -> %s", (rule, title, action) => {
    expect(classifyFinding(f(rule, title)).action).toBe(action);
  });
});

const open = (mode: "150" | "100" = "100") => renderApp("/projects/p1/report", { mode, configId: "c-pro" });
const action = (label: string) => screen.getAllByRole("button", { name: label });

describe("ReportPage", () => {
  it("renders the narrative, generated time, missing links and findings", async () => {
    open();
    expect(await screen.findByText("AuroraVac currently scores 62/100 on integrated quality.")).toBeInTheDocument();
    expect(screen.getByText(/Scoped to Pro LiDAR/)).toBeInTheDocument();
    expect(screen.getByText(/^Generated /)).toHaveTextContent(new Date("2026-02-03T04:05:06Z").toLocaleString());
    expect(screen.getByRole("row", { name: /CF-1 Avoid collisions requirement refinement, validation/ })).toBeInTheDocument();
    const actions = screen.getByText("Next actions").closest(".card")!;
    expect(within(actions as HTMLElement).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Open failed test",
      "Close gap: add verification",
      "Close gap: add link",
      "Assign owner",
      "Review BOM / schematic",
      "Inspect artifact",
      "Inspect artifact",
    ]);
  });

  it("explains the 150% view and falls back when no SKU name is known", async () => {
    open("150");
    expect(await screen.findByText("150% view across the full product definition.")).toBeInTheDocument();
  });

  it("shows only the first eight findings as actions", async () => {
    db.report.findings = Array.from({ length: 10 }, (_, i) => ({ ...db.findings[5], id: `n${i}`, title: `note ${i}` }));
    open();
    await screen.findByText("note 9");
    expect(action("Inspect artifact")).toHaveLength(8);
  });

  it("says when there is nothing to fix", async () => {
    db.report.findings = [];
    db.report.missing_links = [];
    open();
    expect(await screen.findByText("No open findings for this configuration. Nice work.")).toBeInTheDocument();
    expect(screen.getByText("No missing RFLP links in this configuration.")).toBeInTheDocument();
    expect(screen.getByText("No findings.")).toBeInTheDocument();
  });

  it("opens the verification wizard prefilled with the finding's artifact", async () => {
    open("150");
    fireEvent.click(await screen.findByRole("button", { name: "Close gap: add verification" }));
    const dialog = screen.getByRole("heading", { name: "Verification & validation wizard" }).closest("form")!;
    const verifies = within(dialog).getByRole("group", { name: "Verifies (requirement / design)" });
    await waitFor(() => expect(within(verifies).getAllByRole("button")[0]).toHaveTextContent("SYS-1 — Detect obstacles"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Verification & validation wizard" })).not.toBeInTheDocument();
  });

  it("opens an empty verification wizard for a gap without an artifact", async () => {
    db.report.findings = [{ ...db.findings[1], artifact_id: null }];
    open("150");
    fireEvent.click(await screen.findByRole("button", { name: "Close gap: add verification" }));
    const verifies = screen.getByRole("group", { name: "Verifies (requirement / design)" });
    expect(within(verifies).getAllByRole("button")[0]).toHaveTextContent("— choose —");
  });

  it("does nothing for an artifact action while artifacts are still loading", async () => {
    hang("get", "/artifacts");
    open("150");
    fireEvent.click(await screen.findByRole("button", { name: "Assign owner" }));
    expect(screen.queryByRole("heading", { name: /^Edit/ })).not.toBeInTheDocument();
  });

  it("opens the link wizard for allocation gaps", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Close gap: add link" }));
    expect(screen.getByRole("heading", { name: "Add traceability link" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Add traceability link" })).not.toBeInTheDocument();
  });

  it("opens the editor for the finding's artifact and ignores findings without one", async () => {
    open("150");
    await screen.findAllByText("SYS-1.1 has no owner");
    await waitFor(() => expect(lastCall("GET", "/artifacts")).toBeTruthy());
    const inspect = action("Inspect artifact");
    fireEvent.click(inspect[1]); // project-level note: no artifact
    expect(screen.queryByRole("heading", { name: /^Edit/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Assign owner" }));
    expect(await screen.findByRole("heading", { name: "Edit SYS-1.1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Edit SYS-1.1" })).not.toBeInTheDocument();
  });

  it.each([
    ["aurora-vac", "aurora-vac-report.md"],
    ["", "quality-report.md"],
  ])("exports Markdown for the active configuration (slug %j -> %s)", async (slug, filename) => {
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:report"), revokeObjectURL });
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    db.report.project = { ...db.report.project, slug };
    open();
    const btn = await screen.findByRole("button", { name: "Export Markdown" });
    await waitFor(() => expect(btn).toBeEnabled());
    fireEvent.click(btn);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:report"));
    expect(downloads).toEqual([filename]);
    expect(lastCall("GET", "/report.md").query).toEqual({ config_id: "c-pro" });
  });

  it("reports a failed export instead of failing silently", async () => {
    failNext("get", "/report.md", 500);
    open();
    const btn = await screen.findByRole("button", { name: "Export Markdown" });
    await waitFor(() => expect(btn).toBeEnabled());
    fireEvent.click(btn);
    expect(await screen.findByText("Export failed (500)")).toBeInTheDocument();
  });

  it("shows load errors", async () => {
    failNext("get", "/report", 500, "report failed");
    open();
    expect(await screen.findByText("report failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export Markdown" })).toBeDisabled();
  });
});
