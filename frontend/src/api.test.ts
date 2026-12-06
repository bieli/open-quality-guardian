import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { api } from "./api";
import { lastCall, server } from "./test/server";

const failWith = (response: Response) => server.use(http.get("*/api/projects", () => response, { once: true }));

describe("api error handling", () => {
  it.each([
    ["a string detail", HttpResponse.json({ detail: "nope" }, { status: 400 }), "nope"],
    ["a structured detail", HttpResponse.json({ detail: [{ loc: ["name"] }] }, { status: 422 }), '[{"loc":["name"]}]'],
    ["a body without detail", HttpResponse.json({ error: "x" }, { status: 500 }), '{"error":"x"}'],
    ["a non-JSON body", new HttpResponse("<html>gateway</html>", { status: 502 }), "502 /api/projects"],
  ])("turns %s into the error message", async (_label, response, message) => {
    failWith(response);
    await expect(api.projects()).rejects.toThrow(message);
  });

  it("returns undefined for 204 No Content", async () => {
    await expect(api.deleteProject("p1")).resolves.toBeUndefined();
  });
});

describe("api query strings", () => {
  it("omits empty parameters and stringifies paging", async () => {
    await api.artifacts("p1");
    expect(lastCall("GET", "/artifacts").query).toEqual({});
    await api.artifacts("p1", "R", "c-home", { q: "lidar", kind: "requirement", limit: 0, offset: 20 });
    expect(lastCall("GET", "/artifacts").query).toEqual({
      viewpoint: "R",
      config_id: "c-home",
      q: "lidar",
      kind: "requirement",
      limit: "0",
      offset: "20",
    });
  });

  it("exports Markdown text and reports export failures", async () => {
    await expect(api.exportReportMd("p1")).resolves.toBe("# Quality report");
    server.use(http.get("*/report.md", () => new HttpResponse(null, { status: 404 }), { once: true }));
    await expect(api.exportReportMd("p1", "c-home")).rejects.toThrow("Export failed (404)");
  });
});
