/** Phase 2: the explanations appear where people meet the concepts, with the registry's text. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LinkWizard } from "./components/Wizards";
import { PID } from "./test/fixtures";
import { renderApp, renderWithProviders } from "./test/render";

const NOT_EVIDENCE = /link between a test and a requirement is not evidence/;

async function pick(form: HTMLElement, groupName: string, identifier: string) {
  const g = within(form).getByRole("group", { name: groupName });
  fireEvent.click(within(g).getAllByRole("button")[0]);
  fireEvent.click(await within(g).findByRole("button", { name: new RegExp(`^${identifier} `) }));
}

describe("the score explains itself", () => {
  it.each([
    ["Overview", "/projects/p1"],
    ["Quality report", "/projects/p1/report"],
  ])("on the %s", async (_page, path) => {
    renderApp(path, { mode: "150" });
    fireEvent.click(await screen.findByRole("button", { name: "Why 49?" }));
    const panel = screen.getByRole("region", { name: "How the score is calculated" });
    expect(within(panel).getByText("Requirement coverage (35%)")).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: /How every part is calculated/ })).toHaveAttribute("href", "/projects/p1/concepts#score");
  });

  it("with the weights in the report's reading guide", async () => {
    renderApp("/projects/p1/report", { mode: "150" });
    expect(await screen.findByText(/blends requirement coverage \(35%\), average progress \(25%\)/)).toBeInTheDocument();
  });
});

describe("Overview", () => {
  it("names viewpoints, counts findings as findings and explains severities", async () => {
    renderApp("/projects/p1", { mode: "150" });
    expect(await screen.findByRole("option", { name: "R — Requirements" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Findings" })).toBeInTheDocument();
    const critical = (await screen.findAllByText("critical", { selector: ".chip" }))[0];
    expect(critical).toHaveAttribute("title", expect.stringMatching(/^Critical: A verdict says something is wrong/));
  });
});

describe("Quality report", () => {
  it("says what each finding is and how to fix it", async () => {
    renderApp("/projects/p1/report", { mode: "150" });
    const ownership = (await screen.findAllByText("What is this?"))[0].closest("details")!;
    expect(ownership).toHaveTextContent("How to fix:");
  });
});

describe("V-model", () => {
  it("explains the selected station's status and the kinds it holds", async () => {
    renderApp("/projects/p1/v-model", { mode: "150" });
    // System architecture: 44% progress, 28% verified, no failed artifact, no finding.
    expect(await screen.findByText(/^Status:/)).toHaveTextContent("Status: In progress");
    expect(screen.getByText("← decides").closest("li")).toHaveTextContent("44% progress. At least 40% makes it in progress.");
    const fn = await screen.findByText("function");
    expect(fn).toHaveAttribute("title", expect.stringMatching(/^Function: Something the product does/));
    expect(screen.getAllByText("in progress", { selector: ".chip" })[0]).toHaveAttribute("title", expect.stringMatching(/^In progress:/));
  });
});

describe("Linking", () => {
  it("warns in the link wizard when a test and a requirement are linked without evidence", async () => {
    const { container } = renderWithProviders(<LinkWizard projectId={PID} onClose={() => undefined} />);
    const form = container.querySelector("form")!;
    expect(within(form).getByText(/The source is assigned to the target to carry out/)).toBeInTheDocument(); // allocates
    await pick(form, "From", "SYS-V-1");
    await pick(form, "To", "SYS-1");
    expect(within(form).getByText(NOT_EVIDENCE)).toBeInTheDocument();
    fireEvent.change(within(form).getByRole("combobox", { name: "Type" }), { target: { value: "verifies" } });
    expect(within(form).queryByText(NOT_EVIDENCE)).not.toBeInTheDocument();
  });

  it("warns in bulk linking too, and explains link types in the list", async () => {
    renderApp("/projects/p1/traceability", { mode: "150" });
    await screen.findByText("1 gap");
    const type = await screen.findByText("verifies", { selector: ".term" });
    expect(type).toHaveAttribute("title", expect.stringMatching(/^verifies: From a test to what it proves/));

    fireEvent.click(screen.getByRole("button", { name: "Bulk link" }));
    const form = screen.getByRole("heading", { name: "Bulk link" }).closest("form")!;
    const sources = within(form).getByPlaceholderText("Search and add…");
    fireEvent.change(sources, { target: { value: "SYS-V-1" } });
    await within(form).findByRole("button", { name: /^SYS-V-1 / });
    fireEvent.keyDown(sources, { key: "Enter" });
    await pick(form, "Target", "SYS-1");
    expect(within(form).getByText(NOT_EVIDENCE)).toBeInTheDocument();
  });
});

describe("Test generation", () => {
  it("describes the modes from the registry and warns about the pass-rate dip", async () => {
    renderApp("/projects/p1/diagrams", { mode: "150" });
    expect(await screen.findByText("Reach each decision and take every outgoing branch.")).toBeInTheDocument();
    expect(screen.getByText(/Generating tests from a diagram lowers it at first/)).toBeInTheDocument();
    expect(screen.getByText(/never touches tests with status verified or failed/)).toBeInTheDocument();
  });
});

describe("Configurations", () => {
  it("warns that an unset variant leaves artifacts out and empty effectivity means everywhere", async () => {
    renderApp("/projects/p1/configurations", { mode: "150" });
    await waitFor(() => expect(screen.getByText(/If a configuration does not pick a value for a variant/)).toBeInTheDocument());
    expect(screen.getByText(/Empty effectivity means 'applies to every configuration'/)).toBeInTheDocument();
  });
});
