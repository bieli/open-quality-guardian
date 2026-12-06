import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { location, renderApp } from "../test/render";
import { db } from "../test/server";

describe("Home", () => {
  it("lists products with their health and links into each", async () => {
    db.projects.push({ ...db.project, id: "p2", name: "LawnBot", quality: undefined });
    renderApp("/");
    const aurora = (await screen.findByRole("heading", { name: "AuroraVac" })).closest("a")!;
    expect(aurora).toHaveAttribute("href", "/projects/p1");
    expect(within(aurora).getByText("gap")).toBeInTheDocument();
    expect(within(aurora).getByText("62")).toBeInTheDocument();
    const lawn = screen.getByRole("heading", { name: "LawnBot" }).closest("a")!;
    expect(within(lawn).getByText("verified")).toBeInTheDocument();
    expect(within(lawn).getByText("0")).toBeInTheDocument();
  });

  it("treats a product without open gaps as verified", async () => {
    db.projects[0] = { ...db.project, quality: { ...db.quality, open_gaps: 0 } };
    renderApp("/");
    const aurora = (await screen.findByRole("heading", { name: "AuroraVac" })).closest("a")!;
    expect(within(aurora).getByText("verified")).toBeInTheDocument();
  });

  it.each(["Start a new product", /New complex product/])("%s opens the project wizard, which can be dismissed", async (name) => {
    renderApp("/");
    await screen.findByRole("heading", { name: "AuroraVac" });
    fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
  });

  it("lands on Compose for the new product", async () => {
    renderApp("/");
    fireEvent.click(await screen.findByRole("button", { name: "Start a new product" }));
    fireEvent.change(screen.getByLabelText("Product name"), { target: { value: "LawnBot" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await waitFor(() => expect(location()).toBe("/projects/p-new/compose"));
  });
});
