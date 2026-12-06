import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { buildDb } from "../test/fixtures";
import { MultiSearchableSelect, SearchableSelect } from "./SearchableSelect";

const options = buildDb().artifacts;

function Single(props: { initial?: string; allowEmpty?: boolean; onChange?: (id: string) => void; options?: typeof options }) {
  const [value, setValue] = useState(props.initial ?? "");
  return (
    <>
      <SearchableSelect
        options={props.options ?? options}
        value={value}
        allowEmpty={props.allowEmpty}
        emptyLabel="— pick —"
        onChange={(id) => {
          setValue(id);
          props.onChange?.(id);
        }}
      />
      <button type="button">outside</button>
    </>
  );
}

const trigger = () => screen.getAllByRole("button")[0];
const search = () => screen.getByPlaceholderText("Search by ID or title…");
const optionButtons = () => screen.queryAllByRole("button").filter((b) => b.classList.contains("ss-option"));

describe("SearchableSelect", () => {
  it("shows the empty label until something is chosen, then the chosen identifier and title", () => {
    render(<Single />);
    expect(trigger()).toHaveTextContent("— pick —");
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole("button", { name: /F-NAV/ }));
    expect(trigger()).toHaveTextContent("F-NAV — Navigate");
    expect(screen.queryByPlaceholderText("Search by ID or title…")).not.toBeInTheDocument();
  });

  it.each([
    ["identifier", "swc-1", "SWC-1"],
    ["title", "bumper", "HW-1"],
    ["owner", "product owner", "CF-1"],
    ["kind", "kicad_pcb", "PCB-1"],
  ])("filters by %s", (_field, term, expected) => {
    render(<Single />);
    fireEvent.click(trigger());
    fireEvent.change(search(), { target: { value: term } });
    const ids = optionButtons().map((b) => b.querySelector(".mono")?.textContent).filter(Boolean);
    expect(ids[0]).toBe(expected);
  });

  it("says when nothing matches", () => {
    render(<Single />);
    fireEvent.click(trigger());
    fireEvent.change(search(), { target: { value: "zzz" } });
    expect(screen.getByText("No matches")).toBeInTheDocument();
    fireEvent.keyDown(search(), { key: "Enter" }); // nothing to pick: stays open
    expect(search()).toBeInTheDocument();
  });

  it("Enter picks the first match and Escape closes", () => {
    const onChange = vi.fn();
    render(<Single onChange={onChange} />);
    fireEvent.click(trigger());
    fireEvent.change(search(), { target: { value: "spec" } });
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("spec1");

    fireEvent.click(trigger());
    expect(search()).toHaveValue(""); // query reset after picking
    fireEvent.keyDown(search(), { key: "a" });
    expect(search()).toBeInTheDocument();
    fireEvent.keyDown(search(), { key: "Escape" });
    expect(screen.queryByPlaceholderText("Search by ID or title…")).not.toBeInTheDocument();
  });

  it("the empty option clears the value and is marked when nothing is selected", () => {
    const onChange = vi.fn();
    render(<Single initial="r1" onChange={onChange} />);
    fireEvent.click(trigger());
    const empty = optionButtons()[0];
    expect(empty).toHaveTextContent("— pick —");
    expect(empty).not.toHaveClass("on");
    expect(screen.getByRole("button", { name: /SYS-1 Detect/ })).toHaveClass("on");
    fireEvent.click(empty);
    expect(onChange).toHaveBeenCalledWith("");
    fireEvent.click(trigger());
    expect(optionButtons()[0]).toHaveClass("on");
  });

  it("can hide the empty option", () => {
    render(<Single allowEmpty={false} />);
    fireEvent.click(trigger());
    expect(optionButtons()[0]).toHaveTextContent("CF-1");
  });

  it("closes on a click outside but not inside", () => {
    render(<Single />);
    fireEvent.click(trigger());
    fireEvent.mouseDown(search());
    expect(search()).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("button", { name: "outside" }));
    expect(screen.queryByPlaceholderText("Search by ID or title…")).not.toBeInTheDocument();
  });

  it("caps the list at 80 options", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({ ...options[0], id: `x${i}`, identifier: `X-${i}` }));
    render(<Single options={many} allowEmpty={false} />);
    fireEvent.click(trigger());
    expect(optionButtons()).toHaveLength(80);
    fireEvent.change(search(), { target: { value: "x-" } });
    expect(optionButtons()).toHaveLength(80);
  });

  it("can be disabled", () => {
    render(<SearchableSelect options={options} value="" onChange={() => undefined} disabled />);
    expect(screen.getByRole("button")).toBeDisabled();
  });
});

function Multi({ initial = [] as string[], onChange = (_ids: string[]) => undefined, list = options }) {
  const [value, setValue] = useState(initial);
  return (
    <MultiSearchableSelect
      options={list}
      value={value}
      onChange={(ids) => {
        setValue(ids);
        onChange(ids);
      }}
    />
  );
}

describe("MultiSearchableSelect", () => {
  const input = () => screen.getByPlaceholderText("Search and add…");

  it("adds by click and by Enter, hides chosen options, removes via chip", () => {
    const onChange = vi.fn();
    render(<Multi onChange={onChange} />);
    expect(screen.getByText("None selected")).toBeInTheDocument();
    expect(screen.queryByText("No matches")).not.toBeInTheDocument(); // list only shows while typing

    fireEvent.change(input(), { target: { value: "sys-v" } });
    fireEvent.click(screen.getByRole("button", { name: /SYS-V-2/ }));
    expect(onChange).toHaveBeenLastCalledWith(["t2"]);
    expect(input()).toHaveValue("");

    fireEvent.change(input(), { target: { value: "sys-v" } });
    expect(screen.queryByRole("button", { name: /SYS-V-2 Motor/ })).not.toBeInTheDocument();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith(["t2", "t1"]);

    fireEvent.click(screen.getByRole("button", { name: "SYS-V-2 ×" }));
    expect(onChange).toHaveBeenLastCalledWith(["t1"]);
  });

  it("searches by title, ignores Enter without matches and other keys", () => {
    const onChange = vi.fn();
    render(<Multi onChange={onChange} />);
    fireEvent.change(input(), { target: { value: "housing" } });
    expect(within(screen.getByText("CAD-1").closest("button")!).getByText("Housing")).toBeInTheDocument();
    fireEvent.keyDown(input(), { key: "a" });
    fireEvent.change(input(), { target: { value: "nothing-like-this" } });
    expect(screen.getByText("No matches")).toBeInTheDocument();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("caps suggestions at 40", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...options[0], id: `x${i}`, identifier: `X-${i}` }));
    render(<Multi list={many} />);
    fireEvent.change(input(), { target: { value: "x" } });
    expect(screen.getAllByRole("button")).toHaveLength(40);
  });
});
