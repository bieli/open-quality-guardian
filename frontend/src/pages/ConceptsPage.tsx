import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { GROUPS, type Concept } from "../concepts";

/** The notes under an entry, in the same order as docs/concepts.md. */
export function notesOf(c: Concept): [string, string][] {
  return [
    ...(c.affects ?? []).map((t): [string, string] => ["Changes", t]),
    ...(c.pitfall ? [["Watch out", c.pitfall] as [string, string]] : []),
    ...(c.fix ? [["How to fix", c.fix] as [string, string]] : []),
    ...(c.like ? [["Like", c.like] as [string, string]] : []),
  ];
}

/** Every concept, what it changes and the common mistakes: the same text as docs/concepts.md. */
export function ConceptsPage() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
  }, [hash]);

  return (
    <div className="stack concepts">
      <div className="topbar">
        <div>
          <div className="eyebrow">Concepts & rules</div>
          <h1>What each term means, and what it changes</h1>
          <p className="muted small">
            The quality score, findings, V-model status and generated tests all follow from the rules below. Each
            entry says what a concept is, what it changes, and the mistake people make most often with it.
          </p>
        </div>
      </div>
      <nav className="card concepts-toc" aria-label="Concept groups">
        {GROUPS.map((g) => (
          <a key={g.id} href={`#${g.id}`}>
            {g.title}
          </a>
        ))}
      </nav>
      {GROUPS.map((g) => (
        <section key={g.id} id={g.id} className="card" aria-labelledby={`${g.id}-title`}>
          <h2 id={`${g.id}-title`} className="serif">
            {g.title}
          </h2>
          <p className="muted">{g.intro}</p>
          <dl className="concept-list">
            {Object.entries(g.entries).map(([key, c]) => (
              <div key={key} id={`${g.id}-${key}`} className="concept">
                <dt>
                  {c.label} <code className="small muted">{key}</code>
                </dt>
                <dd>
                  <p>{c.summary}</p>
                  {notesOf(c).length > 0 && (
                    <ul className="small">
                      {notesOf(c).map(([kind, text]) => (
                        <li key={kind + text} className={kind === "Watch out" ? "pitfall" : undefined}>
                          <strong>{kind}:</strong> {text}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
