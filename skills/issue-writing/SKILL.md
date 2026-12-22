---
name: issue-writing
description: Writes a GitHub/GitLab issue that someone else (a person or an agent) can pick up and finish without asking - a product part (who is affected, what they see, what they must see, the decisions taken) and a technical part refined against the code (the real cause, the files that change, the side effects), then a checklist of verifiable acceptance criteria. Use when filing a bug, an enhancement or a follow-up, and for each issue cut from a plan.
summary: "Issue structure: a product part and a technical part refined against the code, decisions taken, verifiable acceptance criteria, dependency links"
used_by: "via `uses`; Write & Review (`document_skill`); issue (issue_writer); write-doc (issue_refiner); test, sdlc-test (issue_filer); backlog-refresh (refresher); the Product Owner (Register an issue); plan-to-issues (each issue cut from a plan)"
uses: [human-writing]
---

# Issue writing

Platform-neutral: the `issue-creator-<platform>` skill says which command searches, creates or
updates the issue. The issue must stand alone: whoever implements it has not seen the
conversation, the run or the review that produced it.

**Spend the tokens here, not in the run.** Writing the issue is the cheapest moment to be right:
whatever is not settled now comes back as a review round, a CI round or a gate in the middle of
the run. Read the code each task touches before you write the task.

## Before writing

- **Search first.** If an issue already covers the problem, add a comment or update its task
  list instead of opening a duplicate. Link related issues instead of repeating them. Search
  open **and closed** issues with two keyword sets, and the open pull/merge requests.
- **Check it is still true.** Reproduce or re-read the behaviour on the current base. A change
  merged the same day can make the issue obsolete, or move the problem somewhere else; write the
  problem as it is now.
- **One problem per issue.** Split when the parts can ship independently or the task list
  goes past ~8 items; link the pieces to each other. Bundle only what shares the same files and
  subject and stays small (complexity ≤ 3 together).
- **Kind**: `bug` (something that exists behaves wrongly), `enhancement` (new or changed
  behaviour), `documentation`. Use the repository's existing labels only.

## Refine against the code

Do this before writing the technical part. Each line below was a real return from a developer
agent when it was skipped:

- **Every expected file exists** on the current base (`git ls-files <path>`), or is marked
  `(new)`. A path that does not exist is the most common mistake (a locale file looked for in the
  wrong package, a module that moved).
- **The cause is where the issue says.** Follow the call from what the person sees to the
  function that really produces it, and name that file and function. A title shown on a screen
  may be built by a helper in another package; a label may come from a prompt, not from the view.
- **The files the tasks really need are listed.** Search the strings, functions, settings and
  channels involved (`git grep`): the settings screen a new default needs, the translation files a
  text needs, the feature doc that describes today's behaviour.
- **Side effects searched.** What else reads what you change: callers, parsers of the same text,
  the tests that assume today's behaviour (count them). Each real one becomes a task or an
  "Unchanged" line. Example: a blank line added to a document block can make a parser stop early
  and another one read an answered decision as open.
- **Check protected behaviour.** For each shared contract that changes, search the entire test
  tree for the symbol, selector and previous literal values. Check fixed lists, counts and
  snapshots, including tests for other screens. Identify the exact assertion and compare the
  required edit with what must stay unchanged before proposing tasks.
- **Verify examples.** Check names, amounts and dates against the product or its fixtures.
  Mark invented examples as illustrations.
- **No contradiction.** The tasks agree with each other and with every decision recorded for this
  issue. When a decision changes, rewrite the tasks that said the opposite; never leave the old
  task next to the new decision. If the change conflicts with protected behaviour, documentation
  or another open issue, stop before filing, even without a plan. Quote the conflicting text,
  cite the evidence (file and line or issue link) and propose the smallest reconciliation.
  Wait for the owner to resolve it. An unattended caller returns the conflict without filing.
- **Size re-checked** after the reading (the `issue-triage` skill): raise `complexity:n` when the
  scope grew.
- **Decisions that belong to a person are not guessed.** Interactive (a person is there): ask the
  question with your recommendation before filing. Unattended, for compatible gaps only: record your assumption and the
  recommended default as a task ("Decide X; default Y because Z") and say so in the context.

## Title

