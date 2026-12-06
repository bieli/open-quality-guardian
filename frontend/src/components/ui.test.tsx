import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FacetBar, QueryState } from "./QueryState";
import { Modal } from "./ui";

describe("Modal", () => {
  it("renders steps, closes from backdrop / Close / Cancel but not from inside, and submits", () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn();
    render(
      <Modal title="Wiz" step={1} steps={["A", "B", "C"]} onClose={onClose} onSubmit={onSubmit} submitLabel="Go">
        <input aria-label="inside" />
      </Modal>,
    );
    const steps = screen.getAllByRole("listitem");
    expect(steps.map((s) => s.className)).toEqual(["done", "on", ""]);
    fireEvent.click(screen.getByLabelText("inside"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("presentation"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("shows a busy, disabled submit and no step list without steps", () => {
    render(
      <Modal title="Wiz" onClose={() => undefined} onSubmit={() => undefined} busy>
        x
      </Modal>,
    );
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("has no submit button without onSubmit, and Enter does not crash", () => {
    const { container } = render(<Modal title="Read only" onClose={() => undefined}>x</Modal>);
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    fireEvent.submit(container.querySelector("form")!);
  });
});

describe("QueryState", () => {
  it.each([
    [{ loading: true }, "Fetching the latest quality thread…"],
    [{ error: new Error("kaput") }, "kaput"],
    [{ error: "plain string" }, "plain string"],
    [{ empty: true }, "Nothing here yet."],
    [{ empty: true, emptyMessage: "No rows" }, "No rows"],
    [{}, "content"],
  ])("%o", (props, text) => {
    render(
      <FacetBar>
        <QueryState {...props}>content</QueryState>
      </FacetBar>,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
