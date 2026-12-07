/**
 * The concept registry: every concept a user meets, in plain language, with what it changes in the app.
 * Edit concepts.json; `make check-concepts` keeps it true to the backend and `make concepts` regenerates
 * docs/concepts.md from it, so the app and the docs say the same thing.
 */
import registry from "./concepts.json";

export type Concept = {
  label: string;
  summary: string;
  /** What this concept changes: score, findings, V-model status, generated tests. */
  affects?: string[];
  /** The mistake people make most often with it. */
  pitfall?: string;
  /** The equivalent in tools people already know. */
  like?: string;
  /** For findings: what to do about it. */
  fix?: string;
};

export type ConceptGroup = {
  id: string;
  title: string;
  intro: string;
  entries: Record<string, Concept>;
};

type Facts = Record<string, unknown>;

export const FACTS: Facts = registry.facts;

/** Replace {{fact}} / {{fact.key}} with its value; lists read as "a or b". Same rules as scripts/concepts.py. */
export function fill(text: string, facts: Facts = FACTS): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (placeholder, path: string) => {
    const value = path.split(".").reduce<unknown>((v, part) => (v as Facts | undefined)?.[part], facts);
    if (value === undefined) return placeholder; // `make check-concepts` rejects these; never blank out text
    return Array.isArray(value) ? value.join(" or ") : String(value);
  });
}

function filled(c: Concept): Concept {
  return {
    ...c,
    label: fill(c.label),
    summary: fill(c.summary),
    affects: c.affects?.map((a) => fill(a)),
    pitfall: c.pitfall && fill(c.pitfall),
    like: c.like && fill(c.like),
    fix: c.fix && fill(c.fix),
  };
}

export const GROUPS: ConceptGroup[] = (registry.groups as unknown as ConceptGroup[]).map((g) => ({
  id: g.id,
  title: g.title,
  intro: fill(g.intro),
  entries: Object.fromEntries(Object.entries(g.entries).map(([k, c]) => [k, filled(c)])),
}));

const BY_GROUP = new Map(GROUPS.map((g) => [g.id, g]));

/**
 * The concept for a value shown in the UI, e.g. concept("linkTypes", "verifies"), with numbers filled in.
 * Undefined for an unknown group or key, so callers can fall back to showing the raw value.
 */
export function concept(groupId: string, key: string): Concept | undefined {
  const entries = BY_GROUP.get(groupId)?.entries;
  return entries && Object.hasOwn(entries, key) ? entries[key] : undefined;
}

/** One line for a native tooltip: "Label: summary. Watch out: pitfall". */
export function tooltipText(c: Concept): string {
  return c.pitfall ? `${c.label}: ${c.summary} Watch out: ${c.pitfall}` : `${c.label}: ${c.summary}`;
}

/** Fact lists the UI applies, checked against the backend by `make check-concepts`. */
export const TEST_KINDS = new Set(FACTS.test_kinds as string[]);
export const REQUIREMENT_KINDS = new Set(FACTS.requirement_kinds as string[]);
export const EVIDENCE_LINKS = new Set(FACTS.evidence_links as string[]);
