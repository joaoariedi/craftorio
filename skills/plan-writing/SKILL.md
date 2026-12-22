---
name: plan-writing
description: Writes and scores the plan of a work item (docs/work/<item>/plan.md, and its translation when the project keeps one) - the files that change, the order of work, the risks and the proof, plus the rubric the reviewer scores it with. Use in the write-doc workflow for the plan stage, once the spec is signed off; the accepted plan replaces the developer's brief and the issues of the Code & Build runs are filed from it.
summary: "Plan structure (files that change, order of work, risks, proof) and scoring rubric"
used_by: "write-doc (`document: plan`)"
uses: [human-writing]
---

# Plan

The plan turns a signed-off spec into the work the Code & Build runs do. The owner (engineer or
tech lead) accepts it (Accept plan) before the issues are filed from it; the developer reads the
issue, never a separate brief. The runs never write `docs/work/`: the post-flow (`sdlc-record`,
`sdlc-test`, `sdlc-release`) records what they produced.

## Before writing

- Start from the signed-off spec of the item; every step of the plan serves its requirements
  (name them: R1, R2…).
- Read the code the plan touches: name the files and modules that change, never line numbers.
- Compare proposed changes with the protections in the accepted intent and signed spec. Cite a
  conflict and the upstream decision it needs, such as approval to change a fixed test assertion.
  A plan decision alone cannot override a signed restriction.
- After a decision is recorded, reconcile the file list, steps, risks and proof with the chosen
  option. Check both languages and remove tasks or promises that belong to an unchosen option.
- Verify example values, inputs and boundaries with the code or fixtures. Label illustrative
  examples and identify assumptions or unverified results as risks.
- You run unattended: every open decision gets a `**Recommended:**` line with your answer, inside
  `## Risks` (see below): a plan has no Open questions section.
- A document with a translation: keep the headings in the same order in the source and in the
  translation (the editor aligns them).

## Required structure

Front matter (`item`, `stage: plan`, `status: draft`, `date`), then exactly these sections, the
Progress table last:

```
# Plan: <Item title>

## Files that change
**New** and **Changed**: one line per file or module, what it gets.

## Order of work
The steps in order, each small enough for one issue, with the requirements it serves.

## Risks
What can go wrong (migrations, size caps, security, a contract other code reads), each with its
mitigation.

**D1. <an open decision>**

**Recommended:** <answer and why>.

- Alternatives: <option>; <option>

## Proof
How each requirement is shown done: the tests (unit, E2E scenarios), the screenshots, a
simulated run.

## Progress
| Step | Status | Run | Commit / PR | Issue |
|---|---|---|---|---|
| 1. <step 1 of the order of work> | not started |  |  |  |
```

**Open decisions** (#808) live at the end of `## Risks`, one `**D<n>.**` label each with its
`**Recommended:**` line and its alternatives, three paragraphs with a blank line between them, the
labels in the document's language (each file's own, as your prompt names them): an unknown is a
risk until someone decides it. Never add an Open questions section to a plan, in any
language; the reviewer never asks to move a decision out of Risks.

The plan always ends with `## Progress`: one row per step of the order of work, in the same order,
Status `not started`, Run, Commit / PR and Issue empty (Issue gets the `#n` when the step names its
issue). The writer never fills Run or Commit / PR: the post-flow (`sdlc-record`) marks the row of
each run. A translation, when the project keeps one, ends with the same table in its language, e.g.:

```
## Progresso
| Passo | Status | Run | Commit / PR | Issue |
|---|---|---|---|---|
| 1. <passo 1 da ordem do trabalho> | não iniciado |  |  |  |
```

## Scoring rubric (0–10 each)

| Criterion | 10 means |
|---|---|
| **Traceability** | every step serves a requirement of the spec, and every requirement has a step |
| **Files** | the files and modules that change are named, new apart from changed |
| **Order** | the steps are in a buildable order, each one an issue's size |
| **Risks** | the real risks found, each with a concrete mitigation |
| **Proof** | every requirement has a check a reviewer can run or look at |
| **Translation** | (a document with a translation) the same sections in the same order |

Final score = simple average of the criteria, one decimal place.

## Done when

The four sections and the Progress table (one row per step) are present in both languages, the
front matter is complete, every requirement
of the spec has a step and a proof, and every open decision has its **Recommended:** line inside
Risks.
