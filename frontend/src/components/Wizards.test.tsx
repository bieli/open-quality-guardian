import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { ConfigProvider } from "../ConfigContext";
import { PID } from "../test/fixtures";
import { renderWithProviders } from "../test/render";
import { db, failNext, lastCall, server } from "../test/server";
import {
  ArtifactEditor,
  FunctionWizard,
  LinkWizard,
  LogicalWizard,
  PhysicalWizard,
  ProjectWizard,
  RequirementWizard,
  VerificationWizard,
} from "./Wizards";

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

const group = (label: string) => screen.getByRole("group", { name: label });
const trigger = (label: string) => within(group(label)).getAllByRole("button")[0];
const optionsIn = (label: string) =>
  within(group(label)).getAllByRole("button").filter((b) => b.classList.contains("ss-option")).map((b) => b.textContent);

/** Open the SearchableSelect in field `label` and choose the option whose identifier is `identifier`. */
async function choose(label: string, identifier: string) {
  fireEvent.click(trigger(label));
  fireEvent.click(await within(group(label)).findByRole("button", { name: new RegExp(`^${identifier} `) }));
}

/** Add `identifier` to a MultiSearchableSelect found by placeholder. */
async function add(placeholder: string, identifier: string) {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: identifier } });
  await screen.findByRole("button", { name: new RegExp(`^${identifier} `) }); // options loaded
  fireEvent.keyDown(screen.getByPlaceholderText(placeholder), { key: "Enter" });
  await screen.findByRole("button", { name: `${identifier} ×` });
}

async function submitted(onClose: ReturnType<typeof vi.fn>) {
  await waitFor(() => expect(onClose).toHaveBeenCalled());
}

describe("ProjectWizard", () => {
  it("walks three steps and creates the project", async () => {
    const onCreated = vi.fn();
    renderWithProviders(<ProjectWizard onClose={() => undefined} onCreated={onCreated} />);
    fill("Product name", "LawnBot");
    fill("Product type", "Garden robot");
    fill("Owner / program manager", "Ana");
    fill("What is this product, in one paragraph?", "Mows lawns");
    click("Continue");
    fill("First customer feature", "Mows edges");
    fill("First system requirement", "Cut within 2 cm");
    fill("First function", "Follow boundary");
    click("Continue");
    expect(screen.getByText("LawnBot")).toBeInTheDocument();
    click("Create project");
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("p-new"));
    expect(lastCall("POST", "/api/wizards/project").body).toEqual({
      name: "LawnBot",
      product_type: "Garden robot",
      description: "Mows lawns",
      owner: "Ana",
      first_feature: "Mows edges",
      first_requirement: "Cut within 2 cm",
      first_function: "Follow boundary",
    });
  });

  it("names a nameless product generically and shows server errors", async () => {
    server.use(http.post("*/api/wizards/project", () => HttpResponse.json({ detail: "name taken" }, { status: 409 }), { once: true }));
    const { container } = renderWithProviders(<ProjectWizard onClose={() => undefined} onCreated={() => undefined} />);
    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(screen.getByText("this product")).toBeInTheDocument();
    fireEvent.submit(form);
    expect(await screen.findByText("name taken")).toBeInTheDocument();
  });
});

