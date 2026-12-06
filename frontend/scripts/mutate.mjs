// Mutation spot-check for the frontend's pure logic: does the test suite notice when the code is subtly wrong?
//
// Each mutant replaces one snippet (it must occur exactly once in its file), then the related tests run against
// it. A mutant the tests still pass on "survived": either a test is missing, or the code can never make a
// difference there (remove it). When a snippet no longer exists the run stops: update the list below.
//
// Run from the frontend directory with node_modules installed (`make mutate-frontend` does this in a container):
//   node scripts/mutate.mjs            WORKERS=8 node scripts/mutate.mjs
// Exits 1 if any mutant survived.
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const T = "src/tree.ts";
const C = "src/workflow/convert.ts";
const TESTS = ["src/tree.test.ts", "src/workflow", "src/pages/RflpPage.test.tsx", "src/pages/ArtifactsPage.test.tsx"];

// [file, snippet, replacement]
const MUTANTS = [
  [T, "if (parent !== null)", "if (parent === null)"],
  [T, "!i.parent_id || !ids.has(i.parent_id)", "!i.parent_id && !ids.has(i.parent_id)"],
  [T, "|| !ids.has(i.parent_id)", "|| ids.has(i.parent_id)"],
  [T, "(i) => i.parent_id === parent", "(i) => i.parent_id !== parent"],
  [C, "source !== target &&", "true &&"],
  [C, "!source.startsWith(\"lane-\") && !target", "true && !target"],
  [C, "&& !target.startsWith(\"lane-\");", "&& true;"],
  [C, "return id.startsWith(\"lane-\") ? id : `lane-${id}`", "return `lane-${id}`"],
  [C, "diagram.lanes.length\n    ? diagram.lanes", "true\n    ? diagram.lanes"],
  [C, "laneIds.has(n.lane) ? n.lane : lanes[0].id", "n.lane"],
  [C, ".includes(n.kind) ? n.kind : \"action\"", ".includes(n.kind) ? n.kind : \"start\""],
  [C, "Number.isFinite(n.x) ? n.x : 36", "Number.isFinite(n.x) ? n.x : 0"],
  [C, "64 + i * 80", "64"],
  [C, "Math.max(16, Math.min(xRaw, innerW - 148))", "Math.min(xRaw, innerW - 148)"],
  [C, "Math.min(xRaw, innerW - 148)", "xRaw"],
  [C, "Math.max(48, yRaw)", "yRaw"],
  [C, "label: n.label || kind", "label: n.label"],
  [C, ".filter((n) => n.type === \"lane\")\n    .sort((a, b) => a.position.x - b.position.x)", ".filter((n) => n.type === \"lane\")"],
  [C, "label?: string }).label || \"Lane\"", "label?: string }).label || \"\""],
  [C, "lanes[0]?.id || \"main\"", "\"main\""],
  [C, ".replace(/^lane-/, \"\") || fallback", ".replace(/^lane-/, \"\")"],
  [C, "label: data.label || n.id", "label: data.label"],
  [C, "kind: (data.kind || n.type || \"action\")", "kind: (n.type || \"action\")"],
  [C, "x: Math.round(n.position.x)", "x: n.position.x"],
  [C, ".filter((e) => e.source && e.target && !e.source.startsWith(\"lane-\") && !e.target.startsWith(\"lane-\"))", ".filter((e) => e.source && e.target)"],
  [C, "typeof e.label === \"string\" ? e.label : undefined", "undefined"],
  [C, "position: { x: i * LANE_W, y: 0 },\n    style", "position: lane.position,\n    style"],
  [C, "step.parentId && nextLanes.some((l) => l.id === step.parentId) ? step.parentId : defaultParent", "step.parentId || defaultParent"],
  [C, "position: { x: 40, y: 56 + i * 124 }", "position: step.position"],
  [C, "if (hit) return hit;", ""],
  [C, "flowPos.y >= n.position.y && flowPos.y <= n.position.y + h", "true"],
  [C, "return Math.abs(ax - flowPos.x) - Math.abs(bx - flowPos.x);", "return Math.abs(bx - flowPos.x) - Math.abs(ax - flowPos.x);"],
];

const root = process.cwd();
const files = [...new Set(MUTANTS.map(([f]) => f))];
const original = Object.fromEntries(files.map((f) => [f, readFileSync(join(root, f), "utf8")]));
for (const [f, find] of MUTANTS) {
  const n = original[f].split(find).length - 1;
  if (n !== 1) throw new Error(`${f}: snippet found ${n} times, update scripts/mutate.mjs: ${JSON.stringify(find)}`);
}

function vitest(dir) {
  return new Promise((done) => {
    const p = spawn("npx", ["vitest", "run", "--bail", "1", "--coverage.enabled=false", ...TESTS], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => p.kill("SIGKILL"), 600_000); // a hang is a change the suite noticed
    p.on("close", (code) => { clearTimeout(timer); done({ ok: code === 0, out }); });
  });
}

const tmp = mkdtempSync(join(tmpdir(), "mutate-"));
const workers = Math.max(1, Number(process.env.WORKERS) || Math.min(availableParallelism(), MUTANTS.length));
const dirs = Array.from({ length: workers }, (_, w) => {
  const dir = join(tmp, `w${w}`);
  cpSync(root, dir, { recursive: true, filter: (p) => !/[/\\](node_modules|coverage|dist)$/.test(p) });
  symlinkSync(resolve(root, "node_modules"), join(dir, "node_modules")); // a real `node_modules` dir: resolution works
  return dir;
});

let code = 0;
try {
  const base = await vitest(dirs[0]);
  if (!base.ok) {
    console.log(base.out.slice(-4000));
    throw new Error("the tests fail before any mutation; fix them first");
  }
  const survived = [];
  let next = 0;
  await Promise.all(dirs.map(async (dir) => {
    while (next < MUTANTS.length) {
      const i = next++;
      const [f, find, repl] = MUTANTS[i];
      for (const g of files) writeFileSync(join(dir, g), original[g]);
      writeFileSync(join(dir, f), original[f].replace(find, () => repl));
      if ((await vitest(dir)).ok) survived.push(i);
    }
  }));
  survived.sort((a, b) => a - b);
  console.log(`frontend: ${MUTANTS.length} mutants, ${MUTANTS.length - survived.length} killed, ${survived.length} survived`);
  for (const i of survived) console.log(`  SURVIVED ${MUTANTS[i][0]}: ${JSON.stringify(MUTANTS[i][1])} -> ${JSON.stringify(MUTANTS[i][2])}`);
  code = survived.length ? 1 : 0;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);
