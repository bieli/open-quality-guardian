import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "../test/render";
import { db, failNext, hang, lastCall } from "../test/server";

const open = (mode: "150" | "100" = "150", configId: string | null = "c-pro") =>
  renderApp("/projects/p1/configurations", { mode, configId });
const card = (heading: string) => screen.getByRole("heading", { name: heading }).closest(".card") as HTMLElement;
const loaded = () => screen.findByText("sku", { selector: ".id" });
const select = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe("ConfigurationsPage header", () => {
  it.each([
    ["150", "c-pro", "Active: 150% (all variants)"],
    ["100", "c-pro", "Active: Pro LiDAR"],
  ] as const)("mode %s shows %s", async (mode, configId, text) => {
    open(mode, configId);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("asks to pick a SKU when none exist", async () => {
    db.dictionary.configurations = [];
    open("100", null);
    await loaded();
    expect(screen.getByText("Active: pick a SKU")).toBeInTheDocument();
  });
});

describe("DictionaryCard", () => {
  it("adds a variant with slugged values and resets the form", async () => {
    open();
    await loaded();
    const c = card("Variants");
    fireEvent.change(within(c).getByLabelText("New variant key"), { target: { value: "region" } });
    fireEvent.change(within(c).getByLabelText("Name"), { target: { value: "Region" } });
    fireEvent.change(within(c).getByLabelText("Values (comma-separated)"), { target: { value: "EU, North America, ," } });
    fireEvent.click(within(c).getByRole("button", { name: "Add variant" }));
    await waitFor(() => expect(within(c).getByLabelText("Name")).toHaveValue(""));
    expect(lastCall("POST", "/variants").body).toEqual({
      key: "region",
      name: "Region",
      values: [
        { key: "eu", name: "EU", sort_order: 0 },
        { key: "north-america", name: "North America", sort_order: 1 },
      ],
    });
  });

  it("adds a value via prompt, ignores a cancelled prompt, and removes variants", async () => {
    const prompt = vi.spyOn(window, "prompt").mockReturnValueOnce("Ultra Pro").mockReturnValueOnce(null);
    open();
    await loaded();
    const sku = within(card("Variants")).getByText("sku", { selector: ".id" }).closest(".tree-item") as HTMLElement;
    expect(within(sku).getAllByText(/Home|Pro/, { selector: ".chip" }).map((e) => e.textContent)).toEqual(["Home", "Pro"]);
    fireEvent.click(within(sku).getByRole("button", { name: "Add value" }));
    await waitFor(() => expect(lastCall("POST", "/variants/v-sku/values").body).toEqual({ key: "ultra-pro", name: "Ultra Pro" }));
    expect(prompt).toHaveBeenCalledWith("Add a value to SKU");
    fireEvent.click(within(sku).getByRole("button", { name: "Add value" }));
    expect(prompt).toHaveBeenCalledTimes(2);
    fireEvent.click(within(sku).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(lastCall("DELETE", "/variants/v-sku")).toBeTruthy());
  });
});

describe("NamedConfigsCard", () => {
  it("edits a SKU's selection and removes SKUs", async () => {
    open();
    await loaded();
    const home = within(card("Named SKUs")).getByText("home-ir").closest(".tree-item") as HTMLElement;
    expect(within(home).getByText("Entry SKU")).toBeInTheDocument();
    select(within(home).getByLabelText("Navigation"), "lidar");
    await waitFor(() =>
      expect(lastCall("PATCH", "/configurations/c-home").body).toEqual({ selection: { sku: "home", nav: "lidar" } }),
    );
    fireEvent.click(within(home).getByRole("button", { name: "Remove SKU" }));
    await waitFor(() => expect(lastCall("DELETE", "/configurations/c-home")).toBeTruthy());
  });

  it("shows an empty choice for dimensions a SKU does not set", async () => {
    db.dictionary.configurations[0].selection = { sku: "home" };
    open();
    await loaded();
    const home = within(card("Named SKUs")).getByText("home-ir").closest(".tree-item") as HTMLElement;
    expect(within(home).getByLabelText("Navigation")).toHaveValue("");
  });

  it("leaves a dimension without values empty in a new SKU", async () => {
    db.dictionary.variants.push({ ...db.dictionary.variants[0], id: "v-col", key: "color", name: "Color", values: [] });
    open();
    await loaded();
    const form = within(card("Named SKUs")).getByRole("button", { name: "Add configuration" }).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("SKU key"), { target: { value: "k" } });
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "K" } });
    await waitFor(() => expect(within(form).getByLabelText("SKU")).toHaveValue("home"));
    fireEvent.click(within(form).getByRole("button", { name: "Add configuration" }));
    await waitFor(() => expect(lastCall("POST", "/configurations").body.selection).toEqual({ sku: "home", nav: "ir", color: "" }));
  });

  it("adds a SKU defaulting each dimension to its first value", async () => {
    open();
    await loaded();
    const form = within(card("Named SKUs")).getByRole("button", { name: "Add configuration" }).closest("form") as HTMLElement;
    fireEvent.change(within(form).getByLabelText("SKU key"), { target: { value: "pro-ir" } });
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Pro IR" } });
    await waitFor(() => expect(within(form).getByLabelText("SKU")).toHaveValue("home"));
    select(within(form).getByLabelText("SKU"), "pro");
    fireEvent.click(within(form).getByRole("button", { name: "Add configuration" }));
    await waitFor(() => expect(within(form).getByLabelText("SKU key")).toHaveValue(""));
    expect(lastCall("POST", "/configurations").body).toEqual({ key: "pro-ir", name: "Pro IR", selection: { sku: "pro", nav: "ir" } });
    expect(within(form).getByLabelText("SKU")).toHaveValue("home");
  });
});

