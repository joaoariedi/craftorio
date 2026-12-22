---
name: intent-writing
description: Writes and scores the intent of a work item (docs/work/<item>/intent.md, and its translation when the project keeps one) - the problem, the proposed outcome, who and what it affects, the constraints and the open questions with a recommended answer, plus the rubric the reviewer scores it with. Use in the write-doc workflow for the intent stage.
summary: "Intent structure (problem, proposed outcome, affected users and systems, constraints, open questions) and scoring rubric"
used_by: "write-doc (`document: intent`)"
uses: [human-writing]
---

# Intent

The intent is the first stage document of a work item: it says **what hurts** and **what good
looks like**, not how to build it. The owner accepts it (Accept intent) before anybody writes the
spec.

## Before writing

- Read what exists of the item (docs/work/<item>/) and the screens it is about; ground every claim
  in the product as it is.
- Keep the intent short enough to approve in one pass. Record product choices and constraints the
  owner needs to settle. Leave file layout, test commands, CI and release mechanics for the spec
  or plan unless the owner set one as a constraint.
- Verify the exact names, values and dates in examples against the product, its sample data or the
  source the owner provided. Mark an invented example as an illustration. Attribute the owner's
  examples and constraints to the owner, and mark what you inferred as an assumption or open question.
  Keep verified examples and their translations consistent.
- You run unattended: every open question gets a `**Recommended:**` line with your answer.
- A document with a translation: keep the headings and the **D1.** labels in the same order in the
  source and in the translation (the editor aligns them). Check both copies against the same
  evidence. Preserve names displayed by the product and the values they refer to in both copies.
- Read an accepted intent as evidence. Apply these checks when drafting or when the owner asks to
  revise it. Signing off or refining issues makes no changes to signed documents.

## Required structure

Front matter (`item`, `stage: intent`, `status: draft`, `date`), then exactly these sections:

```
# <Item title>

## Problem
Who has the problem, how it shows today (screens, numbers), why now.

## Proposed outcome
What is true once the item is done, observable by the owner; no design.

## Affected users and systems
The people, screens, services and workflows the change touches.

## Constraints
What must not change or break, budgets, deadlines, dependencies.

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
| **Problem** | the pain, the people and "why now" fit in one sentence anybody repeats |
| **Outcome** | observable, testable by the owner, free of design choices |
| **Reach** | every affected user, screen and system named |
| **Constraints** | real limits stated, nothing invented |
| **Questions** | every open decision labelled, each with a recommended answer |
| **Translation** | (a document with a translation) the same sections and labels in the same order |

Final score = simple average of the criteria, one decimal place.

## Done when

The five sections are present (in the translation too, when there is one), the front matter is
complete and every open question has its **Recommended:** line.
