# Open Quality Guardian

A quality-planning platform for **complex products**: requirements, functions, logical and physical design, installations plans, deploments plans, CADs specification, BOMs, KiCad schemas or PCBs, tests pyramid and reports on one digital thread.

Inspired by `RFLP` methodology and `V-model` views, but aimed at product owners and program managers as much as systems engineers. 
Details stay visible; quality is the product.

This project multidisciplinary paradigms from systems engineering and support both: software and hardware enginering.
Those components are typical for complex projects, I think :-)

## Compose the product, then prove it (R-F-L-P-V kind of methodology!)

Inside this project, you can use wizard for add all records on top of V-model. 
Yes, I know that "V-model" is oldschool and i.e. "Scrum" / "Agile" is "better", of course ;-)

Here you can see, what kind of concepts are necessery to define most of complex products (please remember product, not only independent project/s or dashboard/s with availiable tickets to grab by team!):

### R - Requirements
Capture customer features and system / software / hardware requirements, then hang them on the left of the V.

### F - Functional
Describe product behaviour as functions and swimlane diagrams a program manager can read — then turn that graph into verification obligations (see below).

### L - Logical
Allocate functions to sense, compute and actuate — still independent of a specific chip or class.

### P - Physical
Name the software and hardware that will actually be built, including CAD and electronics later.

### V - Verification
Close the V: a test, a station, a verdict, linked back to what it proves. Drafts can be **generated from the functional diagram**, not only typed by hand.

> **New to these ideas?** [docs/concepts.md](docs/concepts.md) — also in the app under **Concepts & rules** — explains every concept in plain language — viewpoints, artifact kinds, link types, statuses, findings, the quality score, V-model status, configurations and test generation — and, for each one, **what it changes** in the app and the mistake people make most often. Some of them have consequences you would not guess: a `traces` link proves nothing, a draft test linked with `verifies` already counts as evidence, and generating tests lowers the score at first.

## What you get

- **Systems engineering V-model** — stakeholder needs through software and hardware design, each station paired with verification or validation.
- **RFLP viewpoints** — Requirements, Functional, Logical, Physical, with trees a non-SysML reader can follow.
- **Functional diagram studio** — React Flow swimlanes with start / action / decision / sync / end; drag, connect, label branches, save.
- **Verification from the diagram** — analyze the control-flow graph and auto-create (or re-create) linked test-case drafts: full graph, branches, conditions, or selected steps.
- **Traceability** — coverage and “links missing” between needs, architecture and tests; diagram-born tests keep a `verifies` link to the function.
- **Artifact studio** — BOM, KiCad schematic/PCB metadata, CAD facts, 3D visualization, product specification.
- **Quality cockpit & reports** — score, gaps, failed tests, owners, V-station health; findings for incomplete decisions and untested branches after generation.
- **Configuration dictionary** — variants and named SKUs filter requirements, BOM and tests together (150% vs 100%), with quality scored per configuration.
- **Searchable pickers & global search** — typeahead on wizards; Ctrl/⌘K project search.
- **Explains itself** — “Why this score?” breaks the score into its weighted parts and says what one more verified requirement, passed test or closed gap is worth; each V-model station shows the check that decided its status; every finding says how to fix it; link pickers warn when a link will not count as verification evidence; hover any status, severity, kind or link type for its meaning.
- **Quality report** — narrative, next actions (“close this gap”), Markdown export; works in 100% SKU mode.
- **Scale helpers** — facet filters, pagination, bulk link/status, CSV requirement import, config rules, impact preview.

## Functional diagrams → verification (the power feature)

Most tools stop at a pretty flowchart. Open Quality Guardian treats the **functional diagram as an executable quality contract**: behaviour you can draw is behaviour you can prove.

### Diagram editor — behaviour the program can see

On **Functional diagrams** you author product behaviour the way a program manager and a systems engineer both understand it:

- **Swimlanes** for roles / subsystems (terrain awareness, robot state, collision avoidance, …).
- **Step kinds** that match real control flow: **Start**, **Action**, **Decision**, **Sync**, **End**.
- **Labeled edges** on decisions (`yes` / `else` / threshold branches) — the labels are not decoration; they become branch obligations later.
- Built on **React Flow**: drag from the palette, connect crimson handles, rename in the inspector, rearrange by lane, save back to the function artifact.

You are not dumping a Visio export into a wiki. The graph lives on the same digital thread as requirements, allocations and V&V.

### Generate test cases from the control-flow graph

When the diagram is ready, open **Generate test cases** on the same page. The backend walks the diagram as a **CFG (control-flow graph)** and builds verification *obligations* — then materialises them as draft **test cases** on the V side, already linked with `verifies` to that function.

Choose the depth that matches your review gate:

| Mode | What it generates | When to use it |
| --- | --- | --- |
| **Full graph** | Happy path start→end, every reachable node, every control-flow edge | Structural coverage / “did we even exercise the design?” |
| **Branches** | Reach each decision and take **every** outgoing labelled branch | Classic decision/branch coverage for safety and logic reviews |
| **Conditions** | Atomic TRUE/FALSE on decision text, plus optional **boundary / corner-case** hints (`distance < threshold` → just below / equal / above) | Stronger condition-style thinking before MC/DC-grade tooling |
| **Selected steps** | One draft per picked action / decision / sync | Focused campaigns: only the risky steps, or a demo path |

**Analyze CFG** first if you want a health check: node/edge counts, reachability, incomplete decisions, unlabeled branches — without creating tests yet.

### Why this is more than “AI wrote some test names”

- **Deterministic & explainable** — obligations come from graph structure and edge labels you authored, not a black-box prompt. Auditors can ask “why this test?” and you point at a branch.
- **Idempotent regenerate** — re-run after you edit the diagram: matching drafts update; **verified** tests are left alone; obsolete drafts of the *same* mode are soft-blocked; other modes’ suites stay intact. Safe to iterate design without destroying evidence.
- **Threaded into quality** — generated cases carry `extra.source = "diagram-generator"` and obligation keys. After you have generated once, **Quality findings** can flag untested branches and structural diagram issues so the score reflects behaviour coverage, not only “someone typed a test ID”.
- **Closes the right side of the V** — F (behaviour) and V (proof) stop being two disconnected spreadsheets. The same swimlane that sells the feature to stakeholders becomes the skeleton of the verification plan.
- **Fits complex SoS programs** — vacuum robots, vehicles, industrial cells: decisions and sync bars are where integration bugs hide. Generating branch/condition drafts forces those paths onto the V&V backlog early.
- **Human stays in control** — drafts land as `draft` with progress to refine; owners, verdicts, and (later) evidence packages still belong to the team. The tool removes blank-page work, not accountability.

### Typical flow

1. Compose or open a function with lanes and a decision (seed example **F-TA** already has `distance < threshold`).
2. Polish the diagram in the studio; label every decision branch.
3. Pick **Branches** or **Conditions** → **Create / re-create tests**.
4. Review drafts under **V&V tests**, hang them on the right V-station, record verdicts.
5. Watch **Quality report** / findings for remaining diagram gaps as the design evolves — regenerate when the graph changes.

This is verification *planning* from behaviour, not formal theorem proving — and that is exactly what most complex-product programs need on day one: **no silent untested branch between “we drew it” and “we shipped it.”**

## How it's looks like - you think oldschool, I think sky is a limit :-)

![](/assets/ss1.png)
![](/assets/ss2.png)
![](/assets/ss3.png)
![](/assets/ss4.png)
![](/assets/ss5.png)
![](/assets/ss6.png)
![](/assets/ss7.png)
![](/assets/ss8.png)
![](/assets/ss9.png)


## Developer mode & how to run on Linux OS?

```bash
docker compose up --build
```