Imperative or outcome-first, under ~80 characters, naming the behaviour that changes, not the
files: "Wait for CI without the LLM, and a cheaper model for ci_pusher",
"Human gates inside the run, not in a full-screen modal". No "Fix bug", no issue-type
prefixes, no trailing period, no document prefixes ("Plan:", "Intent:").

## Body

```
<Product: who is affected and what they see today, concretely: where (screen, step, command),
 what the person or the system does, and why it matters (cost, time, risk, confusion). For a bug:
 observed vs expected, and how to reproduce. Written so a product person can validate it without
 reading the technical part.>

<Evidence: the real case (run id, PR/issue number, log line, numbers, a screenshot path). Mark
 estimates as estimates ("~8k tokens, to confirm").>

**Decision (<who>, <date>): <the decision already taken, verbatim>**   ← one line per decision

<What must be true after: the behaviour in the person's words. Out of scope, when it helps.>

## Technical part   ← `## Parte técnica` in a Portuguese issue; no other heading

<Where the cause is (file and function, confirmed in the code), the side effects checked, the
 risks and what must not change. A small table when the issue compares roles, options, states or
 modes.>

## Expected files

- `<repository-relative path>`: <why it changes>
- `<path of a file to create>` (new): <what it holds>
- `<translation catalog>.json`, `<its other language>.json`: keys `<area.key>`, `<area.other_key>`

## Tasks

- [ ] **<Short bold lead>**: <one verifiable acceptance criterion: observable behaviour,
      where it applies, edge cases, what must NOT change>.
- [ ] ...
- [ ] **Unchanged**: <what keeps working as today>.
- [ ] **Tests**: <the test files to extend or create, and the case each proves>.
- [ ] **Docs**: <README/docs sections that change>, when user-facing or architectural.
      With a product-wide decision line: "record the decision in <the repository's decisions log>".

## External validation   ← only for proof outside the assigned workflow

<Plain prose. Owner, deadline, scenario, expected outcome, evidence and decision. No task boxes.>

## Depends on   ← only when it must wait for another issue

- #<n>

## Blocks   ← only when another issue waits for this one

- #<n>

Related: #<n> (<why>), #<n>.

Refined against the code on <date> (<base branch> <short sha>).
```

Put the product part first and keep it free of file names: the person who decides reads it; the
developer reads both.

`## Technical part` (`## Parte técnica` in Portuguese) is required, with exactly that text, after
the product decisions and before `## Expected files`: a later refresh replaces the issue from that
heading on, so instructions under any other name may survive beside the new ones.

The "Refined against the code" line is the issue's freshness stamp. An issue that waits on files
another issue will create keeps a provisional technical part and the `refine-on-pull` label (the
`plan-to-issues` skill); it is refreshed against the code when it is pulled, not guessed now.

## The keys of a translation catalog

A translation catalog is a `.json` file in a folder named `i18n`, `locales`, `locale`, `translations`
or `lang`. Its line under `## Expected files` declares every key the issue adds, changes or removes.
The roadmap runs two issues on one catalog together only when both declare their keys and none
overlap (`a.b` overlaps `a.b.c`); otherwise the second issue waits for the whole first run.

- **Format**: straight after the paths, `: keys` in English in every language, then each whole key
  in backticks, separated by commas, with no other text (a remark goes after a semicolon).
- **Every key, checked**: look up an existing key in the catalog on the base. List a new key only
  when the issue decides its exact name. A renamed key is two: the old name and the new one.
- **One undecided key means no keys on that catalog.** List its path alone and say in the technical
  part what is undecided: the issue waits, which is safe. The roadmap reads a partial list as the
  complete edit, so it is worse than none. Never write a guessed name, a wildcard, or a parent key
  that stands for children you do not know.
- **Every language**: one line lists the catalogs whose keys are the same. When the keys differ,
  each catalog has its own line with its own complete list.
- **A refresh** (`refine-on-pull` included) starts from the keys already declared: keep the ones
  still needed, add or remove the ones the refined tasks change, and drop the whole list when one
  becomes undecided. An issue that had no keys gains them when all can be determined.
- Never declare keys for a catalog that a script generates. Any other kind of shared file makes the
  second issue wait, whatever its line says.

What the roadmap answers when the first issue lists the line under `first`, for each second issue:

