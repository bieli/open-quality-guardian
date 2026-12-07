import { describe, expect, it } from "vitest";
import { FACTS, GROUPS, concept, fill } from ".";

describe("fill", () => {
  it("formats numbers, nested facts and lists like the docs generator", () => {
    expect(fill("{{n}} / {{ w.a }}% / {{s}}", { n: 4, w: { a: 35 }, s: ["verified", "failed"] })).toBe(
      "4 / 35% / verified or failed",
    );
  });

  it("leaves an unknown placeholder visible instead of blanking the text", () => {
    expect(fill("costs {{nope.deeper}} points", {})).toBe("costs {{nope.deeper}} points");
  });

  it("uses the registry's facts by default", () => {
    expect(fill("{{gap_penalty}}")).toBe(String(FACTS.gap_penalty));
  });
});

describe("concept", () => {
  it("returns an entry with every placeholder filled", () => {
    const gap = concept("score", "gap_health")!;
    expect(gap.label).toMatch(/^Gap health \(\d+%\)$/);
    const all = GROUPS.flatMap((g) => [g.intro, ...Object.values(g.entries).flatMap((c) => [c.label, c.summary, c.pitfall ?? "", c.like ?? "", ...(c.affects ?? [])])]);
    expect(all.filter((t) => t.includes("{{"))).toEqual([]);
  });

  it("keeps optional fields absent when an entry has none", () => {
    const draft = concept("stationStatuses", "draft")!;
    expect(draft).toMatchObject({ label: "Draft", affects: undefined, pitfall: undefined, like: undefined });
  });

  it("is undefined for an unknown group or key, including inherited object keys", () => {
    expect(concept("nope", "x")).toBeUndefined();
    expect(concept("linkTypes", "nope")).toBeUndefined();
    expect(concept("linkTypes", "toString")).toBeUndefined();
  });

  it("explains the link types the UI offers", async () => {
    const { LINK_TYPES } = await import("../components/ui");
    for (const t of LINK_TYPES) expect(concept("linkTypes", t)?.summary, t).toBeTruthy();
  });
});
