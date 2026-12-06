import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";

describe("ComposePage", () => {
  it.each([
    ["Add requirements", "Requirement wizard"],
    ["Add functional", "Function wizard"],
    ["Add logical", "Logical architecture wizard"],
    ["Add physical", "Physical architecture wizard"],
    ["Record verification", "Verification & validation wizard"],
  ])("%s opens the %s", async (button, title) => {
    renderApp("/projects/p1/compose", { mode: "150" });
    fireEvent.click(await screen.findByRole("button", { name: button }));
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: title })).not.toBeInTheDocument();
  });
});