describe("RulesCard", () => {
  const rulesCard = () => card("Include / exclude");

  it("lists and removes rules", async () => {
    open();
    await loaded();
    expect(within(rulesCard()).getByText(/exclude · when \{"sku":\["home"\]\} → \{"nav":\["lidar"\]\}/)).toBeInTheDocument();
    fireEvent.click(within(rulesCard()).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(lastCall("DELETE", "/config-rules/rule1")).toBeTruthy());
  });

  it("explains rules when there are none", async () => {
    db.dictionary.rules = [];
    open();
    await loaded();
    expect(within(rulesCard()).getByText("No rules yet. Example: Home excludes LiDAR.")).toBeInTheDocument();
  });

  it("saves exactly the dimension values the selects show (regression: defaults were empty before the dictionary loaded)", async () => {
    open();
    await loaded();
    const c = rulesCard();
    fireEvent.change(within(c).getByLabelText("Rule name"), { target: { value: "Pro requires LiDAR" } });
    fireEvent.click(within(c).getByRole("button", { name: "Add rule" }));
    await waitFor(() =>
      expect(lastCall("POST", "/config-rules").body).toEqual({
        name: "Pro requires LiDAR",
        rule_type: "exclude",
        when_expr: { sku: ["home"] },
        then_expr: { nav: ["ir"] },
        description: "exclude nav=ir when sku=home",
      }),
    );
  });

  it("switching a dimension switches to that dimension's values", async () => {
    open();
    await loaded();
    const c = rulesCard();
    const [whenDim, whenVal, thenDim, thenVal] = within(c)
      .getAllByRole("combobox")
      .filter((s) => s.closest("form"))
      .slice(1);
    fireEvent.change(within(c).getByLabelText("Rule name"), { target: { value: "r" } });
    select(within(c).getByLabelText("Type"), "require");
    select(whenDim, "nav");
    expect(whenVal).toHaveValue("ir");
    select(whenVal, "lidar");
    select(thenDim, "sku");
    select(thenVal, "pro");
    fireEvent.click(within(c).getByRole("button", { name: "Add rule" }));
    await waitFor(() =>
      expect(lastCall("POST", "/config-rules").body).toMatchObject({
        rule_type: "require",
        when_expr: { nav: ["lidar"] },
        then_expr: { sku: ["pro"] },
      }),
    );
  });

  it("validates the chosen SKU", async () => {
    db.validation = { ok: false, violations: [{ rule: "r", detail: "Home excludes LiDAR" }, { rule: "s", detail: "Needs dock" }] };
    open();
    expect(await within(await waitFor(rulesCard)).findByText("Home excludes LiDAR · Needs dock")).toHaveClass("error");
    expect(lastCall("GET", "/config-validate").query).toEqual({ config_id: "c-home" });
    const validateSelect = within(rulesCard()).getAllByRole("combobox").at(-1)!;
    db.validation = { ok: true, violations: [] };
    select(validateSelect, "c-pro");
    expect(await within(rulesCard()).findByText("No rule violations.")).toBeInTheDocument();
    expect(lastCall("GET", "/config-validate").query).toEqual({ config_id: "c-pro" });
  });
});

