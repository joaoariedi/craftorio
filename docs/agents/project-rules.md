# This repository's own rules for agents

The bundled workflows and skills run on anyone's project, so they name no path, script or habit of
this repository (#580; `test/bundled-own-names-580.test.js` guards it). What they used to teach about
Craftorio itself lives here, and Craftorio's own runs read it through `AGENTS.md`.

## Language

- Source, UI, bundled workflows and skills, tests, logs, code comments, commit messages, issues and
  pull requests are in English (`language: en` in `.craftorio/project.yaml`). A review of this
  repository flags text that is not English.
- Documents under `docs/work/<item>/` (intent, spec, plan) have an English source and a pt-BR
  translation (`<doc>.pt-BR.md`, declared by `docs.translation: pt-BR` in `.craftorio/project.yaml`):
  same sections and labels in the same order, each change in both. The plan's pt-BR copy ends with
  `## Progresso`, like the source's `## Progress`.
- Release notes: `CHANGELOG.md` and its pt-BR copy, one entry each per release.

## Where to look

- The code map: `docs/agents/code-map.md` (from each file's header comment, `npm run docs`). Read it
  (or grep) before touching code; the issue's Docs task names the file it updates.
- The code → tests map: `docs/agents/test-map.md` (grep it for the files you change, run those tests).
- The decisions log: `docs/agents/decisions.md`. A product-wide decision gets a Docs task
  "record the decision in `docs/agents/decisions.md`" (date, decision, why).
- Work items: `docs/work/<item>/`; only the planning workflows write there.

## Commands

- `npm run check`: lint, layers, inline icons, test placement (`fronts/<front>/test/<area>/`, never
  the folder's root), shared name lists (`npm run lint:lists`).
- `npm run evals`: the evaluation scenarios of the SDLC workflows; the `sdlc-test` workflow runs them.
- `npm run screenshot -- --view <view> [--mode m] [--click <css>]`: one screen with simulated data,
  in the scratch workspace; it waits for the machine's screenshot slot. Demo data at real scale comes
  from `largeProjectFixture` (`scripts/screenshot/helpers.js`). A UI smoke check: `scripts/smoke.js`.
- E2E: `npm run test:e2e` runs `scripts/e2e.js`; a release passes `--all-lanes` to it (every lane of
  `e2e-suites.json`; the run defaults pick every lane for this runner, from any start). An E2E scenario
  that starts a workflow names it from `features/support/workflows.js`, never a retired alias of
  `packages/shared/default-workflow.js` (`packages/shared/test/e2e-workflow-names.test.js`). Mock runs: `npm run run -- --file <workflow> --mock --auto-approve …`
  (`scripts/run.js`).
- The agent reporter for node:test: `node --test --test-reporter=./scripts/test-reporter-agent.js <path>`.

## Changes

- A code change adds `.changeset/<slug>-<issue>.md`: each changed package with its bump and one
  user-facing line; a dependency update gets one too.
- Every new control an E2E scenario could use gets a `data-testid` (kebab-case, named after what it
  is, e.g. `gate-approve`) besides its role and accessible name; a missing one is a review finding.
- Icons only through `Icons.icon(name)` from `packages/ui-kit/icons.js`; colours and sizes from the
  `:root` tokens of `packages/ui-kit/style.css`.
- Commits: `type(scope): subject (#n)` by habit, but `commit_convention: free` keeps the engine's
  guard off for this repository.
