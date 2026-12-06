import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { formatEffectivity } from "./ConfigContext";
import { location, renderApp } from "./test/render";
import { db, hang, lastCall } from "./test/server";

const shellSelect = () => document.querySelector(".config-bar select") as HTMLSelectElement;
const sidebar = () => document.querySelector(".side") as HTMLElement;
const stored = () => JSON.parse(sessionStorage.getItem("oqg-config:p1")!);

describe("ProjectShell", () => {
  it("defaults to 100% on the first SKU and persists the choice", async () => {
    renderApp("/projects/p1");
    expect(await screen.findByText("AuroraVac")).toBeInTheDocument();
    await waitFor(() => expect(shellSelect()).toHaveValue("c-home"));
    expect(screen.getByRole("button", { name: "100%" })).toHaveClass("on");
    expect(within(document.querySelector(".config-bar") as HTMLElement).getByText("Home IR", { selector: "strong" })).toBeInTheDocument();
    await waitFor(() => expect(stored()).toEqual({ mode: "100", configId: "c-home" }));
    await waitFor(() => expect(lastCall("GET", "/quality").query).toEqual({ config_id: "c-home" }));
    expect(within(sidebar()).getByText(/Home IR/)).toBeInTheDocument();
    expect(within(sidebar()).getByText(/Coverage 50%/)).toBeInTheDocument();
    expect(within(sidebar()).getByText(/3 open gaps/)).toBeInTheDocument();
  });

  it("switches between 150% and 100%, and picking a SKU forces 100%", async () => {
    renderApp("/projects/p1");
    await waitFor(() => expect(shellSelect()).toHaveValue("c-home"));
    fireEvent.click(screen.getByRole("button", { name: "150%" }));
    expect(screen.getByText("150% product definition")).toBeInTheDocument();
    expect(within(sidebar()).getByText(/150% all variants/)).toBeInTheDocument();
    await waitFor(() => expect(lastCall("GET", "/quality").query).toEqual({}));
    fireEvent.change(shellSelect(), { target: { value: "c-pro" } });
    expect(screen.getByRole("button", { name: "100%" })).toHaveClass("on");
    await waitFor(() => expect(stored()).toEqual({ mode: "100", configId: "c-pro" }));
    fireEvent.click(screen.getByRole("button", { name: "150%" }));
    fireEvent.click(screen.getByRole("button", { name: "100%" }));
    expect(screen.getAllByText("Pro LiDAR").length).toBeGreaterThan(0);
  });

  it("restores a stored choice, replacing a SKU that no longer exists", async () => {
    sessionStorage.setItem("oqg-config:p1", JSON.stringify({ mode: "100", configId: "c-gone" }));
    renderApp("/projects/p1");
    await waitFor(() => expect(stored()).toEqual({ mode: "100", configId: "c-home" }));
  });

  it("survives corrupt session storage", async () => {
    sessionStorage.setItem("oqg-config:p1", "{not json");
    renderApp("/projects/p1");
    await waitFor(() => expect(shellSelect()).toHaveValue("c-home"));
  });

  it("works for products without SKUs", async () => {
    db.dictionary.configurations = [];
    renderApp("/projects/p1");
    await screen.findByText("AuroraVac");
    await screen.findByRole("option", { name: "No SKUs yet" });
    expect(shellSelect()).toBeDisabled();
    expect(screen.getByText("Select a SKU")).toBeInTheDocument();
    expect(within(sidebar()).getByText(/^100%/)).toBeInTheDocument();
  });

  it("shows placeholders while loading", async () => {
    hang("get", "");
    hang("get", "/quality");
    renderApp("/projects/p1", { mode: "150" });
    expect(screen.getByText("…")).toBeInTheDocument();
    expect(within(sidebar()).getByText(/Coverage –%/)).toBeInTheDocument();
    expect(within(sidebar()).getByText(/0 open gaps/)).toBeInTheDocument();
    await screen.findByRole("option", { name: "Home IR" });
  });

  it("navigates between sections", async () => {
    renderApp("/projects/p1", { mode: "150" });
    await screen.findByText("AuroraVac");
    fireEvent.click(screen.getByRole("link", { name: "Traceability" }));
    expect(location()).toBe("/projects/p1/traceability");
    expect(screen.getByRole("link", { name: "Traceability" })).toHaveClass("active");
    fireEvent.click(screen.getByRole("link", { name: "Dictionary" }));
    expect(location()).toBe("/projects/p1/configurations");
    fireEvent.click(screen.getByRole("link", { name: /AuroraVac/ }));
    expect(location()).toBe("/");
  });
});

describe("formatEffectivity", () => {
  it.each([
    [undefined, "common"],
    [null, "common"],
    [{}, "common"],
    [{ sku: ["pro"], nav: ["ir", "lidar"] }, "sku=pro · nav=ir|lidar"],
  ])("%o -> %s", (expr, text) => {
    expect(formatEffectivity(expr)).toBe(text);
  });
});

