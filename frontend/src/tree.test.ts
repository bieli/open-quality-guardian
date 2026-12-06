import { describe, expect, it } from "vitest";
import { childrenOf } from "./tree";

const items = [
  { id: "a", parent_id: null },
  { id: "b", parent_id: "a" },
  { id: "c", parent_id: "gone" },
  { id: "d", parent_id: "b" },
];

describe("childrenOf", () => {
  it("treats items with a missing or absent parent as roots", () => {
    expect(childrenOf(items, null).map((i) => i.id)).toEqual(["a", "c"]);
  });
  it("returns direct children otherwise", () => {
    expect(childrenOf(items, "a").map((i) => i.id)).toEqual(["b"]);
    expect(childrenOf(items, "d")).toEqual([]);
  });
});