describe("RequirementWizard", () => {
  it("sends nulls for empty links and the chosen fields", async () => {
    const onClose = vi.fn();
    renderWithProviders(<RequirementWizard projectId={PID} onClose={onClose} />);
    fill("ID", "SYS-9");
    fill("Title", "New req");
    fill("Kind", "stakeholder_need");
    fill("Domain", "software");
    fill("V-model station", "sw_req");
    fill("Owner", "Bo");
    fill("Description / acceptance intent", "Because");
    click("Add requirement");
    await submitted(onClose);
    expect(lastCall("POST", "/wizards/requirement").body).toEqual({
      identifier: "SYS-9",
      title: "New req",
      description: "Because",
      kind: "stakeholder_need",
      domain: "software",
      owner: "Bo",
      v_node_key: "sw_req",
      parent_id: null,
      refines_from_id: null,
      status: "draft",
    });
  });

  it("prefills from props and offers only R-side items as parents", async () => {
    const onClose = vi.fn();
    renderWithProviders(<RequirementWizard projectId={PID} onClose={onClose} parentId="cf1" refinesFrom="cf1" vNodeKey="hw_req" />);
    await waitFor(() => expect(trigger("Parent (optional)")).toHaveTextContent("CF-1 — Avoid collisions"));
    fireEvent.click(trigger("Parent (optional)"));
    expect(optionsIn("Parent (optional)")).toEqual(["— none —", ...["CF-1", "SYS-1", "SYS-1.1"].map((i) => expect.stringContaining(`${i}`))]);
    await choose("Refines / derives from", "SYS-1");
    fill("ID", "R");
    fill("Title", "T");
    click("Add requirement");
    await submitted(onClose);
    expect(lastCall("POST", "/wizards/requirement").body).toMatchObject({ parent_id: "cf1", refines_from_id: "r1", v_node_key: "hw_req" });
  });
});

describe("FunctionWizard", () => {
  it("splits lanes, allocates from requirements and can skip the diagram", async () => {
    const onClose = vi.fn();
    renderWithProviders(<FunctionWizard projectId={PID} onClose={onClose} />);
    fill("ID", "F-X");
    fill("Function name", "Dock");
    fill("Owner", "Cy");
    fill("Swimlanes (comma separated)", " Sense , ,Act ");
    fireEvent.click(screen.getByLabelText("Create a functional diagram for this feature"));
    fill("Behaviour in plain language", "Return to base");
    await add("Type to find requirements…", "SYS-1.1");
    click("Add function");
    await submitted(onClose);
    expect(lastCall("POST", "/wizards/function").body).toEqual({
      identifier: "F-X",
      title: "Dock",
      description: "Return to base",
      owner: "Cy",
      lanes: ["Sense", "Act"],
      with_diagram: false,
      allocate_from_ids: ["r11"],
    });
  });

  it("clicking a field caption does not drop a selected item (regression: <label> forwarded the click)", async () => {
    renderWithProviders(<FunctionWizard projectId={PID} onClose={() => undefined} />);
    await add("Type to find requirements…", "SYS-1");
    fireEvent.click(screen.getByText("Allocate from requirements"));
    expect(screen.getByRole("button", { name: "SYS-1 ×" })).toBeInTheDocument();
  });
});

describe("LogicalWizard", () => {
  it("allocates from functions", async () => {
    const onClose = vi.fn();
    renderWithProviders(<LogicalWizard projectId={PID} onClose={onClose} />);
    fill("ID", "L-X");
    fill("Logical block (sense / function / actuation)", "Plan");
    fill("Owner", "Di");
    fill("Description", "Plans");
    await add("Type to find functions…", "F-NAV");
    click("Add logical block");
    await submitted(onClose);
    expect(lastCall("POST", "/wizards/logical").body).toEqual({
      identifier: "L-X",
      title: "Plan",
      description: "Plans",
      owner: "Di",
      allocate_from_ids: ["f1"],
    });
  });
});

describe("PhysicalWizard", () => {
  it("switching kind moves domain and V-station, then implements logical blocks", async () => {
    const onClose = vi.fn();
    renderWithProviders(<PhysicalWizard projectId={PID} onClose={onClose} />);
    const stations = within(screen.getByLabelText("V-model station")).getAllByRole("option").map((o) => o.getAttribute("value"));
    expect(stations.every((k) => k!.startsWith("sw_") || k!.startsWith("hw_"))).toBe(true);
    fill("Kind", "hw_component");
    expect(screen.getByLabelText("V-model station")).toHaveValue("hw_architecture");
    fill("Kind", "sw_component");
    expect(screen.getByLabelText("V-model station")).toHaveValue("sw_architecture");
    fill("Kind", "hw_component");
    fill("V-model station", "hw_detailed_design");
    fill("ID", "HW-9");
    fill("Component name", "Motor");
    fill("Owner", "Ed");
    fill("Description", "BLDC");
    await add("Type to find logical blocks…", "L-SENSE");
    click("Add component");
    await submitted(onClose);
    expect(lastCall("POST", "/wizards/physical").body).toEqual({
      identifier: "HW-9",
      title: "Motor",
      description: "BLDC",
      owner: "Ed",
      kind: "hw_component",
      domain: "hardware",
      v_node_key: "hw_detailed_design",
      implement_from_ids: ["l1"],
    });
  });
});

