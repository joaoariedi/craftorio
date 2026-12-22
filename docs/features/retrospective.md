---
order: 700
---

<!-- section:workflows -->
## Retrospective (`workflows/retrospective.yaml`)

Monitor & Improve (#631; the old `run-retrospective.yaml` name still runs it). Given a `run_id`
(default `latest`: the most recent run of another workflow; an id with no run folder is refused before
the run starts), reads that run's `events.jsonl`, sessions, `decisions.tsv` and `summary.json` with the
`run-retrospective` skill, and proposes evidence-backed edits to skills and workflows
(`retrospective.md`, also copied into the analyzed run's folder; the `findings` output). It only
proposes. Feature's `retrospective` input chains it on the run that just ended.

Craftorio also requests a focused retrospective after three failures of the same command in a
step, a cost or duration regression, or two failures of the same workflow step across runs or
rounds. An automatic retrospective uses one model request with no tools. The engine supplies
log excerpts from the affected step and current workspace files as evidence, including numbered
excerpts for large workflows. Automatic dispatch waits for a provider
that can enforce the request limit. Manual retrospectives can still use the selected provider's
read tools.

Automatic dispatch reserves estimated usage against the applicable Night watch, daily, and
monthly limits, including usage from other active runs. It reserves tokens and dollars for
the prepared input and bounded output, then rechecks the reservation with the assembled prompt
before calling the model. Regression windows follow completion order. The workspace retains
pending findings and retries runs whose event logs could not be read, including after a restart. A trigger stays
closed to new requests while its retrospective runs or its proposals await review.

Findings are looked at when a run ends. One that cannot start yet waits, and is looked at again when something that
could let it start changes: a place in the daily limit, a new day or month, the mode, a limit, a budget or a price, the
Night watch, a reservation that ends, or a proposal you apply or dismiss. **Skills → Self-improvement** says when the
selected mode lets them run.

The structured proposals appear in **Skills → Learnings inbox** with their run evidence and
diff. If the inbox is temporarily unavailable, it retries publishing the saved proposals
without calling the model again. Only the owner's **Apply** click can write a proposal. The inbox refuses a stale diff
without changing the target, and flags changes to mandatory checks. Full unit and E2E suites
remain required before merge.
