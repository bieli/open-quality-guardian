/**
 * Explanations taken from the concept registry (src/concepts): what a term means, why the score is what it is,
 * why a V-model station has its status, what a finding asks for, and what a link type will (not) prove.
 */
import { useId, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { EVIDENCE_LINKS, FACTS, REQUIREMENT_KINDS, TEST_KINDS, concept, tooltipText } from "../concepts";
import type { Artifact, Quality, ScoreComponent, VNode } from "../types";

const WEIGHTS = FACTS.score_weights as Record<ScoreComponent, number>;
const COMPONENTS = Object.keys(WEIGHTS) as ScoreComponent[];
const fact = (name: string) => FACTS[name] as number;

/** A concept name with its explanation as a tooltip. Values the registry does not know render as they are. */
export function Term({ group, value, children }: { group: string; value: string; children?: ReactNode }) {
  const c = concept(group, value);
  const shown = children ?? value;
  return c ? (
    <span className="term" title={tooltipText(c)}>
      {shown}
    </span>
  ) : (
    <>{shown}</>
  );
}

// --- the quality score ------------------------------------------------------------------------------------------

export type ScoreRow = { key: ScoreComponent; label: string; value: number; points: number };

/** Each component's value (0..100) and the points it contributes to the score. */
export function scoreRows(q: Quality): ScoreRow[] {
  return COMPONENTS.map((key) => ({
    key,
    label: concept("score", key)!.label,
    value: q.components[key],
    points: (q.components[key] * WEIGHTS[key]) / 100,
  }));
}

/** What one more verified requirement, passed test or closed gap would add, in score points. */
export function scoreLevers(q: Quality): string[] {
  const levers: string[] = [];
  const pts = (n: number) => `+${n.toFixed(1)} points`;
  if (q.requirements > q.verified_requirements) {
    levers.push(`Verify one more requirement: ${pts(((100 / q.requirements) * WEIGHTS.coverage) / 100)}.`);
  }
  if (q.tests > q.tests_passed) {
    levers.push(`Pass one more test: ${pts(((100 / q.tests) * WEIGHTS.test_pass_rate) / 100)}.`);
  }
  if (q.open_gaps > 0) {
    const health = (gaps: number) => Math.max(0, 100 - gaps * fact("gap_penalty"));
    const gain = ((health(q.open_gaps - 1) - health(q.open_gaps)) * WEIGHTS.gap_health) / 100;
    levers.push(
      gain > 0
        ? `Close one gap: ${pts(gain)}.`
        : `Close one gap: no change yet. With ${q.open_gaps} open gaps the gap component is at 0; it recovers below ${fact("gaps_to_zero")}.`,
    );
  }
  return levers;
}

export function ScoreExplainer({ quality }: { quality?: Quality }) {
  const { id } = useParams();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (!quality) return null;
  const rows = scoreRows(quality);
  const total = rows.reduce((sum, r) => sum + r.points, 0);
  const levers = scoreLevers(quality);
  return (
    <div className="explainer">
      <button type="button" className="btn ghost" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        Why {quality.score}?
      </button>
      {open && (
        <section id={panelId} className="card explain-panel" aria-label="How the score is calculated">
          <table>
            <thead>
              <tr>
                <th>Part (weight)</th>
                <th>Value</th>
                <th>Points</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    <Term group="score" value={r.key}>
                      {r.label}
                    </Term>
                  </td>
                  <td>{r.value}%</td>
                  <td>{r.points.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>Score (rounded)</td>
                <td>
                  {total.toFixed(1)} → <strong>{quality.score}</strong>
                </td>
              </tr>
            </tfoot>
          </table>
          <div className="eyebrow" style={{ marginTop: 10 }}>
            What would move it
          </div>
          <ul className="small">
            {levers.map((l) => (
              <li key={l}>{l}</li>
            ))}
            {!levers.length && <li>Every requirement is verified, every test passed and no gap is open.</li>}
            <li className="muted">{concept("score", "progress")!.pitfall}</li>
          </ul>
          <Link className="small" to={`/projects/${id}/concepts#score`}>
            How every part is calculated →
          </Link>
        </section>
      )}
    </div>
  );
}

// --- V-model station status ---------------------------------------------------------------------------------------

export type StationCheck = { text: string; met: boolean };

/** The checks behind a station's status, in the order the backend applies them; the first one met decides. */
export function stationChecks(n: VNode): StationCheck[] {
  const [failedAt, cov, prog, started] = [
    fact("station_failed_findings"),
    fact("station_verified_coverage"),
    fact("station_verified_progress"),
    fact("station_in_progress"),
  ];
  return [
    { text: `${n.failed} failed artifact(s). Any one makes the station failed.`, met: n.failed > 0 },
    { text: `${n.gaps} finding(s), of any severity. ${failedAt} or more make it failed.`, met: n.gaps >= failedAt },
    {
      text: `${n.coverage}% verified and ${n.progress}% progress. At least ${cov}% and ${prog}% make it verified.`,
      met: n.coverage >= cov && n.progress >= prog,
    },
    { text: `${n.progress}% progress. At least ${started}% makes it in progress.`, met: n.progress >= started },
  ];
}

export function StationExplainer({ node }: { node: VNode }) {
  const c = concept("stationStatuses", node.status);
  const checks = stationChecks(node);
  const decides = checks.findIndex((ch) => ch.met);
  return (
    <div className="station-why small">
      <p>
        <strong>
          Status: <Term group="stationStatuses" value={node.status}>{c?.label ?? node.status}</Term>
        </strong>
        {c && <span className="muted"> — {c.summary}</span>}
      </p>
      <ol className="checks">
        {checks.map((ch, i) => (
          <li key={ch.text} className={i === decides ? "decides" : ch.met ? "met" : ""}>
            {ch.met ? "✓" : "○"} {ch.text}
            {i === decides && <strong> ← decides</strong>}
          </li>
        ))}
      </ol>
      {decides === -1 && <p className="muted">None of the checks applies, so the station is draft.</p>}
    </div>
  );
}

// --- findings -----------------------------------------------------------------------------------------------------

export function FindingHelp({ rule }: { rule: string }) {
  const c = concept("findingRules", rule);
  if (!c) return null;
  return (
    <details className="finding-help small">
      <summary>What is this?</summary>
      <p>{c.summary}</p>
      <p>
        <strong>How to fix:</strong> {c.fix}
      </p>
      {c.pitfall && <p className="muted">Watch out: {c.pitfall}</p>}
    </details>
  );
}

// --- link types ---------------------------------------------------------------------------------------------------

/** True when a link joins a test and a requirement but its type will not count as verification evidence. */
export function linksTestToRequirementWithoutEvidence(type: string, a?: Artifact, b?: Artifact): boolean {
  if (!a || !b || EVIDENCE_LINKS.has(type)) return false;
  const testAndReq = (x: Artifact, y: Artifact) => TEST_KINDS.has(x.kind) && REQUIREMENT_KINDS.has(y.kind);
  return testAndReq(a, b) || testAndReq(b, a);
}

/** Under a link-type picker: what the type means, and a warning when it will not prove what it looks like. */
export function LinkTypeHint({ type, from, to }: { type: string; from: (Artifact | undefined)[]; to?: Artifact }) {
  const weak = from.some((a) => linksTestToRequirementWithoutEvidence(type, a, to));
  return (
    <div className="link-hint small">
      <p className="muted">
        <strong>{type}:</strong> {concept("linkTypes", type)!.summary} The link points from the source to the target.
      </p>
      {weak && (
        <div className="banner warning">
          A {type} link between a test and a requirement is not evidence: the requirement stays unverified. Use
          verifies (or validates for a need or feature).
        </div>
      )}
    </div>
  );
}