describe("VerificationWizard", () => {
  it("defaults, splits subjects and sends nulls for missing links", async () => {
    const onClose = vi.fn();
    renderWithProviders(<VerificationWizard projectId={PID} onClose={onClose} />);
    fill("Test ID", "T-9");
    fill("Name", "Drop test");
    fill("V-model station (right side of the V)", "hw_verification");
    fill("Verdict", "verified");
    fill("Responsible", "Fi");
    fill("Subjects to verify (comma separated)", "bumper, , wheel");
    fill("Notes / preconditions", "1 m");
    click("Record evidence");
    await submitted(onClose);
    expect(lastCall("POST", "/wizards/verification").body).toEqual({
      identifier: "T-9",
      title: "Drop test",
      description: "1 m",
      owner: "Fi",
      kind: "test_case",
      v_node_key: "hw_verification",
      verifies_id: null,
      validates_id: null,
      verdict: "verified",
      subjects: ["bumper", "wheel"],
    });
  });

  it("prefills verifies, validates only features/needs and never targets tests", async () => {
    const onClose = vi.fn();
    renderWithProviders(<VerificationWizard projectId={PID} onClose={onClose} vNodeKey="sw_verification" verifiesId="r1" />);
    await waitFor(() => expect(trigger("Verifies (requirement / design)")).toHaveTextContent("SYS-1 —"));
    fireEvent.click(trigger("Verifies (requirement / design)"));
    expect(optionsIn("Verifies (requirement / design)").some((t) => t?.startsWith("SYS-V"))).toBe(false);
    fireEvent.click(trigger("Validates (customer feature / need)"));
    expect(optionsIn("Validates (customer feature / need)")).toEqual(["— optional —", expect.stringMatching(/^CF-1/)]);
    fireEvent.click(within(group("Validates (customer feature / need)")).getByRole("button", { name: /^CF-1 / })); // panel already open
    fill("Test ID", "T");
    fill("Name", "N");
    click("Record evidence");
    await submitted(onClose);
    expect(lastCall("POST", "/wizards/verification").body).toMatchObject({ verifies_id: "r1", validates_id: "cf1", v_node_key: "sw_verification" });
  });
});

describe("LinkWizard", () => {
  it("links two artifacts with the chosen type", async () => {
    const onClose = vi.fn();
    renderWithProviders(<LinkWizard projectId={PID} onClose={onClose} />);
    await choose("From", "SYS-1");
    fill("Type", "derives");
    await choose("To", "F-NAV");
    click("Link");
    await submitted(onClose);
    expect(lastCall("POST", "/traceability").body).toEqual({ source_id: "r1", target_id: "f1", link_type: "derives" });
  });
});

