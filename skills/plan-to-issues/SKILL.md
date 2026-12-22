---
name: plan-to-issues
description: Turns a signed intent, spec and plan into the issues the factory will run - one issue per piece that ships on its own, each with a product part taken from the spec's requirements and a technical part refined against the code, sized and labelled, linked by dependencies, and grouped into stages that build the base first. Use after the Plan is signed (Documents › Create issues), before anything is filed.
summary: "Cuts a signed plan into refined, sized issues grouped in stages (base first, then behaviour, surfaces, integration), with dependency links and the questions only the owner answers"
used_by: "Documents (after the Plan is signed, before Create issues); the Product Owner (planning a signed plan onto the Roadmap)"
uses: [issue-writing, issue-triage, human-writing]
---

# Plan to issues

The plan says **what** changes and in which order; this skill decides **how the work is cut**
so that every issue reaches the developer ready: nothing to guess, nothing to look for, nothing
that waits on an issue that runs later. Spend the tokens here: an issue fixed now costs one
reading; an issue fixed in a run costs a review round, a CI round or a gate.

## Read the evidence first

- **The three documents**: the intent (the problem and who has it), the spec (the numbered
  requirements `R1…`, the design, the areas of concern, the decisions and their answers) and the
  plan (the files that change, the order of work, the risks, the proof).
- **The code on the current base**, for every file the plan names and every file its steps
  imply (the `issue-writing` skill, "Refine against the code"): the plan was written before the
  code was read this closely, and the base may have moved since it was signed.
- **Check what must stay unchanged before you split the work.** For each shared contract that
  changes, search the whole test tree for consumers by symbol, selector and old literal values.
  Read the matching assertions, including those in other features. A test deriving its expected
  values from the implementation can pass while a fixed list, count, snapshot or exact comparison
  elsewhere fails. Check the proposed result against each fixed expectation. If changing a protected
  test or file is the only way to satisfy another requirement, report a conflict before filing.
  Cite the specific assertion, both constraints and the smallest possible reconciliation.
- **The open issues and the runs in flight** that touch the same files (the `issue-triage`
  skill, sections 5 and 6), so the new issues do not collide with work already going.
- **The project's settings**: how many runs may go in parallel, whether the owner wants the
  stages sequential (one issue per stage), the languages the product ships.

## Cut the work

1. **List the units of change.** Start from the plan's steps, but cut by what ships and can be
   verified on its own, not by the plan's numbering: a step that touches the data model and a
   screen is two units; two steps that edit the same three lines are one.
2. **Size each unit** with the `issue-triage` rubric, after reading its files. Target
   **complexity ≤ 3** per issue: split a unit above it at a seam that leaves both halves
   verifiable (the contract first, then its users). Bundle two units only when both are ≤ 2, share
   files and subject, and the sum stays ≤ 3.
3. **Map every requirement.** Each `R<n>` of the spec lands in at least one issue (quote it in the
   product part); an issue that serves no requirement is a refactor or a follow-up and says so. A
   requirement no issue covers is a gap: report it, never drop it.
4. **Find the dependencies** per unit: it needs a type, table, channel, setting or component
   another unit creates; it edits the same lines; the plan says "after step n" (in any language:
   "depois do passo n", "after step n"). Those become `## Depends on` / `## Blocks`.

## Build the base first: the stages

Group the units into stages that run in order. Inside a stage, issues are independent (no shared
files, no dependency on each other) and may run in parallel when the project allows it; when the
owner wants sequential development, each issue is its own stage, in this same order.

| Stage | What goes in it | Why first |
|---|---|---|
| 1. **Base** | data model and file formats, contracts (channels, APIs, schemas), shared modules and settings with their defaults, migrations | everything else reads them; changing them later reopens every issue above |
| 2. **Behaviour** | the domain logic and the engine steps that use the base: rules, validations, the workflow changes | testable without a screen, and the screens need them |
| 3. **Surfaces** | screens, dialogs, notifications, texts in every shipped language | built on a behaviour that already works and is tested |
| 4. **Integration** | end-to-end scenarios across the pieces, the docs, the decisions log, measurements | proves the whole and records it |
| 5. **Cleanup** | removing what the change made obsolete (old paths, dormant code, flags) | only after the new path is proven |

- A unit goes in the **earliest stage whose dependencies are all in earlier stages**.
- **Conflicts beat parallelism**: two units on the same files never share a stage; the second
  waits.
- **Risky first inside its stage**: the unit with the plan's biggest risk or the most unknowns
  runs first, so a surprise shows up before the rest builds on it.
- **Large plans scale by waves**: when a stage would hold more than the project's parallel
  limit, split it into waves in the same order (base waves before behaviour waves), never by
  mixing stages.
- **Every stage leaves the product working**: a stage that would leave a half-built feature
  visible hides it behind its setting or keeps the old path until the surface stage.

## Later stages: a provisional technical part

An issue whose files or components are created by an issue of an earlier stage cannot have a
final technical part yet: the names, paths and functions it would cite do not exist. Write it
anyway, but honestly:

- **The product part is final**: it comes from the spec and does not change when the code does.
- **The technical part is provisional**: what is known now (the area, the contracts it will use,
  the risks), and a first line saying what it waits for:
  `Technical part provisional: refine when #<n> lands (it creates <what>).`
