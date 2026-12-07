/**
 * One small, coherent product (a robot vacuum) shaped like the backend's responses.
 * Tests get a fresh deep copy per test via `resetDb()` and may mutate it to set up edge cases.
 */
import type {
  Artifact,
  BomItem,
  ConfigCompare,
  ConfigDictionary,
  Diagram,
  Finding,
  ImpactPreview,
  LinkRow,
  Project,
  Quality,
  Report,
  SearchResult,
  TraceMatrix,
  VNode,
} from "../types";
import { V_NODES } from "../components/ui";

export const PID = "p1";

function art(id: string, identifier: string, fields: Partial<Artifact> = {}): Artifact {
  return {
    id,
    project_id: PID,
    parent_id: null,
    identifier,
    title: `${identifier} title`,
    description: "",
    viewpoint: "R",
    domain: "system",
    kind: "requirement",
    status: "draft",
    owner: "",
    v_node_key: "",
    progress: 10,
    extra: {},
    effectivity: {},
    ...fields,
  };
}

const quality: Quality = {
  score: 49, // = (50*35 + 41.5*25 + 33.3*25 + 88*15) / 100, rounded
  components: { coverage: 50, progress: 41.5, test_pass_rate: 33.3, gap_health: 88 },
  coverage: 50,
  progress: 41.5,
  requirements: 2,
  verified_requirements: 1,
  tests: 3,
  tests_passed: 1,
  open_gaps: 3,
  critical: 1,
  by_viewpoint: {
    R: { count: 3, progress: 30, verified: 0 },
    F: { count: 1, progress: 40, verified: 0 },
    T: { count: 3, progress: 50, verified: 33.3 },
  },
  by_domain: { system: { count: 7, progress: 35, verified: 14.3 } },
  config_id: null,
  config_name: "",
  mode: "150",
};

function side(key: string) {
  if (key === "system_architecture") return "integration";
  if (/(verification|validation|verif|integration)$/.test(key)) return "verify";
  return "design";
}

/** The backend's station rules (quality.py v_model_enriched), so fixture statuses agree with their numbers. */
function stationStatus(n: Omit<VNode, "status">): string {
  if (n.failed || n.gaps >= 3) return "failed";
  if (n.coverage >= 80 && n.progress >= 80) return "verified";
  return n.progress >= 40 ? "in_progress" : "draft";
}

function buildVModel(): VNode[] {
  return V_NODES.map(([key, name], i) => withStatus({
    id: `vn-${key}`,
    key,
    name,
    domain: key.startsWith("sw_") ? "software" : key.startsWith("hw_") ? "hardware" : "system",
    side: side(key),
    row: Math.floor(i / 2),
    counterpart_key: "",
    description: `${name} station`,
    artifact_count: i % 3,
    coverage: (i * 7) % 100,
    progress: (i * 11) % 100,
    verified: i % 2,
    failed: i % 5 === 3 ? 1 : 0,
    gaps: i % 4,
  }));
}

const withStatus = (n: Omit<VNode, "status">): VNode => ({ ...n, status: stationStatus(n) });