<!-- key examples: start -->
```
first
- `locales/en.json`, `locales/pt-BR.json`: keys `report.title`, `report.filter.month`

- `locales/en.json`, `locales/pt-BR.json`: keys `report.empty`, `menu.open`
=> keys_disjoint: starts

- `locales/en.json`, `locales/pt-BR.json`: keys `report.title`
=> keys_overlap: waits

- `locales/en.json`, `locales/pt-BR.json`: keys `report.filter`
=> keys_overlap: waits

- `locales/en.json`, `locales/pt-BR.json`
=> keys_missing: waits

- `locales/en.json`, `locales/pt-BR.json`: the new text
=> keys_missing: waits

- `locales/en.json`, `locales/pt-BR.json`: keys `menu.*`
=> keys_missing: waits

- `locales/en.json`: keys `menu.open`
- `locales/pt-BR.json`: the new text
=> keys_missing: waits

- `locales/en.json`: keys `menu.open`
- `locales/pt-BR.json`: keys `menu.open`, `report.title`
=> keys_overlap: waits
```
<!-- key examples: end -->

## Writing the tasks (the acceptance criteria)

Keep optional improvements outside the acceptance criteria. Record them separately as
suggestions that do not block delivery.

- Each task is **checkable by someone else**: a behaviour you can see, a command that passes,
  a value you can measure. "Improve performance" is not a task; "the `ci` step makes no model
  call while checks are pending" is.
- Lead with a **bold phrase** naming the capability, then the details after a colon.
- Say **where** it applies (screens, steps, files, platforms: Windows/macOS/Linux, GitHub/GitLab,
  every language the product ships) and the **edge cases** (empty state, failure, retry,
  concurrent use, offline, a second click, a resumed run).
- Keep the **invariants** explicit: "never crosses a human gate", "the conversation is not
  deleted", "simulated runs never call a real model", "creating twice does not create twice".
- Propose the implementation only as far as it was decided; otherwise give it as an example
  ("e.g. a `wait:` block or a built-in step type") and leave the choice open.
- **Name the tests**: the existing test file to extend or the new one, and the case it proves.
  Count the tests that assume today's behaviour and must change.
- **Verify incident evidence.** Check cause and measurements against the specific run and step.
  Keep attempts separate. If sources disagree, state what is unconfirmed. Never infer a failure
  cause from a summary alone, or attribute a whole run's cost to a single step. Do not copy
  historical incidents from earlier drafts. A merge conflict count may come from a test file
  name. Only cite a cause with the terminal event and the failing step as evidence.
- **Keep issues shareable.** Exclude private machine paths, account identifiers, credentials
  and raw logs. Use project-relative paths and the minimum sanitized evidence needed.
- **Check feasibility before filing or refining.** For each task, check the assigned workflow's
  permissions, tools and environment. Keep implementation, deterministic tests, instrumentation
  and reproducible fixtures in Tasks. Never ask a simulation-only agent to start a real run,
  call a live provider, use production credentials or bypass a safeguard.
- **Separate external validation.** If proof requires an unavailable environment, a live model,
  human approval or a deployed release, put the proof in a separate "External validation" section
  after Tasks, in plain prose without checkboxes or task IDs. State who validates, when it is due,
  the scenario, expected result, evidence to retain and what decision it gates. Preserve mandatory
  release checks and signed decisions. Do not defer work the assigned workflow can perform.
- **Measure claimed gains.** Include reproducible measurement steps and baseline data when
  available. Require a real before/after comparison only where it can run. Otherwise describe it
  under External validation and keep the measurement tooling in Tasks. Label simulated evidence.
- On refresh, replace superseded criteria throughout the draft, including duplicates. Preserve
  scope. Flag conflicting owner decisions for resolution instead of silently relaxing them.
- Order executable tasks by dependency, ending with tests, docs and applicable measurements.
- A **product-wide "Decision (owner)" line** (a rule for the whole product, not one screen's
  layout) gets a Docs task "record the decision in <the repository's decisions log>" (date, decision,
  why, issue; newest first), so the run that implements the issue adds the entry, or replaces the
  one it changes. Name the log the repository keeps (its agent instructions say where); skip the
  task when it keeps none.

## UI acceptance criteria (any issue that touches a screen)

What a screen does is not enough: a view can reorder, move and edit everything it should and still
be hard to use. For each screen, dialog or component the issue adds or changes, add tasks that say
**how** it looks and is used:

