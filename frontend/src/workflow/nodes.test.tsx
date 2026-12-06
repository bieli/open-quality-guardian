import { render } from "@testing-library/react";
import { ReactFlow, ReactFlowProvider, type Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { defaultLabel, workflowNodeTypes } from "./nodes";

function renderNodes(nodes: Node[]) {
  const { container } = render(
    <ReactFlowProvider>
      <div style={{ width: 800, height: 600 }}>
        <ReactFlow nodes={nodes} edges={[]} nodeTypes={workflowNodeTypes} />
      </div>
    </ReactFlowProvider>,
  );
  return (id: string) => container.querySelector(`.react-flow__node[data-id="${id}"]`) as HTMLElement;
}

const kinds = ["start", "action", "decision", "sync", "end", "lane"] as const;

describe("workflow node components", () => {
  it("fall back to a kind-specific caption when unlabeled", () => {
    const node = renderNodes(kinds.map((k, i) => ({ id: k, type: k, position: { x: i * 10, y: 0 }, data: { label: "" } })));
    expect(kinds.map((k) => node(k).textContent)).toEqual(["Start", "Action", "if?", "", "End", "Lane"]);
  });

  it("show their label, selection state and the decision's extra outlet", () => {
    const node = renderNodes(
      kinds.map((k, i) => ({ id: k, type: k, position: { x: i * 10, y: 0 }, data: { label: `L-${k}` }, selected: true })),
    );
    for (const k of kinds) {
      if (k !== "sync") expect(node(k)).toHaveTextContent(`L-${k}`);
      expect(node(k).querySelector(".selected")).toBeTruthy();
    }
    expect(node("decision").querySelectorAll(".react-flow__handle")).toHaveLength(3);
    expect(node("end").querySelectorAll(".react-flow__handle")).toHaveLength(1);
    expect(node("lane").querySelector(".react-flow__resize-control")).toBeTruthy();
  });
});

describe("defaultLabel", () => {
  it.each([
    ["start", "Start"],
    ["end", "End"],
    ["decision", "condition?"],
    ["sync", ""],
    ["action", "New action"],
  ] as const)("%s -> %j", (kind, label) => {
    expect(defaultLabel(kind)).toBe(label);
  });
});
