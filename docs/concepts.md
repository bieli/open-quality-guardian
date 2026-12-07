# Concepts: what each one means and what it changes

<!-- Generated from frontend/src/concepts/concepts.json by `make concepts`. Edit that file, not this one. -->

Open Quality Guardian is built on a handful of systems-engineering ideas. Each one below says what it is in
plain language, **what it changes** in the app (score, findings, V-model status, generated tests), the
mistake people make most often with it, and where it helps, the equivalent in tools you may already use.
The same text appears in the app.

- [Viewpoints (R-F-L-P-T-A)](#viewpoints-r-f-l-p-t-a)
- [Domains](#domains)
- [Artifact kinds](#artifact-kinds)
- [Trace link types](#trace-link-types)
- [Lifecycle statuses](#lifecycle-statuses)
- [Finding severities](#finding-severities)
- [Quality findings](#quality-findings)
- [The quality score](#the-quality-score)
- [V-model station status](#v-model-station-status)
- [Configurations (150% and 100%)](#configurations-150-and-100)
- [Test generation from diagrams](#test-generation-from-diagrams)

## Viewpoints (R-F-L-P-T-A)

Every artifact sits in one viewpoint: the angle from which it describes the product. Read them left to right as a story: what is needed (R), what the product does (F), how it is organised (L), what is actually built (P), how it is proven (T), plus engineering data (A).

### Requirements · `R`

What the product must do or be: stakeholder needs, customer features and requirements.

- **Changes:** Requirement coverage in the quality score counts artifacts of the requirement kinds, wherever they sit; R is where they normally live.
- **Like:** Epics and user stories, a PRD, a customer spec.

### Functional · `F`

What the product does, independent of how: functions and their behaviour diagrams (swimlanes).

- **Changes:** Function diagrams can generate verification test cases (see Test generation from diagrams).
- **Changes:** A function with no outgoing link is reported as missing an implementation.
- **Like:** Use cases, a feature's flow chart.

### Logical · `L`

How the work is organised into blocks (sense, compute, actuate), still without naming a chip or a code module.

- **Changes:** A logical block with no outgoing link is reported as missing an implementation.
- **Like:** An architecture diagram's boxes.

### Physical · `P`

What will actually be built or bought: software components and hardware parts.

- **Changes:** Hardware parts connect to the BOM; BOM lines can link to the artifact they realise.
- **Like:** Repositories, services, boards, purchased parts.

### Tests (verification & validation) · `T`

The evidence side: test specifications and test cases with their verdicts.

- **Changes:** The impact preview lists anything in T as a test.
- **Changes:** The score's test pass rate counts only the test kinds (test case, test specification), whichever viewpoint they are in.
- **Watch out:** A test filed under another viewpoint still counts in the score, but the impact preview will not show it as a test unless it is a test specification.
- **Like:** A test plan, a QA tracker.

### Artifacts (engineering data) · `A`

Engineering data that supports the design: CAD, KiCad schematics and PCBs, 3D models, specifications.

- **Changes:** KiCad schematics are compared with the BOM (see the bom.schematic finding).
- **Like:** The PLM or file server where drawings live.

## Domains

The engineering discipline an artifact belongs to. Domains only group and filter: they change no rule or score, but the quality summary breaks progress and verification down by domain.

### System · `system`

The product as a whole, across disciplines. The default.

### Software · `software`

Code, firmware and apps.

### Hardware · `hardware`

Boards, sensors, actuators and other physical parts.

### Mechanical · `mechanical`

Housing, structure and moving parts.

### Electrical · `electrical`

Power, wiring and electronics design.

### Product · `product`

Customer-facing scope: features, positioning, packaging.

## Artifact kinds

What an artifact is. The kind decides which quality rules apply to it, so choosing the wrong kind silently switches rules on or off.

### Stakeholder need · `stakeholder_need`

What a customer, user, regulator or the business needs, in their words.

- **Changes:** Counts as a requirement in coverage.
- **Changes:** Must have an outgoing link (refinement) and a verifies/validates link, or a coverage gap is reported.
- **Changes:** Without an owner, it gets an ownership warning.
- **Like:** A customer interview finding, a regulation clause.

### Customer feature · `customer_feature`

A capability the customer will recognise and pay for.

- **Changes:** Counts as a requirement in coverage.
- **Changes:** Must have an outgoing link (refinement) and a verifies/validates link, or a coverage gap is reported.
- **Changes:** Without an owner, it gets an ownership warning.
- **Like:** An epic, a roadmap item.

### Requirement · `requirement`

A testable statement of what the system, software or hardware must do.

- **Changes:** Counts in requirement coverage, but only if it has no child requirements: splitting one replaces it by its children in the count.
- **Changes:** Must have an outgoing link (allocation) and a verifies/validates link, or a coverage gap is reported.
- **Changes:** Without an owner, it gets an ownership warning.
- **Watch out:** Coverage can jump when a requirement is split into children, without any new test.
- **Like:** A user story's acceptance criteria, a 'shall' statement.

### Function · `function`

Something the product does, described as behaviour. Can carry a swimlane diagram.

- **Changes:** Needs an outgoing link, or it is reported as missing an implementation.
- **Changes:** Its diagram can generate test cases and produce diagram findings.

### Action · `action`

A single step of behaviour, finer than a function.

- **Changes:** No quality rule of its own.

### Logical block · `logical_block`

A part of the logical architecture, such as 'sense' or 'compute'.

- **Changes:** Needs an outgoing link, or it is reported as missing an implementation.

### Software component · `sw_component`

A piece of software that will be built.

- **Changes:** No quality rule of its own; verify it by linking tests.

### Hardware component · `hw_component`

A physical part or board.

- **Changes:** No quality rule of its own; link BOM lines and tests to it.

### Test specification · `test_spec`

How something will be verified: the method, setup and pass criteria.

- **Changes:** Counts as a test in the pass rate (passed = status verified).
- **Changes:** A verifies/validates link from it is evidence for a requirement, whatever the test's status.

### Test case · `test_case`

One concrete check with a verdict. Diagram generation creates these.

- **Changes:** Counts as a test in the pass rate (passed = status verified).
- **Changes:** A verifies/validates link from it is evidence for a requirement, whatever the test's status.
- **Watch out:** A draft test that was never run still makes the requirement it verifies count as verified.

### BOM · `bom`

A bill-of-materials document as an artifact. The BOM lines themselves are managed on the BOM tab.

- **Changes:** No quality rule of its own.

### CAD · `cad`

A mechanical design file or assembly.

- **Changes:** No quality rule of its own.

### KiCad schematic · `kicad_sch`

An electronics schematic, with its component list.

- **Changes:** Its components are compared with the BOM: parts missing from the BOM produce a bom.schematic warning.

### KiCad PCB · `kicad_pcb`

A circuit-board layout.

- **Changes:** No quality rule of its own.

### Electrical · `electrical`

Electrical design data other than KiCad files.

- **Changes:** No quality rule of its own.

### 3D model · `model_3d`

A 3D visualisation of the product or a part.

- **Changes:** No quality rule of its own.

### Specification · `specification`

A product or system specification document.

- **Changes:** No quality rule of its own.

### Diagram · `diagram`

A standalone diagram. Behaviour diagrams that generate tests belong on a function instead.

- **Changes:** No quality rule of its own; only a function's diagram is analysed.

### Document · `document`

Any other document worth keeping on the thread.

- **Changes:** No quality rule of its own.

## Trace link types

A trace link connects two artifacts and has a direction: from the source to the target. Two things decide what a link does: its direction (any outgoing link counts as 'something downstream') and its type (only verifies and validates count as evidence).

### satisfies · `satisfies`

The source fulfils the target, for example a design satisfying a requirement.

- **Changes:** Counts as an outgoing link for the source. Not evidence of verification.

### refines · `refines`

The target states the source in more detail. Used from a need or feature to the requirements that refine it.

- **Changes:** Gives the need or feature its 'requirement refinement'. Not evidence of verification.

### allocates · `allocates`

The source is assigned to the target to carry out: a requirement to a function, a function to a logical block.

- **Changes:** Gives a requirement its 'architecture allocation'. Not evidence of verification.

### implements · `implements`

Used from a logical block to the physical component that realises it.

- **Changes:** Gives a function or logical block its 'implementation'. Not evidence of verification.

### verifies · `verifies`

From a test to what it proves: the test checks that the target was built right.

- **Changes:** Evidence for a requirement when the other end is a test (whatever its status) or anything with status verified.
- **Changes:** Satisfies the 'verification' and 'validation' needs in the missing-links check.
- **Watch out:** Use verifies, not traces, between a test and a requirement: only verifies and validates count as evidence.

### validates · `validates`

From a test to a need or feature: the test checks that the right thing was built.

- **Changes:** Counts as evidence exactly like verifies.

### derives · `derives`

The target was derived from the source, for example a software requirement derived from a system requirement.

- **Changes:** Counts as an outgoing link for the source. Not evidence of verification.

### traces · `traces`

A generic 'is related to' when no other type fits.

- **Changes:** Counts as an outgoing link for the source. Not evidence of verification.
- **Watch out:** Easy to pick by default, but it proves nothing: a requirement traced to a test stays unverified.

## Lifecycle statuses

Where an artifact is in its life. Only three statuses change any calculation: verified, failed and (for generated tests) blocked. Progress is a separate 0-100 number that people type in.

### Draft · `draft`

Being written. Generated test cases start here.

### In review · `in_review`

Waiting for review. No effect on any calculation.

### Approved · `approved`

Agreed and baselined. No effect on any calculation.

### In progress · `in_progress`

Being worked on. No effect on any calculation.

### Implemented · `implemented`

Built, not yet proven. No effect on any calculation.

### Verified · `verified`

Proven to meet its requirement.

- **Changes:** A verified test counts as passed.
- **Changes:** A verified requirement counts as covered by itself, with no test linked.
- **Changes:** Anything verified is evidence for a requirement it is linked to by verifies or validates.
- **Changes:** Diagram regeneration never rewrites or retires it.
- **Watch out:** Setting a requirement's own status to verified makes it covered without any evidence.

### Failed · `failed`

Checked, and it did not pass.

- **Changes:** Any failed artifact produces a critical verification.failed finding.
- **Changes:** Turns its V-model station failed.
- **Changes:** Diagram regeneration never rewrites or retires it.

### Blocked · `blocked`

Cannot proceed. Diagram regeneration also uses it to retire generated drafts the diagram no longer needs.

- **Changes:** A blocked generated test no longer covers its diagram branch, so the branch shows as untested.

## Finding severities

How serious a quality finding is. Gaps and criticals lower the score; on a V-model station every finding counts, whatever its severity.

### Info · `info`

Worth knowing; nothing to fix yet.

- **Changes:** Not counted in the score; counts toward a station's failure threshold.

### Warning · `warning`

Likely a problem; check it.

- **Changes:** Not counted in the score; counts toward a station's failure threshold.

### Gap · `gap`

Something required is missing: a link, a test, a branch.

- **Changes:** Each open gap takes 4 points off the score's gap-health component.

### Critical · `critical`

A verdict says something is wrong.

- **Changes:** Counts like a gap in the score, and is listed separately as critical.

## Quality findings

The checks the quality engine runs. In the full (150%) view findings are saved, and rebuilt whenever the score or the findings are shown; in a configuration (100%) view they are computed for that configuration only and never saved.

### Missing trace links · `traceability.coverage`

A need, feature, requirement, function or logical block is missing a link the V-model expects.

- **Changes:** Needs and features need an outgoing link and a verifies/validates link; requirements need an outgoing link and a verifies/validates link; functions and logical blocks need an outgoing link.
- **Changes:** Severity gap. An artifact with children is not checked: its children are.
- **Watch out:** Direction matters: a link from a requirement to a function gives the requirement its allocation, but a link drawn from the function to the requirement does not.
- **How to fix:** Add the missing link from this artifact: refines, allocates or implements toward the next level down, and a verifies or validates link from a test.

### No owner · `ownership`

A need, feature or requirement has nobody responsible for it.

- **Changes:** Severity warning. Other kinds are not checked.
- **How to fix:** Set the Owner field on the artifact.

### Failed verification · `verification.failed`

An artifact has status failed.

- **Changes:** Severity critical. The detail shows the artifact's description, if it has one.
- **How to fix:** Fix the product or the test, run it again and record the new verdict.

### Schematic parts not on the BOM · `bom.schematic`

Components in a KiCad schematic are missing from the BOM (matched by part number or name).

- **Changes:** Severity warning. Lists up to 8 parts, in schematic order. Only checked once the BOM has at least one line.
- **How to fix:** Add the listed parts to the BOM, or correct their values in the schematic so they match a BOM part number or name.

### Unreachable step · `diagram.unreachable`

A step in a function's diagram cannot be reached from the start.

- **Changes:** Severity warning.
- **How to fix:** Connect the step to the flow, or delete it.

### Step cannot reach an end · `diagram.no_end`

From this step there is no path to an end node.

- **Changes:** Severity info.
- **How to fix:** Add a path from this step to an End node.

### Incomplete decision · `diagram.decision_incomplete`

A decision has fewer than two outgoing branches.

- **Changes:** Severity gap.
- **How to fix:** Give the decision at least two outgoing branches.

### Unlabelled branch · `diagram.unlabeled_branch`

A decision branch has no label, so its generated test will have a placeholder name.

- **Changes:** Severity warning.
- **How to fix:** Label every outgoing branch of the decision (for example yes / else) in the diagram studio.

### Untested branch · `diagram.branch.untested`

A decision branch has no active generated test.

- **Changes:** Severity gap.
- **Changes:** Only reported after tests have been generated once for this diagram, so the first generation can add gaps.
- **Watch out:** Deleting generated tests does not hide this: once a diagram has been generated, its untested branches stay reported.
- **How to fix:** Generate tests in Branches or Conditions mode, or take the retired test for this branch out of blocked.

## The quality score

A single 0-100 number: four components, each 0-100, weighted and added up. It is a summary for conversations, not a verdict: two of its inputs (progress and statuses) are typed in by people.

### Requirement coverage (35%) · `coverage`

The share of requirements (needs, features and requirements without children) with evidence of verification.

- **Changes:** Evidence is a verifies/validates link to a test of any status, or to anything verified, or the requirement's own status being verified.
- **Watch out:** Linking a draft test raises coverage before anything is run.

### Average progress (25%) · `progress`

The average of every artifact's progress percentage.

- **Watch out:** Progress is self-reported and nothing checks it.

### Test pass rate (25%) · `test_pass_rate`

The share of test cases and test specifications with status verified.

- **Watch out:** Generating tests from a diagram lowers it at first: every new draft is a test that has not passed yet.

### Gap health (15%) · `gap_health`

Starts at 100; each open gap or critical finding takes 4 points off.

- **Watch out:** It reaches 0 at 25 gaps. After that, new gaps no longer move the score.

## V-model station status

Each V-model station (stakeholder requirements, system requirements, software requirements, verification…) gets a status from the artifacts assigned to it. The rules are checked top to bottom; the first one that fits wins.

### Failed · `failed`

Any of its artifacts has status failed, or its artifacts have 3 or more findings.

- **Watch out:** Findings of any severity count, so 3 warnings or infos fail a station too.

### Verified · `verified`

At least 80% of its artifacts are verified and their average progress is at least 80%.

### In progress · `in_progress`

Average progress is at least 40%.

### Draft · `draft`

Anything else, including a station with no artifacts.

## Configurations (150% and 100%)

One project can describe several product variants. The full view shows everything any variant could contain; picking a configuration narrows every page to one sellable product.

### 150% view · `view_150`

Everything in the project, across all variants: no configuration selected.

- **Changes:** Findings are saved, and rebuilt whenever the score or the findings are shown.
- **Like:** The whole product line.

### 100% view · `view_100`

One named configuration selected: only what that product contains.

- **Changes:** Requirements, tests, BOM, findings and the score are all filtered to it.
- **Changes:** Links to artifacts outside the configuration are ignored.
- **Changes:** Findings are computed for the view and not saved.
- **Like:** One SKU you can ship.

### Variant (dimension) · `variant`

A choice the product line offers, with its possible values, such as navigation: IR or LiDAR.

- **Like:** A product option, a trim level.

### Configuration (SKU) · `named_configuration`

A named product that picks one value for each variant, such as 'Pro LiDAR'.

- **Watch out:** If a configuration does not pick a value for a variant, every artifact limited to that variant is left out of it.

### Effectivity · `effectivity`

Which variant values an artifact or BOM line applies to, such as navigation = LiDAR.

- **Changes:** An artifact appears in a configuration only if every variant in its effectivity matches.
- **Watch out:** Empty effectivity means 'applies to every configuration'.

### Configuration rule · `config_rule`

A constraint between variant values: when one value is chosen, another is required or excluded.

- **Changes:** Validating a configuration lists the rules it breaks. Rules do not stop you from saving it.

## Test generation from diagrams

A function's diagram can generate draft test cases, each linked to the function with verifies. Regenerating after a diagram change updates the matching tests, never touches tests with status verified or failed, and retires the same mode's tests that are no longer needed by setting them to blocked.

### Full graph · `graph`

A happy path from start to end, every step and every transition.

- **Changes:** The most tests; structural coverage.

### Branches · `branches`

Reach each decision and take every outgoing branch.

- **Changes:** Classic decision coverage. These tests are what clears untested-branch gaps.

### Conditions · `conditions`

Each atomic condition true and false, plus optional boundary values (just below, at, just above a threshold).

- **Changes:** Includes the branch tests too.

### Selected steps · `steps`

One test per step you pick.

- **Changes:** For focused campaigns. Without a selection, every action, decision and sync step.
