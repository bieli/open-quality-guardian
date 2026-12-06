import { useEffect, useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { FunctionWizard } from "../components/Wizards";
import { Btn } from "../components/ui";
import type { Diagram, DiagramAnalysis, DiagramGenerateResult, DiagramVerifyMode } from "../types";
import { WorkflowStudio } from "../workflow/WorkflowStudio";
import { useProjectConfig } from "../ConfigContext";

const MODES: { id: DiagramVerifyMode; title: string; hint: string }[] = [
  {
    id: "graph",
    title: "Full graph",
    hint: "Happy path, every node, and every control-flow edge.",
  },
  {
    id: "branches",
    title: "Branches",
    hint: "Reach each decision and take every labelled outgoing branch.",
  },
  {
    id: "conditions",
    title: "Conditions",
    hint: "TRUE/FALSE for atomic conditions plus corner-case boundaries.",
  },
  {
    id: "steps",
    title: "Selected steps",
    hint: "One verification draft per selected action / decision / sync.",
  },
];

export function DiagramVerifyPanel({
  projectId,
  diagram,
  unsaved = false,
}: {
  projectId: string;
  diagram: Diagram;
  /** The studio holds edits not yet saved; the backend would analyze the stale saved graph. */
  unsaved?: boolean;
}) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<DiagramVerifyMode>("branches");
  const [selected, setSelected] = useState<string[]>([]);
  const [boundaries, setBoundaries] = useState(true);
  const [analysis, setAnalysis] = useState<DiagramAnalysis | null>(null);
  const [result, setResult] = useState<DiagramGenerateResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pickerLabelId = useId();

  useEffect(() => {
    setSelected([]);
    setAnalysis(null);
    setResult(null);
    setError(null);
    setMode("branches");
  }, [diagram.id]);

  const selectableSteps = useMemo(
    () => diagram.nodes.filter((n) => ["action", "decision", "sync"].includes(n.kind)),
    [diagram.nodes],
  );

  const analyze = useMutation({
    mutationFn: () => api.analyzeDiagram(projectId, diagram.id, selected),
    onSuccess: (data) => {
      setAnalysis(data);
      setError(null);
    },
    onError: (err: Error) => setError(err.message),
  });

  const generate = useMutation({
    mutationFn: () =>
      api.generateDiagramVerifications(projectId, diagram.id, {
        mode,
        selected_step_ids: mode === "steps" ? selected : [],
        include_boundaries: mode === "conditions" ? boundaries : false,
        replace_drafts: true,
      }),
    onSuccess: (data) => {
      setResult(data);
      setAnalysis(data.analysis);
      setError(null);
      qc.invalidateQueries({ queryKey: ["tests", projectId] });
      qc.invalidateQueries({ queryKey: ["findings", projectId] });
      qc.invalidateQueries({ queryKey: ["quality", projectId] });
      qc.invalidateQueries({ queryKey: ["artifacts", projectId] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const toggleStep = (stepId: string) => {
    setSelected((prev) => (prev.includes(stepId) ? prev.filter((x) => x !== stepId) : [...prev, stepId]));
  };

  return (
    <div className="card diagram-verify">
      <div className="topbar" style={{ marginBottom: 8 }}>
        <div>
          <div className="eyebrow">Verification from diagram</div>
          <h2 style={{ margin: "4px 0 6px", fontSize: 22 }}>Generate test cases</h2>
          <p className="muted small" style={{ margin: 0 }}>
            Derive draft verification obligations from the control-flow graph. Regenerating updates previous
            generator drafts only — verified and failed tests are left alone.
          </p>
        </div>
        <div className="btn-row">
          <Btn kind="ghost" onClick={() => analyze.mutate()} disabled={unsaved || analyze.isPending}>
            {analyze.isPending ? "Analyzing…" : "Analyze CFG"}
          </Btn>
          <Btn onClick={() => generate.mutate()} disabled={unsaved || generate.isPending || (mode === "steps" && !selected.length)}>
            {generate.isPending ? "Generating…" : "Create / re-create tests"}
          </Btn>
        </div>
      </div>

      <div className="mode-grid">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`mode-card ${mode === m.id ? "on" : ""}`}
            onClick={() => setMode(m.id)}
          >
            <strong>{m.title}</strong>
            <span className="small muted">{m.hint}</span>
          </button>
        ))}
      </div>

      {mode === "conditions" && (
        <label className="check-row">
          <input type="checkbox" checked={boundaries} onChange={(e) => setBoundaries(e.target.checked)} />
          Include corner-case / boundary obligations around comparisons
        </label>
      )}

      {mode === "steps" && (
        <div className="step-picker">
          {/* A <label> would label (and forward clicks to) the first chip, so use a named group. */}
          <div className="field" role="group" aria-labelledby={pickerLabelId}>
            <span id={pickerLabelId}>Select steps to verify</span>
            <div className="chip-row">
              {selectableSteps.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className={`chip ${selected.includes(n.id) ? "ok" : ""}`}
                  aria-pressed={selected.includes(n.id)}
                  onClick={() => toggleStep(n.id)}
                >
                  {n.label || n.id} · {n.kind}
                </button>
              ))}
              {!selectableSteps.length && <span className="muted small">No action / decision steps on this diagram.</span>}
            </div>
          </div>
        </div>
      )}

      {unsaved && (
        <div className="banner warning" role="status">
          The diagram below has unsaved changes. Save the workflow first — analysis and test generation use the
          saved diagram.
        </div>
      )}

      {error && <div className="banner error">{error}</div>}

      {analysis && (
        <div className="verify-meta">
          <span className="chip">{analysis.node_count} nodes</span>
          <span className="chip">{analysis.edge_count} edges</span>
          <span className="chip">{analysis.decision_count} decisions</span>
          <span className="chip">{analysis.reachable} reachable</span>
          {analysis.issues.slice(0, 6).map((issue) => (
            <span key={`${issue.code}-${issue.node_id}`} className={`chip ${issue.severity}`}>
              {issue.detail}
            </span>
          ))}
        </div>
      )}

      {result && (
        <div className="verify-result">
          <p className="small">
            Mode <strong>{result.mode}</strong> → {result.counts.obligations} obligations ·{" "}
            <strong>{result.counts.created}</strong> created · <strong>{result.counts.updated}</strong> updated
            {result.counts.obsolete ? ` · ${result.counts.obsolete} obsolete` : ""}
            {result.counts.skipped_verified ? ` · ${result.counts.skipped_verified} verified/failed kept` : ""}
          </p>
          <ul className="obligation-list">
            {result.obligations.slice(0, 12).map((o) => (
              <li key={o.obligation_key}>
                <span className="chip">{o.obligation_kind}</span> {o.title}
              </li>
            ))}
            {result.obligations.length > 12 && (
              <li className="muted small">…and {result.obligations.length - 12} more</li>
            )}
          </ul>
          <p className="small muted" style={{ marginBottom: 0 }}>
            Open the <Link to={`/projects/${projectId}/tests`}>V&amp;V tests</Link> view to review drafts, or the{" "}
            <Link to={`/projects/${projectId}/report`}>Quality report</Link> for remaining diagram gaps.
          </p>
        </div>
      )}
    </div>
  );
}

