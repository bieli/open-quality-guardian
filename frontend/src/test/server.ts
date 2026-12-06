/**
 * Fake backend for page tests: MSW intercepts fetch("/api/...") and answers from the fixture db.
 * Every request is logged in `calls`, so tests can assert what the UI sent.
 */
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { Artifact } from "../types";
import { buildDb, PID, type FakeDb } from "./fixtures";

export type Call = { method: string; path: string; query: Record<string, string>; body: any };

export let db: FakeDb = buildDb();
export const calls: Call[] = [];

export function resetDb() {
  db = buildDb();
  calls.length = 0;
}

type Responder = (m: RegExpMatchArray, call: Call) => unknown;

function matches(effectivity: Record<string, string[]> | undefined, selection: Record<string, string> | undefined) {
  if (!effectivity || !Object.keys(effectivity).length) return true;
  if (!selection) return false;
  return Object.entries(effectivity).every(([dim, allowed]) => allowed.includes(selection[dim]));
}

function scoped<T extends { effectivity?: Record<string, string[]> }>(rows: T[], query: Record<string, string>) {
  const cfg = db.dictionary.configurations.find((c) => c.id === query.config_id);
  return cfg ? rows.filter((r) => matches(r.effectivity, cfg.selection)) : rows;
}

const P = `/api/projects/${PID}`;

const routes: [string, RegExp, Responder][] = [
  ["GET", /^\/api\/projects$/, () => db.projects],
  ["GET", new RegExp(`^${P}$`), () => db.project],
  ["GET", new RegExp(`^${P}/quality$`), (_m, c) => {
    const cfg = db.dictionary.configurations.find((x) => x.id === c.query.config_id);
    return cfg ? { ...db.quality, config_id: cfg.id, config_name: cfg.name, mode: "100" } : db.quality;
  }],
  ["GET", new RegExp(`^${P}/artifacts$`), (_m, c) =>
    scoped(db.artifacts, c.query).filter((a) => !c.query.viewpoint || a.viewpoint === c.query.viewpoint)],
  ["GET", new RegExp(`^${P}/findings$`), () => db.findings],
  ["GET", new RegExp(`^${P}/v-model$`), () => db.vmodel],
  ["GET", new RegExp(`^${P}/traceability$`), () => db.links],
  ["GET", new RegExp(`^${P}/trace-matrix$`), () => db.matrix],
  ["GET", new RegExp(`^${P}/diagrams$`), () => db.diagrams],
  ["GET", new RegExp(`^${P}/bom$`), (_m, c) => scoped(db.bom, c.query)],
  ["GET", new RegExp(`^${P}/tests$`), (_m, c) => scoped(db.artifacts, c.query).filter((a) => a.viewpoint === "T")],
  ["GET", new RegExp(`^${P}/report$`), () => db.report],
  ["GET", new RegExp(`^${P}/config-dictionary$`), () => db.dictionary],
  ["GET", new RegExp(`^${P}/config-compare$`), () => db.compare],
  ["GET", new RegExp(`^${P}/config-validate$`), () => db.validation],
  ["GET", new RegExp(`^${P}/search$`), (_m, c) => ({ ...db.search, query: c.query.q })],
  ["GET", new RegExp(`^${P}/impact/([^/]+)$`), () => db.impact],

  ["POST", /^\/api\/wizards\/project$/, (_m, c) => ({ ...db.project, ...c.body, id: "p-new" })],
  ["POST", new RegExp(`^${P}/wizards/(\\w+)$`), (_m, c) => ({ created: [newArtifact(c.body)], links: [] })],
  ["POST", new RegExp(`^${P}/artifacts$`), (_m, c) => newArtifact(c.body)],
  ["PATCH", new RegExp(`^${P}/artifacts/([^/]+)$`), (m, c) => ({ ...db.artifacts.find((a) => a.id === m[1]), ...c.body })],
  ["POST", new RegExp(`^${P}/traceability$`), (_m, c) => ({ ...db.links[0], ...c.body, id: "lk-new" })],
  ["POST", new RegExp(`^${P}/bulk/status$`), (_m, c) => ({ updated: c.body.artifact_ids.length })],
  ["POST", new RegExp(`^${P}/bulk/links$`), (_m, c) => ({ created: c.body.source_ids.length, links: [] })],
  ["POST", new RegExp(`^${P}/import/requirements$`), (_m, c) => ({ created: c.body.rows.length, artifacts: [] })],
  ["POST", new RegExp(`^${P}/bom$`), (_m, c) => ({ ...c.body, id: "b-new" })],
  ["PATCH", new RegExp(`^${P}/bom/([^/]+)$`), (m, c) => ({ ...db.bom.find((b) => b.id === m[1]), ...c.body })],
  ["PUT", new RegExp(`^${P}/diagrams/([^/]+)$`), (m, c) => ({ ...db.diagrams.find((d) => d.id === m[1]), ...c.body })],
  ["POST", new RegExp(`^${P}/(variants|configurations|config-rules)$`), (_m, c) => ({ ...c.body, id: "new", project_id: PID })],
  ["POST", new RegExp(`^${P}/variants/([^/]+)/values$`), (m, c) => ({ ...c.body, id: "vv-new", variant_id: m[1] })],
  ["PATCH", new RegExp(`^${P}/(variants|configurations)/([^/]+)$`), (_m, c) => ({ ...c.body })],
];

function newArtifact(body: Partial<Artifact>): Artifact {
  return { ...db.artifacts[0], ...body, id: "a-new" } as Artifact;
}

async function handle(request: Request) {
  const url = new URL(request.url);
  const text = request.method === "GET" || request.method === "DELETE" ? "" : await request.text();
  const call: Call = {
    method: request.method,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams.entries()),
    body: text ? JSON.parse(text) : undefined,
  };
  calls.push(call);

  if (request.method === "DELETE") return new HttpResponse(null, { status: 204 });
  if (url.pathname === `${P}/report.md`) return new HttpResponse("# Quality report", { headers: { "Content-Type": "text/markdown" } });
  for (const [method, re, respond] of routes) {
    const m = method === request.method ? url.pathname.match(re) : null;
    if (m) return HttpResponse.json(respond(m, call) as never);
  }
  return HttpResponse.json({ detail: `No fake route for ${request.method} ${url.pathname}` }, { status: 501 });
}

export const server = setupServer(http.all("*/api/*", ({ request }) => handle(request)));

/** Make the next matching request fail with an API error, e.g. failNext("get", "/tests", 500, "boom"). */
export function failNext(method: "get" | "post" | "patch" | "put" | "delete", suffix: string, status = 500, detail: unknown = "boom") {
  server.use(
    http[method](`*${P}${suffix}`, () => HttpResponse.json({ detail }, { status }), { once: true }),
  );
}

/** Keep a request pending forever (loading states). */
export function hang(method: "get" | "post", suffix: string) {
  server.use(http[method](`*${P}${suffix}`, () => new Promise<Response>(() => undefined), { once: true }));
}

export function callsTo(method: string, pathEnd: string | RegExp) {
  return calls.filter(
    (c) => c.method === method && (typeof pathEnd === "string" ? c.path.endsWith(pathEnd) : pathEnd.test(c.path)),
  );
}

export function lastCall(method: string, pathEnd: string | RegExp): Call {
  const list = callsTo(method, pathEnd);
  if (!list.length) throw new Error(`No ${method} call to ${pathEnd}. Calls: ${calls.map((c) => `${c.method} ${c.path}`).join(", ")}`);
  return list[list.length - 1];
}