describe.each<[string, string, (onClose: () => void) => ReactElement, string]>([
  ["RequirementWizard", "/wizards/requirement", (c) => <RequirementWizard projectId={PID} onClose={c} />, "Add requirement"],
  ["FunctionWizard", "/wizards/function", (c) => <FunctionWizard projectId={PID} onClose={c} />, "Add function"],
  ["LogicalWizard", "/wizards/logical", (c) => <LogicalWizard projectId={PID} onClose={c} />, "Add logical block"],
  ["PhysicalWizard", "/wizards/physical", (c) => <PhysicalWizard projectId={PID} onClose={c} />, "Add component"],
  ["VerificationWizard", "/wizards/verification", (c) => <VerificationWizard projectId={PID} onClose={c} />, "Record evidence"],
  ["LinkWizard", "/traceability", (c) => <LinkWizard projectId={PID} onClose={c} />, "Link"],
])("%s", (_name, path, ui, submit) => {
  it("keeps the dialog open and shows the API error", async () => {
    failNext("post", path, 404, "Artifact not found");
    const onClose = vi.fn();
    const { container } = renderWithProviders(ui(onClose));
    fireEvent.submit(container.querySelector("form")!);
    expect(await screen.findByText("Artifact not found")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: submit })).toBeEnabled();
  });
});

describe("ArtifactEditor", () => {
  const editor = (onClose = vi.fn(), artifact = db.artifacts[2]) =>
    renderWithProviders(
      <ConfigProvider projectId={PID}>
        <ArtifactEditor projectId={PID} artifact={artifact} onClose={onClose} />
      </ConfigProvider>,
    );

  it("saves every editable field and only non-empty effectivity", async () => {
    const onClose = vi.fn();
    editor(onClose); // SYS-1.1, child of SYS-1, effectivity nav=lidar
    expect(screen.getByRole("heading", { name: "Edit SYS-1.1" })).toBeInTheDocument();
    await waitFor(() => expect(trigger("Parent")).toHaveTextContent("SYS-1 — Detect obstacles"));
    fill("ID", "SYS-1.2");
    fill("Title", "LiDAR reach");
    fill("Status", "approved");
    fill("Progress %", "55");
    fill("Owner", "Gi");
    fill("V-model station", "");
    fill("Description", "12 m");
    fireEvent.click(await screen.findByLabelText("Pro")); // sku=pro on
    fireEvent.click(screen.getByLabelText("LiDAR")); // nav=lidar off -> dropped
    fireEvent.click(screen.getByLabelText("Home"));
    fireEvent.click(screen.getByLabelText("Home")); // on and off again
    click("Save changes");
    await submitted(onClose);
    expect(lastCall("PATCH", "/artifacts/r11").body).toEqual({
      identifier: "SYS-1.2",
      title: "LiDAR reach",
      description: "12 m",
      viewpoint: "R",
      domain: "system",
      kind: "requirement",
      status: "approved",
      owner: "Gi",
      v_node_key: "",
      progress: 55,
      parent_id: "r1",
      effectivity: { sku: ["pro"] },
    });
  });

  it("can clear the parent, never offers itself as parent, and shows the impact preview", async () => {
    const onClose = vi.fn();
    editor(onClose);
    expect(await screen.findByText(/may affect 1 upstream, 1 downstream, 1 tests, 1 BOM lines/)).toBeInTheDocument();
    fireEvent.click(trigger("Parent"));
    expect(optionsIn("Parent").some((t) => t?.startsWith("SYS-1.1"))).toBe(false);
    fireEvent.click(within(group("Parent")).getByRole("button", { name: "— none —" }));
    click("Save changes");
    await submitted(onClose);
    expect(lastCall("PATCH", "/artifacts/r11").body).toMatchObject({ parent_id: null, effectivity: { nav: ["lidar"] } });
  });

  it("deletes the element", async () => {
    const onClose = vi.fn();
    editor(onClose);
    click("Delete this element");
    await submitted(onClose);
    expect(lastCall("DELETE", "/artifacts/r11")).toBeTruthy();
  });

  it("hides effectivity without variants and shows save errors", async () => {
    db.dictionary.variants = [];
    db.dictionary.configurations = [];
    failNext("patch", "/artifacts/r1", 400, "Invalid status");
    const onClose = vi.fn();
    editor(onClose, { ...db.artifacts[1], effectivity: undefined as never, parent_id: null });
    click("Save changes");
    expect(await screen.findByText("Invalid status")).toBeInTheDocument();
    expect(screen.queryByText("Effectivity")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
