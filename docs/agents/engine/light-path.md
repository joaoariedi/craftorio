# The light path of a Feature run (#148)

A small issue without screens skips the warm-up, the screenshots, the build and the evidence; the `route` and `complexity` inputs and the `light_path` filter.

- **Inputs** (`workflows/feature.yaml`, group How it runs): `route` (`auto` by default, `full`, `light`) and `complexity`
  (a number; `0`: unknown). The input is named `route`, not `path`: an input named like /path|dir/ is
  filled with the project folder and drawn as a folder picker.
- **Complexity from the backlog**: `runInputs` (`packages/engine/domains/backlog/backlog.js`) fills
  `complexity` from the issue's `complexity:n` label (`po-size.js` `complexityOf`) when the workflow
  declares the input and the item saved no value; a group takes the largest; an issue without the
  label leaves it unknown (the full path).
- **The rule** (`packages/engine/engine/light-path.js` `lightPath(inputs, vars, files, dir)`): `full`
  and `light` force the path; `auto` takes the light path for complexity 1 or 2 when neither the
  issue's `## Expected files` nor `files` are UI files and `vars.light_path` is
  not `full`. Unknown complexity (0) keeps the full path.
- **In doubt, the full path** (#576): `auto` with no UI folder known takes the full path, a back end
  included (its screenshots stay off). A UI file is one under `ui_folders`, or a script or stylesheet
  that a known page loads, wherever it is (`packages/engine/engine/project-pages.js` `changedUiFiles`,
  read in `dir`: the worktree after a step, the project's folder at the start). In this repository a
  change to a `packages/shared` file that the app's page loads takes the full path.
- **The routes**: the `light_path` template filter (`inputs | light_path(vars)`) in the `when:` of the
  transitions. `red_check` goes to `develop` instead of `warm_up`; every route to
  `developer_screenshots` carries `and not (inputs | light_path(vars))` (except the mockup
  self-check's way back); every route to `build` has a twin before it that goes to `verify_change` with
  the same `set:` (`goto:` takes no template). The build's own retries and `build_failed` are untouched.
  The tests, `rule_check`, `docs_check`, `secret_scan`, `code_review`, the suite, e2e and `verify_change`
  stay; the owner's gate in validated mode stays (its route goes through `secret_scan`).
- **requirements_left_out** (`continue`): on the light path, three routes before the generic one
  repeat `issue_not_done`'s: `rule_check` when there is a check command, `docs_check` when docs are
  expected, `secret_scan` with `after_scan: gate` in validated mode before the owner validated; each
  keeps the `accepted_gaps` set.
- **Said in the log**: `resolveInputs` (`run/setup.js`) pushes the decision and its reason to the run's
  notices, emitted at the start before any step (a code-first run's notice does not name `warm_up`).
  `decideAfterStep` (after each agent step, with #81's test command decision) sets
  `vars.light_path: full` for good when a light run's change touches a UI folder, and logs "back to the
  full path …" with that `vars` on the log event; the filter reads the same var, so the existing
  `ui_files` routes take the screenshots, the build and the evidence.
- **Resume and recovery**: a recovery's `runStateFromEvents` (`run/resume.js`, the `log` reducer) and
  a resume's `resumeSpec(...).lightPath` (`supervisor.js`, through `service/areas/resume.js` to
  `seedResume`) restore `vars.light_path`; `restoreLightPath` rewrites the start notice to the full path.
- **Not covered**: `test_order: code_first` starts at `warm_up` (`starts:`), so that mode keeps it.
