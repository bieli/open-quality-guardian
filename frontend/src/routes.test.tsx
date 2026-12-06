import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./test/render";

describe("every route renders against the fake backend", () => {
  it.each([
    ["/projects/p1", /How healthy/],
    ["/projects/p1/compose", /./],
    ["/projects/p1/v-model", /./],
    ["/projects/p1/rflp", /./],
    ["/projects/p1/diagrams", /./],
    ["/projects/p1/traceability", /Traceability/],
    ["/projects/p1/artifacts", /CAD, BOM/],
    ["/projects/p1/tests", /Test specifications/],
    ["/projects/p1/configurations", /One filter/],
    ["/projects/p1/report", /Verification narrative/],
  ])("%s", async (path, heading) => {
    renderApp(path);
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
  });
});
