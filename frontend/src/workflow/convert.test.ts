import { describe, expect, it } from "vitest";
import type { Edge, Node } from "@xyflow/react";
import type { Diagram } from "../types";
import { LANE_H, LANE_W, arrangeByLane, diagramToFlow, findLaneAt, flowToDiagram, isValidConnection } from "./convert";

function diagram(overrides: Partial<Diagram> = {}): Diagram {
  return {
    id: "d1",
    identifier: "F-TA",
    title: "Terrain",
    description: "",
    lanes: [
      { id: "scan", title: "Scan" },
      { id: "warn", title: "Warn" },
    ],
    nodes: [
      { id: "s", lane: "scan", label: "Start", kind: "start", x: 40, y: 80 },
      { id: "d", lane: "warn", label: "distance < threshold", kind: "decision", x: 60, y: 200 },
    ],
    edges: [{ from: "s", to: "d", label: "go" }],
    notes: [],
    ...overrides,
  };
}

const lane = (id: string, x: number, extra: Partial<Node> = {}): Node => ({
  id,
  type: "lane",
  position: { x, y: 0 },
  data: { label: id },
  ...extra,
});

const step = (id: string, parentId?: string, extra: Partial<Node> = {}): Node => ({
  id,
  type: "action",
  position: { x: 1, y: 1 },
  parentId,
  data: { label: id, kind: "action" },
  ...extra,
});

describe("diagramToFlow", () => {
  it("creates lane nodes side by side and parents steps to their lane", () => {
    const { nodes, edges } = diagramToFlow(diagram());
    const lanes = nodes.filter((n) => n.type === "lane");
    expect(lanes.map((n) => [n.id, n.position.x])).toEqual([
      ["lane-scan", 0],
      ["lane-warn", LANE_W],
    ]);
    const d = nodes.find((n) => n.id === "d")!;
    expect(d.parentId).toBe("lane-warn");
    expect(d.type).toBe("decision");
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ id: "s-d-0", source: "s", target: "d", label: "go" });
  });

  it("keeps lane ids that already carry the lane- prefix", () => {
    const { nodes } = diagramToFlow(diagram({ lanes: [{ id: "lane-x", title: "X" }], nodes: [] }));
    expect(nodes.map((n) => n.id)).toEqual(["lane-x"]);
  });

  it("adds a default lane when the diagram has none and repairs bad steps", () => {
    const { nodes } = diagramToFlow(
      diagram({
        lanes: [],
        nodes: [
          { id: "a", lane: "ghost", label: "", kind: "teleport", x: Number.NaN, y: Number.NaN },
          { id: "b", lane: "main", label: "B", kind: "end", x: 9999, y: -50 },
          { id: "c", lane: "main", label: "C", kind: "action", x: -20, y: Number.NaN },
        ],
      }),
    );
    expect(nodes[0]).toMatchObject({ id: "lane-main", type: "lane" });
    const a = nodes.find((n) => n.id === "a")!;
    expect(a.parentId).toBe("lane-main"); // unknown lane -> first lane
    expect(a.type).toBe("action"); // unknown kind -> action
    expect(a.data).toEqual({ label: "action", kind: "action" }); // empty label -> kind
    expect(a.position).toEqual({ x: 36, y: 64 }); // non-finite -> defaults
    const b = nodes.find((n) => n.id === "b")!;
    expect(b.position).toEqual({ x: LANE_W - 12 - 148, y: 48 }); // clamped into the lane
    const c = nodes.find((n) => n.id === "c")!;
    expect(c.position).toEqual({ x: 16, y: 64 + 2 * 80 }); // left edge clamped; missing y stacks by index
  });
});

describe("flowToDiagram", () => {
  it("round-trips a diagram", () => {
    const src = diagram();
    const { nodes, edges } = diagramToFlow(src);
    const out = flowToDiagram(src, nodes, edges);
    expect(out.lanes).toEqual([
      { id: "scan", title: "Scan", subtitle: "" },
      { id: "warn", title: "Warn", subtitle: "" },
    ]);
    expect(out.nodes).toEqual(src.nodes);
    expect(out.edges).toEqual([{ from: "s", to: "d", label: "go" }]);
  });

  it("sorts lanes by position, falls back for orphans and drops lane edges", () => {
    const nodes: Node[] = [
      lane("lane-b", 300, { data: {} }),
      lane("lane-a", 0),
      step("orphan", undefined, { data: { label: "", kind: undefined }, type: "sync", position: { x: 10.6, y: 20.4 } }),
    ];
    const edges: Edge[] = [
      { id: "1", source: "orphan", target: "lane-a" },
      { id: "2", source: "orphan", target: "orphan", label: 42 as unknown as string },
    ];
    const out = flowToDiagram(diagram(), nodes, edges);
    expect(out.lanes.map((l) => [l.id, l.title])).toEqual([
      ["a", "lane-a"],
      ["b", "Lane"],
    ]);
    expect(out.nodes).toEqual([{ id: "orphan", lane: "a", label: "orphan", kind: "sync", x: 11, y: 20 }]);
    expect(out.edges).toEqual([{ from: "orphan", to: "orphan", label: undefined }]);
  });

});