export function buildDb() {
  const project: Project = {
    id: PID,
    slug: "aurora-vac",
    name: "AuroraVac",
    product_type: "Autonomous household robot",
    description: "Robot vacuum reference product.",
    created_at: "2026-01-01T00:00:00Z",
    quality,
  };

  const artifacts: Artifact[] = [
    art("cf1", "CF-1", { kind: "customer_feature", title: "Avoid collisions", owner: "Product Owner", status: "in_progress", v_node_key: "stakeholder_req", progress: 40 }),
    art("r1", "SYS-1", { title: "Detect obstacles", owner: "Ana", v_node_key: "system_req", progress: 30 }),
    art("r11", "SYS-1.1", { parent_id: "r1", title: "LiDAR range", v_node_key: "system_req", effectivity: { nav: ["lidar"] } }),
    art("f1", "F-NAV", { viewpoint: "F", kind: "function", title: "Navigate", owner: "Arch", v_node_key: "system_architecture", status: "in_progress", progress: 40 }),
    art("l1", "L-SENSE", { viewpoint: "L", kind: "logical_block", title: "Sense block", v_node_key: "system_architecture" }),
    art("sw1", "SWC-1", { viewpoint: "P", kind: "sw_component", domain: "software", title: "Planner", owner: "SW lead", v_node_key: "sw_architecture" }),
    art("hw1", "HW-1", { viewpoint: "P", kind: "hw_component", domain: "hardware", title: "Bumper switch", v_node_key: "hw_architecture", effectivity: { sku: ["pro"] } }),
    art("cad1", "CAD-1", { viewpoint: "A", kind: "cad", domain: "mechanical", title: "Housing", description: "Upper shell", extra: { format: "STEP", mass_g: 3200, diameter_mm: 350 } }),
    art("m3d", "M3D-1", { viewpoint: "A", kind: "model_3d", domain: "mechanical", title: "Robot model", parent_id: "cad1" }),
    art("sch1", "SCH-1", { viewpoint: "A", kind: "kicad_sch", domain: "electrical", title: "Main board schematic", extra: { components: [{ reference: "U1", value: "STM32", footprint: "LQFP" }], nets: ["VBAT", "GND"] } }),
    art("pcb1", "PCB-1", { viewpoint: "A", kind: "kicad_pcb", domain: "electrical", title: "Main board PCB", extra: { layers: ["F.Cu", "B.Cu"], size_mm: [100, 80], drc_errors: 0 } }),
    art("spec1", "SPEC-1", { viewpoint: "A", kind: "specification", domain: "product", title: "Product spec", extra: { runtime_min: 90, noise_db: 62 } }),
    art("t1", "SYS-V-1", { viewpoint: "T", kind: "test_case", title: "Bumper test", owner: "QA", status: "verified", v_node_key: "system_verification", progress: 100, extra: { subjects: ["bumper", "switch"] } }),
    art("t2", "SYS-V-2", { viewpoint: "T", kind: "test_case", title: "Motor current", status: "failed", description: "Overcurrent at 2 A", v_node_key: "system_verification", progress: 30 }),
    art("t3", "SYS-V-3", { viewpoint: "T", kind: "test_spec", title: "LiDAR mapping", status: "draft", v_node_key: "system_verification", effectivity: { nav: ["lidar"] } }),
  ];

  const findings: Finding[] = [
    { id: "fd-fail", artifact_id: "t2", rule: "verification.failed", severity: "critical", title: "SYS-V-2 verification failed", detail: "Overcurrent at 2 A", status: "open" },
    { id: "fd-ver", artifact_id: "r1", rule: "traceability.coverage", severity: "gap", title: "SYS-1 is missing verification", detail: "Every requirement should be verified.", status: "open" },
    { id: "fd-alloc", artifact_id: "f1", rule: "traceability.coverage", severity: "gap", title: "F-NAV is missing implementation", detail: "", status: "open" },
    { id: "fd-own", artifact_id: "r11", rule: "ownership", severity: "warning", title: "SYS-1.1 has no owner", detail: "Assign an owner.", status: "open" },
    { id: "fd-bom", artifact_id: "sch1", rule: "bom.schematic", severity: "warning", title: "Schematic components not found on the BOM", detail: "Unmatched: U9", status: "open" },
    { id: "fd-diag", artifact_id: "f1", rule: "diagram.unreachable", severity: "info", title: "F-NAV: step is unreachable", detail: "", status: "open" },
    { id: "fd-orphan", artifact_id: null, rule: "custom", severity: "info", title: "Project-level note", detail: "", status: "open" },
  ];

  const links: LinkRow[] = [
    { id: "lk1", source_id: "r1", target_id: "f1", link_type: "allocates", source_identifier: "SYS-1", source_title: "Detect obstacles", target_identifier: "F-NAV", target_title: "Navigate" },
    { id: "lk2", source_id: "t1", target_id: "r1", link_type: "verifies", source_identifier: "SYS-V-1", source_title: "Bumper test", target_identifier: "SYS-1", target_title: "Detect obstacles" },
  ];

  const matrix: TraceMatrix = {
    rows: [
      { id: "r1", identifier: "SYS-1", title: "Detect obstacles", viewpoint: "R", status: "draft", linked: [{ id: "f1", identifier: "F-NAV", title: "Navigate" }], missing: 0 },
      { id: "cf1", identifier: "CF-1", title: "Avoid collisions", viewpoint: "R", status: "in_progress", linked: [], missing: 1 },
    ],
    functions: [
      { id: "f1", identifier: "F-NAV", title: "Navigate" },
      { id: "l1", identifier: "L-SENSE", title: "Sense block" },
    ],
  };

  const diagrams: Diagram[] = [
    {
      id: "f1",
      identifier: "F-NAV",
      title: "Navigate",
      description: "",
      lanes: [{ id: "warn", title: "Warn" }],
      nodes: [
        { id: "s", lane: "warn", label: "Start", kind: "start", x: 40, y: 80 },
        { id: "dec", lane: "warn", label: "distance < threshold", kind: "decision", x: 40, y: 200 },
        { id: "e", lane: "warn", label: "", kind: "end", x: 40, y: 320 },
      ],
      edges: [
        { from: "s", to: "dec" },
        { from: "dec", to: "e", label: "yes" },
      ],
      notes: [{ label: "Safety", ref: "ISO 13849" }, { label: "Plain note" }],
    },
  ];

  const bom: BomItem[] = [
    { id: "b1", part_number: "STM32H7", name: "MCU", qty: 1, unit: "ea", category: "electrical", supplier: "ST", linked_artifact_id: "sch1", effectivity: {} },
    { id: "b2", part_number: "RPLIDAR", name: "LiDAR module", qty: 1, unit: "ea", category: "electrical", supplier: "Slamtec", linked_artifact_id: null, effectivity: { sku: ["pro"] } },
  ];

  const dictionary: ConfigDictionary = {
    variants: [
      { id: "v-sku", project_id: PID, key: "sku", name: "SKU", description: "", sort_order: 0, values: [
        { id: "vv-home", variant_id: "v-sku", key: "home", name: "Home", sort_order: 0 },
        { id: "vv-pro", variant_id: "v-sku", key: "pro", name: "Pro", sort_order: 1 },
      ] },
      { id: "v-nav", project_id: PID, key: "nav", name: "Navigation", description: "", sort_order: 1, values: [
        { id: "vv-ir", variant_id: "v-nav", key: "ir", name: "IR", sort_order: 0 },
        { id: "vv-lidar", variant_id: "v-nav", key: "lidar", name: "LiDAR", sort_order: 1 },
      ] },
    ],
    configurations: [
      { id: "c-home", project_id: PID, key: "home-ir", name: "Home IR", description: "Entry SKU", selection: { sku: "home", nav: "ir" } },
      { id: "c-pro", project_id: PID, key: "pro-lidar", name: "Pro LiDAR", description: "Mapping SKU", selection: { sku: "pro", nav: "lidar" } },
    ],
    rules: [
      { id: "rule1", project_id: PID, name: "Home excludes LiDAR", rule_type: "exclude", when_expr: { sku: ["home"] }, then_expr: { nav: ["lidar"] }, description: "" },
    ],
  };

  const vmodel = buildVModel();

  const report: Report = {
    project,
    generated_at: "2026-02-03T04:05:06Z",
    quality,
    v_model: vmodel,
    findings,
    missing_links: [
      { identifier: "CF-1", title: "Avoid collisions", missing: ["requirement refinement", "validation"] },
      { identifier: "F-NAV", title: "Navigate", missing: ["implementation"] },
    ],
    narrative: "AuroraVac currently scores 49/100 on integrated quality.",
  };

  const compare: ConfigCompare = {
    left: dictionary.configurations[0],
    right: dictionary.configurations[1],
    quality_left: { ...quality, score: 70 },
    quality_right: { ...quality, score: 55 },
    quality_delta: { score: -15, coverage: -10, open_gaps: 2 },
    requirements: { only_left: [], only_right: [{ identifier: "SYS-1.1", title: "LiDAR range" }], shared: 2 },
    tests: { only_left: [{ identifier: "SYS-V-9", title: "IR cliff" }], only_right: [], shared: 2 },
    bom: { only_left: [], only_right: [{ part_number: "RPLIDAR", name: "LiDAR module" }], shared: 1 },
  };

  const search: SearchResult = {
    query: "sys",
    artifacts: [artifacts[1], artifacts[3], artifacts[12], artifacts[7], art("zz", "ODD-1", { viewpoint: "Q" })],
    bom: [bom[0]],
    findings: [findings[3]],
  };

  const impact: ImpactPreview = {
    artifact: artifacts[1],
    counts: { upstream: 1, downstream: 1, tests: 1, bom: 1 },
    upstream: [{ id: "cf1", identifier: "CF-1", title: "Avoid collisions", kind: "customer_feature", viewpoint: "R", status: "in_progress", link_type: "refines" }],
    downstream: [{ id: "f1", identifier: "F-NAV", title: "Navigate", kind: "function", viewpoint: "F", status: "in_progress", link_type: "allocates" }],
    tests: [{ id: "t1", identifier: "SYS-V-1", title: "Bumper test", kind: "test_case", viewpoint: "T", status: "verified", link_type: "" }],
    bom: [{ id: "b1", part_number: "STM32H7", name: "MCU", qty: 1 }],
  };

  return {
    projects: [project],
    project,
    quality,
    artifacts,
    findings,
    links,
    matrix,
    diagrams,
    bom,
    dictionary,
    vmodel,
    report,
    compare,
    search,
    impact,
    validation: { ok: true, violations: [] as { rule: string; detail: string }[] },
  };
}

export type FakeDb = ReturnType<typeof buildDb>;