- **What leads**: the screen's one message (what a person gets from it in five seconds), the
  primary information of each element (an issue's title, not a file name or a run id), what is
  secondary, and how long text is cut (ellipsis, full text on hover).
- **The hierarchy, not only the content**: listing the sections to show is not enough. Say the
  text budget (a card: a one-line title and at most two lines before "more"), which numbers are
  shown as bars, scores or chips, and what sits behind "more" or an ⓘ (caveats, commands, raw
  lists only experts need).
- **Colour carries meaning**: strong colour only on what asks the person to act (a decision, a
  failure); what merely runs stays neutral.
- **Which controls**: a select or segmented toggle for a fixed list, a checkbox or switch for a
  flag, a badge for a state, text only for free values; where each edit happens (inline, an Edit
  form with Save/Cancel, a toggle saved at once).
- **The states**: empty, edit, error, running/loading (the screen switches first and shows a
  loader or skeleton), and read-only (what can't be edited, when).
- **Every language the product ships**: no English word left in another language's screen.
- **The widths**: the common laptop width (1366 px) and the collapsed menu, when the layout moves.
- **The shared components to reuse** (the project's badges, form fields, rows, switches, buttons),
  named, instead of new markup.
- **The screenshots that prove it**: the default view and each state opened by a click, with demo
  data that has the new fields.

Example: #110 (Roadmap items: issue titles first, badges, the mode editable in one click, an Edit
form with proper controls and Save/Cancel).

## Rules

- Write in the issues language the Language line names (Settings › Language; the interface language when unset).
  An addition to an existing issue is in that language too; never rewrite existing text only to
  translate it. Preserve requirement and decision IDs, values, product names, file paths, code
  identifiers and labels. Keep `## Expected files`, `## Depends on`, `## Blocks`, `- [ ]`, `#n`, closing
  keywords (`Closes #n`) and the freshness and provisional lines in the forms the engine reads.
- For issues from a signed plan, summarize the effect of each applicable signed decision once in the
  issues language and cite its document and decision ID or section. A compatible assumption needs
  only its recommended answer and source in the issue. Keep the full question and alternatives in
  the refinement summary.
- Style: the `human-writing` skill (#432): concrete names, numbers, paths, ids; no filler.
- `## Expected files` lists only the files the change is expected to modify or create, one
  repository-relative path per line in backticks, a file to create marked `(new)`; files read as
  evidence or context stay in the context. Start the line with the path: what comes after it
  describes the change, and a path named only there is context. It is an estimate: the project city's impact preview
  reads it first and measures it against the run's diff (#429), and the roadmap uses it to keep
  two runs off the same files, so a missing or malformed section holds the item back. Write full
  paths, never a bare file name, also in the tasks: a bare name can be read as a document the
  issue depends on. Omit it only when no file can be named.
- A translation catalog's line also declares its keys ("The keys of a translation catalog").
- `## Depends on` / `## Blocks` (#381) are the issue's dependency links, read by the Backlog, the
  roadmap's schedule and the agents: one `- #n` line per issue, nothing else in the section. Write
  `## Depends on` when the issue cannot start before another one (an order of work's "after step n",
  the same files changed in an order that matters); infer it from the order or the expected files,
  and record the assumption. Independent issues get neither section; a "Related:" line links
  without ordering. When you add a `## Depends on #n`, add `## Blocks` with this issue to #n.
- Labels: the kind, `complexity:n`, `impact:n` and the areas (the `issue-triage` skill). An issue
  without `complexity:n` is sized as 3 by every run.
- No secrets, tokens, personal data or internal URLs that are not already in the repository.
- Don't blame people or agents; describe what happened and why.
- Unattended agents record compatible assumptions under `## Assumptions` (`## Suposições` in
  Portuguese), one list item each, after the tasks and before the dependency links. A refresh merges
  them into the issue's section: repeat an existing item only to extend it, starting with its whole
  text. It leaves out `## Depends on`, `## Blocks`, owner decisions, the "Related:" line and the
  freshness line, which the issue keeps. It copies the mockup links it repeats exactly as they are,
  commit included. A contradiction with a signed requirement or constraint
  needs reconciliation before filing.

## Done when

The issue has a specific title; a product part someone new can validate; the decisions already
taken, verbatim; a technical part whose cause and files were checked in the code; a task list
where every item is verifiable (including named tests and the unchanged behaviour); UI acceptance
criteria when it touches a screen; dependency links; labels with complexity and impact; the
"Refined against the code" line — and no duplicate of it exists.