describe("ImportRequirementsCard", () => {
  const importCard = () => card("CSV requirements");
  const csv = (text: string) => fireEvent.change(within(importCard()).getByRole("textbox"), { target: { value: text } });
  const run = () => fireEvent.click(within(importCard()).getByRole("button", { name: "Import requirements" }));

  it("imports the sample CSV", async () => {
    open();
    await loaded();
    run();
    expect(await within(importCard()).findByText("Imported 1 rows")).toBeInTheDocument();
    expect(lastCall("POST", "/import/requirements").body).toEqual({
      rows: [
        { identifier: "REQ-100", title: "New endurance", description: "90 min runtime", owner: "Power", kind: "requirement", domain: "system", v_node_key: "system_req" },
      ],
    });
  });

  it("maps optional columns by header and falls back to position", async () => {
    open();
    await loaded();
    csv("Kind,Domain,V_Node_Key,Identifier,Title\r\nstakeholder_need,software,sw_req,N-1,Quiet\n\n");
    run();
    await screen.findByText("Imported 1 rows");
    csv("a,b\nX-1,Positional\n");
    run();
    await waitFor(() => expect(lastCall("POST", "/import/requirements").body.rows[0]).toMatchObject({ identifier: "X-1", title: "Positional", description: "" }));
    csv("a\nX-2\n");
    run();
    await waitFor(() => expect(lastCall("POST", "/import/requirements").body.rows[0]).toMatchObject({ identifier: "X-2", title: "" }));
    const bodies = (await import("../test/server")).callsTo("POST", "/import/requirements").map((c) => c.body.rows[0]);
    expect(bodies[0]).toEqual({ identifier: "N-1", title: "Quiet", description: "", owner: "", kind: "stakeholder_need", domain: "software", v_node_key: "sw_req" });
  });

  it("shows progress while importing", async () => {
    hang("post", "/import/requirements");
    open();
    await loaded();
    run();
    expect(await within(importCard()).findByRole("button", { name: "Importing…" })).toBeDisabled();
  });

  it("rejects CSV without data rows and shows API errors", async () => {
    open();
    await loaded();
    csv("identifier,title\n");
    run();
    expect(await within(importCard()).findByText("Need a header row and at least one data row")).toBeInTheDocument();
    failNext("post", "/import/requirements", 409, "REQ-100 exists");
    csv("identifier\nREQ-100");
    run();
    expect(await within(importCard()).findByText("REQ-100 exists")).toBeInTheDocument();
  });
});

describe("EffectivityTable", () => {
  const table = () => screen.getByText("Effectivity on the thread").closest(".card") as HTMLElement;
  const row = (id: string) => within(table()).getByText(id, { selector: ".mono" }).closest("tr") as HTMLElement;

  it("lists thread objects (and anything with effectivity) plus BOM lines", async () => {
    open();
    await loaded();
    await within(table()).findByText("STM32H7");
    const ids = within(table()).getAllByText(/./, { selector: ".mono" }).map((e) => e.textContent);
    expect(ids).toEqual(["CF-1", "SYS-1", "SYS-1.1", "HW-1", "SYS-V-1", "SYS-V-2", "SYS-V-3", "STM32H7", "RPLIDAR"]);
    expect(within(row("SYS-1.1")).getByText("nav=lidar")).toBeInTheDocument();
  });

  it("adds, extends and clears artifact effectivity", async () => {
    db.artifacts[1].effectivity = undefined as never;
    open();
    await loaded();
    await within(table()).findByText("STM32H7");
    fireEvent.click(within(row("SYS-1")).getByLabelText("Pro"));
    await waitFor(() => expect(lastCall("PATCH", "/artifacts/r1").body).toEqual({ effectivity: { sku: ["pro"] } }));
    fireEvent.click(within(row("SYS-1.1")).getByLabelText("IR"));
    await waitFor(() => expect(lastCall("PATCH", "/artifacts/r11").body).toEqual({ effectivity: { nav: ["lidar", "ir"] } }));
    fireEvent.click(within(row("SYS-1.1")).getByLabelText("LiDAR"));
    await waitFor(() => expect(lastCall("PATCH", "/artifacts/r11").body).toEqual({ effectivity: {} }));
  });

  it("edits BOM effectivity, including lines without any", async () => {
    db.bom[0].effectivity = undefined as never;
    open();
    await loaded();
    await within(table()).findByText("STM32H7");
    fireEvent.click(within(row("STM32H7")).getByLabelText("Home"));
    await waitFor(() => expect(lastCall("PATCH", "/bom/b1").body).toEqual({ effectivity: { sku: ["home"] } }));
    fireEvent.click(within(row("RPLIDAR")).getByLabelText("Pro"));
    await waitFor(() => expect(lastCall("PATCH", "/bom/b2").body).toEqual({ effectivity: {} }));
  });

  it("only shows the first 40 objects", async () => {
    db.artifacts.push(...Array.from({ length: 50 }, (_, i) => ({ ...db.artifacts[1], id: `q${i}`, identifier: `Q-${i}` })));
    open();
    await loaded();
    await within(table()).findByText("STM32H7");
    expect(within(table()).queryByText("Q-40")).not.toBeInTheDocument();
    expect(within(table()).getByText("Q-32")).toBeInTheDocument();
  });
});

