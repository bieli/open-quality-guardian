import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";
import { db } from "../test/server";

const open = () => renderApp("/projects/p1/v-model", { mode: "150" });
const station = (name: string) => screen.getByRole("button", { name: new RegExp(`${name}\\s*\\d+% progress`) });

describe("VModelPage", () => {
  it("renders every station with its metrics and starts on system architecture", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 2, name: "System Architecture" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /% progress/ })).toHaveLength(18);
    const arch = station("System Architecture");
    expect(arch).toHaveClass("vnode", "in_progress", "integration", "active");
    expect(arch).toHaveTextContent("44% progress28% verified0 findings");
    expect(station("Software Requirements")).not.toHaveClass("integration");
    expect(screen.getByRole("row", { name: /F-NAV Navigate function Arch/ })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /L-SENSE Sense block logical_block —/ })).toBeInTheDocument();
  });

  it("design stations add work, verification stations record verdicts — both for the selected station", async () => {
    open();
    await screen.findByRole("heading", { level: 2, name: "System Architecture" });
    fireEvent.click(screen.getByRole("button", { name: "Add to this station" }));
    expect(screen.getByLabelText("V-model station")).toHaveValue("system_architecture");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(station("System Verification"));
    expect(station("System Verification")).toHaveClass("active");
    expect(screen.getByRole("heading", { level: 2, name: "System Verification" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /SYS-V-1 Bumper test/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Record verification" }));
    expect(screen.getByLabelText("V-model station (right side of the V)")).toHaveValue("system_verification");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Verification & validation wizard" })).not.toBeInTheDocument();
  });

  it("opens the editor for a station's artifact", async () => {
    open();
    fireEvent.click(await screen.findByRole("row", { name: /F-NAV Navigate/ }));
    expect(screen.getByRole("heading", { name: "Edit F-NAV" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Edit F-NAV" })).not.toBeInTheDocument();
  });

  it("tolerates a project without a V-model", async () => {
    db.vmodel = [];
    open();
    await screen.findByRole("heading", { level: 1, name: "Multi-V model" });
    await screen.findByText("Hardware engineering");
    expect(screen.queryByRole("button", { name: /% progress/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
