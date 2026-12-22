# E2E suites and the inventory

The 24 screen suites of the E2E scenarios (`e2e-suites.json`), the inventory script and its baseline numbers (#216).

## Why (owner's decision, 2026-12-01)

The E2E suite grew one feature file per issue (66 files named after an issue number) and nothing said
which screen a scenario belongs to. The owner decided to regroup the scenarios in 24 screen suites,
then merge them into journeys per screen (694 scenarios measured by #223), in 8 steps. Step 1 (#216) is this map
and a baseline, with no scenario changed; the later steps compare against the baseline.

## The suite map: `e2e-suites.json`

One entry per suite, sorted by `front/suite`:

- `front`, `suite`: the id `front/suite` the inventory reports;
- `folder`: the suite's folder, root-relative (#217): `features/<suite>` for the shell's suites,
  `fronts/<front>/features/<suite>` for a front's; the folder decides a feature file's suite (an
  entry without `folder` may still list its files in `features`, as the inventory's fixtures do);
- `sources`: the source globs the suite covers (e.g. `fronts/build/views/backlog/backlog-roadmap*`),
  sorted, the code a change must touch for the suite's scenarios to be worth running; they match
  code only (`features/` and `test/` folders are not sources), and the inventory warns about a
  glob that matches no file;
- `budget`: `{ scenarios, stepDefinitions }` (#219), the most scenarios and distinct step
  definitions (those its scenarios use) the suite may hold; set to the counts of 2026-12-02;
- `parent` (#221): set on a sub-suite, the suite it was split from. A sub-suite is an entry like any
  other: `suite` is `<parent>-<sub>` (its tag `@screen-<parent>-<sub>`), `folder` is
  `<parent's folder>/<sub>`, and its `sources` hold the parent's common files plus globs of its own,
  so a change to one of its own files selects it without its siblings.

### Sub-suites (#221)

A suite above 25 scenarios is split into sub-suites of 25 or fewer, and its scenarios merged into
journeys by the merge rule of #220: one walk per shared path, at most four originals per scenario,
every `@issue-<n>` kept, `expect.soft` for independent checks, and the PR lists each original
scenario and where its checks went. WebGL scenarios (the city, the run's 3D view) are merged and
tagged `@webgl`, never set aside; a scenario that waits for an approval gate picks "Validated"
for "Validation" before it starts the run (`feature.yaml` defaults to Automatic). The five suites
split by #221: `build/project-wizard` (sources, new-project, analysis, workflows, review,
next-steps), `build/roadmap` (board, items, stage-actions, releases, states, findings), `build/run`
(start, gates, chat, 3d), `shell/settings` (general, execution, agents, connection) and
`analyser/city-and-quality` (city, quality, ways-of-working). #223 split three more to stay at 25:
`ai/agents-and-oracle` (agents, oracle), `build/backlog` (board, local), `build/workflows`
(repository, project). #606 added `build/project-wizard-import`, the full-screen import.

The 42 suites (24 screen suites, 25 sub-suites of eight of them, and `shell/exploratory`):

- `ai/agents-and-oracle-agents`
- `ai/agents-and-oracle-oracle`
- `ai/night-watch`
- `analyser/city-and-quality-city`
- `analyser/city-and-quality-quality`
- `analyser/city-and-quality-ways-of-working`
- `analyser/reports-and-analyses`
- `analyser/security`
- `build/artifacts`
- `build/backlog-board`
- `build/backlog-local`
- `build/product-owner`
- `build/project-wizard-import`
- `build/project-wizard-next-steps`
- `build/projects`
- `build/releases`
- `build/roadmap-board`
- `build/roadmap-findings`
- `build/roadmap-items`
- `build/roadmap-releases`
- `build/roadmap-stage-actions`
- `build/roadmap-states`
- `build/run-3d`
- `build/run-chat`
- `build/run-gates`
- `build/run-pull-requests`
- `build/run-start`
- `build/runs-list`
- `build/workflows-project`
- `build/workflows-repository`
- `plan/discovery`
- `plan/documents`
- `plan/inbox`
- `plan/mockups`
- `shell/exploratory`
- `shell/language`
- `shell/settings-agents`
- `shell/settings-connection`
- `shell/settings-execution`
- `shell/settings-general`
- `shell/setup-and-clis`
- `shell/shell-and-home`

A new feature file goes into the folder of the suite of the screen it tests, and each of its
scenarios carries that suite's tag, `@screen-<suite>`, exactly once (a Feature-level tag above
`Feature:` counts; #217 put one there in every file). `npm run check`'s `e2e-suites` rule
(`scripts/e2e-suite-rule.js`) refuses a feature file outside a suite folder and a scenario without
its one `@screen-` tag, and the inventory exits 1 on an unassigned file. One suite only:
`npm run test:e2e -- --grep "@screen-run(?![-a-z])"`: anchor the tag, or `@screen-run` also matches
`@screen-run-pull-requests` and `@screen-runs-list` (the `@issue-<n>(?![0-9])` anchor of #93).

Extend first, then add (#219): each scenario opens the app again, so an issue extends the scenario
of its screen's suite that already walks the path (one more `Then`/`And`, the issue's `@issue-<n>`
next to its tags, so the run's E2E step and the gate still find it); a new scenario only for a new
path, never a feature file named after an issue (`skills/e2e-scenarios`). `npm run check`'s
`e2e-budget` rule (`scripts/e2e-budget.js`) refuses a suite above its `budget`, naming the suite
and its last scenarios in file order (or the step definitions count), and a step file that does not
load (its definitions would drop out of the counts). A budget can only be lowered (after scenarios
are merged or removed); raising one is an explicit edit of `e2e-suites.json`, by exactly what the
change adds, with the reason in the run's `e2e_note`. For step definitions the skill's order is: a
definition the suite already uses, else merge two of the suite's into one parameterised, else add
it and raise. The `code-review` skill reports every raised budget as a finding. A project without `e2e-suites.json` has no budget: one feature file per screen.

**A journey is the example to follow (#220).** Scenarios of one suite that share their launch step
and the first steps of their path are one scenario: it walks the path once and makes each original's
checks in turn, alternating `When` and `Then`, at most four originals per journey, every original's
`@issue-<n>` kept on its tag line. No two scenarios of a suite walk the same `Given`/`When` steps
(`test/e2e-journeys-220.test.js`). A check that needs no walk (a Portuguese text the catalog already
holds) goes to a unit test instead, naming its issue (`apps/desktop/test/i18n-ptbr-220.test.js`).
Checks of one screen that do not depend on each other use `expect.soft`, so the report shows every
failed check of a journey, not only the first. From `fronts/build/features/workflows/workflows-repository.feature`
(two scenarios of two issues before, one launch now; the run's E2E step still finds it by either tag):

```gherkin
  @issue-485 @issue-794
  Scenario: A repository's own workflow is counted in the menu and highlighted, off until accepted, then listed under its category
    Given the app is open
    And the project's repository declares its own workflow "repo-triage" in the "Intake" category
    Then the sidebar shows 1 workflow waiting for acceptance, naming "repo-triage"
    When I open "Definitions" in the sidebar
    Then the workflow "repo-triage" is not accepted
    And the workflow "repo-triage" is highlighted first, saying which commit changed it
    And the Definitions tab shows 1 workflow waiting for acceptance
    When I accept the workflow "repo-triage"
    Then the workflow "repo-triage" is accepted
    And the workflow "repo-triage" is no longer highlighted
    And the sidebar shows no workflow waiting for acceptance
    And the workflow "repo-triage" is listed in the "Intake" section with a repository badge at the repository's latest commit
```

Different data is not a reason for two launches either: `568-platform-triggers.feature` seeds one
manifest whose rules cover the three former scenarios (off by default, turned on, a rule naming a
missing workflow) and checks them in one walk. Out of `@quarantine` (#220), a scenario is rewritten in its journey, moved to
a release lane (`@slow`, `@webgl`) or dropped with the reason in the PR.

### What runs when (#218)

| Lane | Contents | A run | Night | Release |
|---|---|---|---|---|
| smoke | the `@smoke` scenarios (about 30 s) | yes | yes | yes |
| screen suites | everything else not listed below | the screens it changed | all | all |
| `@slow`, `@webgl`, `@visual` | scenarios over 20 s, city and 3D scenarios, visual baselines | no (`@visual` only for the issue's own) | yes | yes |

#571: the run's E2E step runs the **whole suite** by default (`e2e_selection: full`, no `--changed`, no `--grep`); only a saved `changed`/`smoke` (`kinds.<kind>.e2e_selection`; this repository keeps `changed`, safe with an `e2e-suites.json` mapping every screen) selects, never an `e2e-suites.json` found. With `full` the step runs on every run that runs E2E (`e2e_tests: write_and_run`), with or without the issue's own scenarios; with a selection, the step's message (the gates, the PR/MR body, the verifier's summary, the evidence's e2e.scenarios) says how many ran: "The selected E2E scenarios (37 of the 686 scenarios)", the total counted from the repository's .feature files (an Outline once per Examples row, @quarantine out; the project's own exclusions such as @slow are not subtracted), "total is unknown" without .feature files. Then:
`node scripts/e2e.js --changed <base>` (the run's E2E step: `npm run test:e2e -- --changed "<base_branch>"
--grep "@issue-<n>(?![0-9])|@smoke"`) lists the files the branch changed since `<base>`
(merge-base, uncommitted and untracked; `scripts/e2e-screens.js`) and adds
`@screen-<suite>(?![-a-z])` to the grep for each suite whose `sources` (or `folder`) match one of
them; the step's log names each suite chosen and the files that matched it ("E2E: suite
@screen-roadmap-stage-actions (packages/engine/domains/roadmap/roadmap-undo.js)"). A change that matches no
suite (the engine, docs) runs the smoke set only ("E2E: smoke only"), as does a project without
`e2e-suites.json`. `--screens roadmap,backlog` names suites directly (a split suite's name, all its
sub-suites). The workflow input `e2e_selection: smoke` drops `--changed` (smoke and the issue's scenarios only, or a command that is not
`scripts/e2e.js`). `@slow` and `@webgl` are out of both lanes by default (`playwright.config.js`; there is no
quarantine since #223): `CRAFTORIO_E2E_SLOW=1` / `CRAFTORIO_E2E_WEBGL=1` bring them back, and
`--all-lanes` sets both (the release's E2E step; the Night column is the target of a nightly full
run: `e2e-nightly.yml`). `@webgl` scenarios use the software WebGL of features/steps/fixtures.js. A
PR's `e2e` job in `ci.yml` maps its files the same way (`scripts/e2e-affected.js`, no `@smoke`).
A suite a run executes stays at 25 scenarios or fewer (the sub-suites of #221).

The visual baselines stay in `features/__screenshots__/` (the snapshot path is the screenshot's name,
not the feature file's). Cross-cutting files went to the suite of the screen they open first: the
`ptbr` ones to `shell/language`, costs, the image viewer and live updates to `shell/shell-and-home`,
the Codex model fallback and the terminal paste to `shell/setup-and-clis`.

`shell/exploratory` (#222) is not a screen suite: it holds the `@exploratory` scenarios of
`features/exploratory/` (the onboarding battery of [exploratory.md](exploratory.md)), run only by
`npm run test:e2e:exploratory` at release, never in the default lanes. Its
`budgetMinutes` is the suite's time budget (about 7 min with 4 workers, 10 allowed).

## The inventory: `npm run e2e:inventory`

What the script parses, prints and writes, and the first baseline of #216 (845 scenarios by the
script, 817 in the study of 2026-12-01): [e2e-inventory.md](e2e-inventory.md).

## Measured after the merges (#223, 2026-12-02, WSL)

| | #216 study (817 scenarios) | #223 |
|---|---|---|
| Scenarios / feature files | 817 / 134 (845 / 141 by the script) | 694 / 153 (677 in `--all-lanes`) |
| Step definitions / used by one | 2,434 / 1,397 | 2,509 / 1,613 (0 by none) |
| `@quarantine` | 64 | 0 (the tag and `CRAFTORIO_E2E_QUARANTINE` are gone) |
| Largest suite a run executes | 119 | 25 |
| Whole suite | 21.2 min for 614 (4 workers) | 328 scenarios in 24 min with 2 workers (cut by the turn's limit), about 25 min with 4 |

The rule that came out of it: no quarantine (a failing scenario is fixed, merged or dropped) and a
suite over 25 scenarios is split in sub-suites. The estimates (525 scenarios, under 1,500
definitions) were not reached: merging more walks is the next lever, not more suites.
