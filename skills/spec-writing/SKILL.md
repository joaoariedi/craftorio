---
name: spec-writing
description: Writes and scores the spec of a work item (docs/work/<item>/spec.md, and its translation when the project keeps one) - numbered testable requirements, the design, the areas of concern and the open questions with a recommended answer, plus the rubric the reviewer scores it with. Use in the write-doc workflow for the spec stage, once the intent is accepted.
summary: "Spec structure (requirements R1…, design, areas of concern, open questions) and scoring rubric"
used_by: "write-doc (`document: spec`)"
uses: [human-writing]
---

# Spec

The spec turns an accepted intent into requirements the tests can check and a design the tech
lead signs. The owner signs it off (Sign off spec) before the epic and its phase issues are
created.

## Before writing

- Start from the accepted intent of the item; every requirement serves its outcome.
- Read the code and the docs the design touches; name modules and contracts, not line numbers.
- Read the tests for behavior the intent protects and behavior the design changes. Check fixed
  lists, counts and other assertions that may encode a protected contract. If a requirement and
  an existing contract conflict, identify both and present the smallest exception for sign-off.
  Carry the current restriction forward until the owner explicitly decides the exception.
- Verify example values, inputs and boundary cases against the code or fixtures. Check that the
  design's contract has the inputs each acceptance criterion needs and that invalid inputs are
  handled before comparisons. Label illustrative values and state assumptions explicitly.
- You run unattended: every open decision gets a `**Recommended:**` line with your answer.
- A document with a translation: keep the headings and the **R1.** / **D1.** labels in the same
  order in the source and in the translation (the editor aligns them).

## Required structure

Front matter (`item`, `stage: spec`, `status: draft`, `date`), then exactly these sections:

```
# <Item title>

## Requirements
**R1. <one testable requirement>** Its acceptance criterion.
**R2. …** numbered in order, without gaps.

## Design
How the requirements are met: modules, contracts, data, screens; one-way-door decisions with
their reason.

## Areas of concern
Risks, migrations, security and privacy, what a reviewer must look at, each with its mitigation.

## Open questions
**D1. <question>**

**Recommended:** <answer and why>.

- Alternatives: <option>; <option>
```

A decision is three paragraphs (a blank line between the question, the recommendation and the
alternatives), so the reader shows them apart. Its labels are in the document's language (each
file's own: the source's and the translation's), as your prompt names them.

## Scoring rubric (0–10 each)

| Criterion | 10 means |
|---|---|
| **Traceability** | every requirement serves the intent's outcome |
| **Testable requirements** | each R<n> has a verifiable criterion, numbered in order |
| **Design** | it meets every requirement, names the contracts, records the hard-to-reverse choices |
| **Concerns** | the real risks found, each with a concrete mitigation |
| **Questions** | every open decision labelled, each with a recommended answer |
| **Translation** | (a document with a translation) the same sections and labels in the same order |

Final score = simple average of the criteria, one decimal place.

## Done when

The four sections are present in both languages, the requirements are numbered R1, R2… without
gaps, the front matter is complete and every open question has its **Recommended:** line.