describe("arrangeByLane", () => {
  it("lays lanes out left to right and stacks steps inside their lane", () => {
    const out = arrangeByLane([
      lane("lane-b", 900, { style: { background: "red" } }),
      lane("lane-a", 50),
      step("s1", "lane-b"),
      step("s2", "lane-b"),
      step("s3", "lane-gone"),
      step("s4"),
    ]);
    expect(out.slice(0, 2).map((n) => [n.id, n.position.x])).toEqual([
      ["lane-a", 0],
      ["lane-b", LANE_W],
    ]);
    expect(out[1].style).toEqual({ background: "red", width: LANE_W - 12, height: LANE_H });
    const byId = Object.fromEntries(out.map((n) => [n.id, n]));
    expect([byId.s3.parentId, byId.s4.parentId]).toEqual(["lane-a", "lane-a"]); // unknown/missing parent -> first lane
    expect([byId.s3.position, byId.s4.position]).toEqual([
      { x: 40, y: 56 },
      { x: 40, y: 180 },
    ]);
    expect(byId.s2.position).toEqual({ x: 40, y: 180 });
    expect(byId.s1.extent).toBe("parent");
  });

  it("drops steps when there are no lanes to hold them", () => {
    expect(arrangeByLane([step("s1")])).toEqual([]);
  });
});

describe("findLaneAt", () => {
  const lanes = [
    lane("lane-a", 0, { style: { width: 100, height: 100 } }),
    lane("lane-b", 200, { width: 100, height: 100 }),
    lane("lane-c", 400),
    step("s"),
  ];

  it("returns the lane under the point", () => {
    expect(findLaneAt(lanes, { x: 50, y: 50 })?.id).toBe("lane-a");
    expect(findLaneAt(lanes, { x: 250, y: 99 })?.id).toBe("lane-b");
    expect(findLaneAt(lanes, { x: 500, y: LANE_H })?.id).toBe("lane-c");
  });

  it("falls back to the horizontally nearest lane", () => {
    expect(findLaneAt(lanes, { x: 160, y: 5000 })?.id).toBe("lane-b");
    expect(findLaneAt(lanes, { x: -500, y: -1 })?.id).toBe("lane-a");
  });

  it("prefers the lane under the point to a closer lane centre, but only within the lane's height", () => {
    const uneven = [lane("lane-wide", 0, { style: { width: 300, height: 100 } }), lane("lane-thin", 300, { width: 40, height: 100 })];
    expect(findLaneAt(uneven, { x: 290, y: 50 })?.id).toBe("lane-wide"); // inside wide, nearer thin's centre
    expect(findLaneAt(uneven, { x: 290, y: 150 })?.id).toBe("lane-thin"); // below both: nearest centre
  });

  it("returns undefined without lanes", () => {
    expect(findLaneAt([step("s")], { x: 0, y: 0 })).toBeUndefined();
  });
});

describe("isValidConnection", () => {
  it.each([
    [{ source: "a", target: "b" }, true],
    [{ source: null, target: "b" }, false],
    [{ source: "a", target: undefined }, false],
    [{ source: "a", target: "a" }, false],
    [{ source: "lane-x", target: "b" }, false],
    [{ source: "a", target: "lane-x" }, false],
  ])("%o -> %s", (c, ok) => {
    expect(isValidConnection(c)).toBe(ok);
  });
});

describe("fallbacks for loosely-typed React Flow nodes", () => {
  it("saves an untyped step without kind as an action", () => {
    const loose: Node = { id: "x", position: { x: 0, y: 0 }, parentId: "lane-scan", data: { label: "" } };
    expect(flowToDiagram(diagram(), [lane("lane-scan", 0), loose], []).nodes[0]).toMatchObject({ id: "x", label: "x", kind: "action" });
  });

  it("an untyped step keeps the kind stored in its data", () => {
    const loose = { ...step("x", "lane-scan"), type: undefined, data: { label: "x", kind: "decision" } };
    expect(flowToDiagram(diagram(), [lane("lane-scan", 0), loose], []).nodes[0].kind).toBe("decision");
  });

  it("arranging keeps empty lanes", () => {
    const out = arrangeByLane([lane("lane-a", 0), lane("lane-b", 300), step("s1", "lane-a")]);
    expect(out.map((n) => n.id)).toEqual(["lane-a", "lane-b", "s1"]);
  });

  it("finds the nearest lane when lanes carry no size at all", () => {
    const bare = (id: string, x: number): Node => ({ id, type: "lane", position: { x, y: 0 }, data: {} });
    expect(findLaneAt([bare("lane-a", 0), bare("lane-b", 600)], { x: 700, y: 5000 })?.id).toBe("lane-b");
    expect(findLaneAt([bare("lane-b", 600), bare("lane-a", 0)], { x: 10, y: 5000 })?.id).toBe("lane-a");
  });
});

describe("saving a canvas without lanes", () => {
  it("round-trips into the default lane instead of resurrecting deleted lanes", () => {
    const saved = flowToDiagram(diagram(), [step("x")], []);
    expect(saved.lanes).toEqual([]);
    expect(saved.nodes[0].lane).toBe("main");
    const reloaded = diagramToFlow({ ...diagram(), ...saved });
    expect(reloaded.nodes.map((n) => [n.id, n.parentId])).toEqual([
      ["lane-main", undefined],
      ["x", "lane-main"],
    ]);
  });
});