export function DiagramsPage() {
  const { id } = useParams();
  const { activeConfigId } = useProjectConfig();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["diagrams", id, activeConfigId], queryFn: () => api.diagrams(id!, activeConfigId), enabled: !!id });
  const [sel, setSel] = useState(0);
  const [wizard, setWizard] = useState(false);
  const [studioDirty, setStudioDirty] = useState(false);
  const diagram = q.data?.[sel];

  const save = useMutation({
    mutationFn: (payload: Pick<Diagram, "lanes" | "nodes" | "edges">) =>
      api.updateDiagram(id!, diagram!.id, {
        identifier: diagram!.identifier,
        title: diagram!.title,
        description: diagram!.description,
        lanes: payload.lanes,
        nodes: payload.nodes,
        edges: payload.edges,
        notes: diagram!.notes,
      }),
    onSuccess: (saved) => {
      qc.setQueryData<Diagram[]>(["diagrams", id, activeConfigId], (rows) =>
        rows?.map((row) => (row.id === saved.id ? saved : row)),
      );
      qc.invalidateQueries({ queryKey: ["diagrams", id] });
    },
  });

  return (
    <div className="stack workflow-page">
      <div className="topbar">
        <div>
          <div className="eyebrow">Behaviour the program can see</div>
          <h1>Functional diagrams</h1>
          <p className="muted small">
            Drag steps onto swimlanes to design the workflow. Built on React Flow — connect the dots, then save.
            Generate verification drafts from the control-flow graph when ready.
          </p>
        </div>
        <div className="btn-row">
          <Btn onClick={() => setWizard(true)}>New function diagram</Btn>
        </div>
      </div>
      <div className="lane-legend">
        {(q.data || []).map((d, i) => (
          <button key={d.id} className={`chip ${i === sel ? "ok" : ""}`} onClick={() => setSel(i)}>
            {d.identifier} {d.title}
          </button>
        ))}
      </div>
      {q.isLoading ? (
        <div className="card muted">Loading diagrams…</div>
      ) : diagram && id ? (
        <>
          {!!diagram.notes.length && (
            <div className="card small">
              Linked context: {diagram.notes.map((n) => `${n.label} ${n.ref || ""}`).join(" · ")}
            </div>
          )}
          <DiagramVerifyPanel projectId={id} diagram={diagram} unsaved={studioDirty} />
          <WorkflowStudio
            key={diagram.id}
            diagram={diagram}
            saving={save.isPending}
            onSave={(next) => save.mutateAsync(next)}
            onDirtyChange={setStudioDirty}
          />
        </>
      ) : (
        <div className="card muted">
          No functional diagrams on this product yet. Create one from the function wizard, then drag steps onto the
          swimlanes.
        </div>
      )}
      {wizard && id && <FunctionWizard projectId={id} onClose={() => setWizard(false)} />}
    </div>
  );
}