describe("Compare", () => {
  const compareCard = () => screen.getByText("Compare configured structures").closest(".card") as HTMLElement;

  it("compares the first two SKUs by default and re-queries on change", async () => {
    open();
    expect(await within(compareCard()).findByText("Coverage 50% · 3 gaps · delta -15")).toBeInTheDocument();
    expect(lastCall("GET", "/config-compare").query).toEqual({ left: "c-home", right: "c-pro" });
    expect(within(compareCard()).getByText("SYS-1.1 LiDAR range")).toBeInTheDocument();
    expect(within(compareCard()).getByText("SYS-V-9 IR cliff")).toBeInTheDocument();
    expect(within(compareCard()).getByText("RPLIDAR LiDAR module")).toBeInTheDocument();
    expect(within(compareCard()).getAllByText("—")).toHaveLength(3);

    db.compare.quality_delta.score = 4;
    const [left, right] = within(compareCard()).getAllByRole("combobox");
    select(left, "c-pro");
    select(right, "c-home");
    expect(await within(compareCard()).findByText(/delta \+4/)).toBeInTheDocument();
    expect(lastCall("GET", "/config-compare").query).toEqual({ left: "c-pro", right: "c-home" });
  });

  it("does not compare a SKU with itself", async () => {
    db.dictionary.configurations = db.dictionary.configurations.slice(0, 1);
    open();
    await loaded();
    expect(within(compareCard()).getAllByRole("combobox").map((s) => (s as HTMLSelectElement).value)).toEqual(["c-home", "c-home"]);
    expect(within(compareCard()).queryByText(/Coverage/)).not.toBeInTheDocument();
  });
});

describe("conflicts and failures are shown, not swallowed", () => {
  const conflict = "Variant key 'nav' already exists in this project";

  it("adding a duplicate variant shows the 409 and keeps the form", async () => {
    failNext("post", "/variants", 409, conflict);
    open();
    await loaded();
    const c = card("Variants");
    fireEvent.change(within(c).getByLabelText("New variant key"), { target: { value: "nav" } });
    fireEvent.change(within(c).getByLabelText("Name"), { target: { value: "Nav" } });
    fireEvent.click(within(c).getByRole("button", { name: "Add variant" }));
    expect(await within(c).findByText(conflict)).toBeInTheDocument();
    expect(within(c).getByLabelText("New variant key")).toHaveValue("nav");
  });

  it.each([
    ["Named SKUs", "post", "/configurations", "Configuration key 'home-ir' already exists in this project", "Add configuration"],
    ["Include / exclude", "post", "/config-rules", "Rule rejected", "Add rule"],
  ] as const)("%s shows API errors", async (heading, method, path, message, button) => {
    failNext(method, path, 409, message);
    open();
    await loaded();
    const form = within(card(heading)).getByRole("button", { name: button }).closest("form")!;
    fireEvent.submit(form);
    expect(await within(card(heading)).findByText(message)).toBeInTheDocument();
  });

  it("effectivity edits show API errors", async () => {
    failNext("patch", "/artifacts/r1", 400, "Unknown variant");
    open();
    await loaded();
    const table = screen.getByText("Effectivity on the thread").closest(".card") as HTMLElement;
    await within(table).findByText("STM32H7");
    const row = within(table).getByText("SYS-1", { selector: ".mono" }).closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByLabelText("Pro"));
    expect(await within(table).findByText("Unknown variant")).toBeInTheDocument();
  });
});
