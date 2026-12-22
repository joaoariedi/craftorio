---
name: pr-description
description: Writes the title and the parts of a pull/merge request's text for the team that reviews it - what changes for who uses it, what was done, how it was tested, what to look at with care. The engine writes the body from these parts. Use when opening or updating a PR/MR.
summary: "PR/MR title and text parts for the team: what changes, what was done, tests, care points"
used_by: "via `uses`"
uses: [human-writing]
---

# PR/MR description

Inspired by the pr skill in mattpocock/skills (MIT). The pull request is the only thing the
project's team sees of this work: write it for a person of that team, who knows the project and
nothing about how the change was produced.

Write the title and every part in the language the Language line names for the repository
(its saved setting, else the language of its README, commits and issues); closing keywords
(`Closes #n`) stay English.

## You give the parts, the engine writes the body (#612)

Never write the body on the command line: a body with headings, lists or code does not survive
it. Open the PR/MR with a short provisional body (the title and the `Closes #n` lines), then
answer the parts as data, in the step's `pr_text` output:

- `title`: imperative mood, under 70 characters, what changes for the user or the system
  ("Retry failed webhook deliveries with backoff"), not the files touched.
- `summary`: one to three sentences, what changes for who uses it and why. Markdown is fine:
  a short before/after snippet or a code block when it makes the change clear.
- `changes`: a short list of what was done, one line each, in the team's words (modules,
  behaviours), at most about six lines.
- `tests`: how it was tested, with the numbers you saw ("12 of 12 tests pass in
  `cart.test.js`; build not run"). Use measured results from the run, including tests executed to
  collect evidence or to verify the change. Leave the live CI state to the platform's checks.
- `coverage`: when an issue asks for a requirements table, give one row per required criterion.
  Keep the original ID in `criterion` and use `evidence` for the recorded test, result or
  observation. Add `gap` when a result is missing or a check remains manual, including when
  the criterion already has partial evidence.
- `care`: what a reviewer should look at with care (a data migration, a changed public API or
  event format, a removed behaviour, an external side effect). An empty list when there is
  nothing: the engine leaves the section out.

The engine fills the repository's own PR/MR template when it has one (its headings, in their
order) or uses an in-memory template. It points to current checks when the repository runs CI
on the request and otherwise states that CI does not run on requests. It adds one `Closes #n` line per issue of the run, and saves the body through the platform's REST API.

The engine also writes the run's evidence section (#616) from the evidence step's manifest:
the screens before and after, the commands and requests with their output. Never paste an
image, a screenshot link or the evidence's output into the body or the parts yourself. Refer
to the recorded result in `tests` or `coverage`. A requested but unavailable image remains a
manual check, recorded in the evidence rather than inferred from tests.

## Rules

- No word of the tool that produced it: no run, workflow, step, agent or session names, no
  internal review vocabulary, no commit hashes, no cost. The engine adds its own one quiet last
  line; never add a signature or a line saying who wrote it.
- No secrets, tokens or internal URLs that are not already in the repository.
- Short: a reviewer reads it in under a minute.

## Done when

The PR/MR has a title under 70 characters and `pr_text` has a summary, the list of changes and
the tests with real numbers (and care points when there are some).