- **The label `refine-on-pull`** (created when missing), so the Backlog and the Roadmap show it.
- Its `## Expected files` lists only what exists or is certain; the rest is named in the
  provisional note, never invented. A translation catalog declares its keys only when all of them
  are certain; otherwise it is listed without keys until the issue is refined.

**When reviewing a pulled issue**, use the label and refinement stamp to identify what needs
checking. Read the code and pull requests from dependencies that have landed, confirm the
technical part, expected files, tasks and tests, and take any remaining decision to the owner.
Automatic revalidation on pull is tracked in [#841](https://github.com/eduardogalbiati/craftorio/issues/841).

## Write each issue

Each unit becomes one issue in the `issue-writing` format. Use the issues language supplied by the
caller for the title, prose, stage names and summary. Preserve requirement and decision IDs, values,
displayed product names, file paths and code identifiers. Keep technical markers in the forms the
engine reads.

- **Title**: the outcome of the unit, in the issues language, without the document's prefix
  ("Plan:", "Intent:") and without repeating the item's name twice.
- **Product part**: who is affected and what they will see, from the intent and the spec; the
  requirements it serves as `R<n>` and one concise statement of each applicable signed decision's
  effect, with the source document and decision ID or section.
- **The mockups of a screen issue**: the images the requirements it serves cite. The caller adds
  their links (`## Mockups`, before the technical part), so write neither the section nor a link,
  and never say that a requirement has no image when the spec cites one. Where a signed decision
  makes the screen differ from an older image, report the difference with its document and
  decision: the decision prevails. A requirement that cites no image asks for none.
- **`## Technical part`** (`## Parte técnica` in Portuguese; no other heading), after the product
  decisions and before `## Expected files`: the cause or the place, confirmed in the code; the design choices from the
  spec that apply; the plan's risk for this unit and what must not change.
- **`## Expected files`**: full paths, checked on the current base, `(new)` for files to create.
  Each translation catalog declares every key the unit adds, changes or removes (the
  `issue-writing` skill, "The keys of a translation catalog"); one undecided key means no keys on
  that catalog, and the technical part says what is undecided. When the caller takes the file list
  as data, give the keys there too.
- **`## Tasks`**: the acceptance criteria, including the plan's proof for this unit (each proof
  item becomes a test or a check), an "Unchanged" task, named tests, docs.
- **`## Depends on` / `## Blocks`** from step 4; the **epic** of the item as the parent.
- **Labels**: the kind, `complexity:n`, `impact:n`, the areas (create a missing label first).
- Close with `Refined against the code on <date> (<base> <sha>)`: it is the issue's freshness
  stamp, compared with the base and with its dependencies' merges when the issue is pulled.

## Ask before filing

A compatible gap is a detail the signed documents leave open. In an unattended run, use the
recommended answer, record its effect and source in the affected issue, and keep the full question
and alternatives in the summary. In an interactive run, ask for the answer when the owner needs to
make that choice.

A contradiction is a requirement or constraint that the code or another signed statement makes
impossible to satisfy as written. Report it separately, with the signed document and requirement
or section, an exact excerpt, evidence with a file and line or symbol, a specific alternative and
the affected issue titles. For example, the signed plan may require a new export column while
also committing to keep the fixed export schema. Wait for reconciliation
before filing any issue. Read the documents as signed. On recheck, retain each prior conflict
until you can cite the changed signed passage or changed code, give its exact excerpt and explain
how that evidence resolves the named conflict. An optional visual improvement that the
signed outcome does not require can be reported as a follow-up suggestion outside the issues and
their acceptance criteria.

## Output

1. **The stage plan**, one line per issue: stage · title · complexity · impact · depends on ·
   provisional (yes/no).
2. **The coverage table**: `R<n>` → issues; gaps in bold.
3. **The compatible assumptions**, with full questions, recommendations, sources and alternatives.
4. **The conflicts**, if any. A blocked result needs no filing draft. Keep optional follow-up
   suggestions separate from conflicts and acceptance criteria.
5. **The issues**, each body ready to file when there are no conflicts. The caller files them under
   their parent with stable keys, in stage order, so a dependency points to an issue filed earlier.

For Documents, also give the new epic an outcome title, a short objective and checkable criteria
from the signed documents, in the issues language. The service adds the technical order and links
after filing the children. Record the signed plan's chosen shared-PR decision, when applicable,
with its decision ID, exact choice and affected issue keys. In that group, a dependent issue can
check the earlier work on the shared branch. Technical stage order describes dependencies and does
not specify how many pull requests to open or how runs are dispatched.

Creating the issues twice must not create them twice: reuse the key the caller gives each unit.

## Done when

Every requirement is covered or reported as a gap; every issue whose technical part waits on an
earlier stage is marked provisional with `refine-on-pull`; every issue is ≤ 3 or explains why not, sits in
the earliest stage its dependencies allow, shares no files with another issue of its stage, has a
product part, a technical part refined against the code, named tests, labels and links; the
compatible assumptions are recorded and contradictions are reported before filing. The stage plan reads base → behaviour →
surfaces → integration → cleanup.