- UI: [http://localhost:5173](http://localhost:5173)
- API: [http://localhost:8000/api/health](http://localhost:8000/api/health)
- OpenAPI: [http://localhost:8000/docs](http://localhost:8000/docs)

Hot reload is on for both FastAPI (`--reload`) and Vite. Postgres data lives in a compose volume.

### Tests & coverage

```bash
make test            # backend + frontend, in throwaway containers (same checks as CI)
make test-backend    # pytest + branch-coverage gate (in-memory SQLite, no stack needed)
make test-backend-pg # the same backend suite against a throwaway PostgreSQL 16
make test-frontend   # tsc typecheck + Vitest (Istanbul branch coverage) + production build
make check-concepts  # the concept registry still matches the code (part of `make test`)
make concepts        # regenerate docs/concepts.md after editing the registry
make mutate          # mutation spot-check of the core logic (slow; not part of `make test`)
```

**Concepts are documented from one source.** `frontend/src/concepts/concepts.json` describes every concept users meet; the app reads it (`src/concepts`) and `make concepts` renders it as [docs/concepts.md](docs/concepts.md). `make check-concepts` (and CI) fails when the backend gains an enum value, finding rule, generation mode or station status with no entry, when an entry describes something removed, or when a number in the prose (score weights, thresholds) no longer matches the code. Write numbers as `{{fact}}` placeholders rather than copying them.

Coverage says a line ran; **mutation testing** says a test would notice if it were wrong. `make mutate` changes the core logic one small step at a time (flipped comparison, `and`↔`or`, negated condition, off-by-one constant) and fails if the tests still pass on any mutant. Backend: `backend/scripts/mutate.py` mutates `services/config.py`, `quality.py` and `diagram_verify.py` automatically (pick others with `make mutate-backend MUTATE_MODULES=app/services/quality.py MUTATE_TESTS=tests/test_quality.py`). Frontend: `frontend/scripts/mutate.mjs` runs a hand-picked list for `tree.ts` and `workflow/convert.ts`. A survivor means a missing test, or code that can never make a difference — remove it.

Target: **≥ 80% branch coverage, backend and frontend measured separately.** CI (`.github/workflows/ci.yml`) enforces a ratchet on the totals (backend branches ≥ 98%, frontend branches ≥ 98% and statements/lines ≥ 95%) and requires ≥ 80% coverage of the lines each pull request changes (`diff-cover`).

Frontend tests render the real routes against an in-memory fake backend: [MSW](https://mswjs.io) answers `fetch("/api/...")` from the fixture product in `frontend/src/test/fixtures.ts` and records every request, so a test can drive the UI and assert exactly what it sent (`lastCall("POST", "/bulk/links").body`). Helpers live in `frontend/src/test/` (`renderApp(path, { mode, configId })`, `failNext(...)`, `hang(...)`); jsdom shims for React Flow and Recharts are in `setup.ts`.

## Stack

| Layer | Choice |
| --- | --- |
| Backend | Python 3.12, FastAPI, SQLAlchemy, Pydantic, PostgreSQL |
| Frontend | React 18, Vite, TanStack Query, React Router, React Flow, Recharts, React Three Fiber |
| Dev runtime | Docker Compose |

## Domain (short)

Every program is a **project**. Quality work items are **artifacts** (requirement, function, logical block, software/hardware component, test, CAD, KiCad, BOM, specification). **Trace links** (`satisfies`, `allocates`, `implements`, `verifies`, `validates`…) stitch the V. Quality rules emit **findings** when a requirement has no verification, a function has no allocation, a test failed, or schematic parts drift from the BOM. Every term is explained, with its consequences, in [docs/concepts.md](docs/concepts.md).

The backend is built with Python (FastAPI), and the frontend with React. To run the development environment on Linux, use: `docker compose up --build`. The core of the platform is not "just another task tracker," but rather the quality of a complex product: ensuring that requirements have supporting evidence, functions have assigned resources, and that CAD/BOM/KiCad data and tests all remain aligned with the same underlying thread.
