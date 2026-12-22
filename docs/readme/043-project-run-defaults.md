## Project run defaults: a run starts from the project's configuration

A run's inputs are resolved in one order everywhere (the run dialog, the Roadmap's stages and
`scripts/run.js`, `resolveRunInputs` in `packages/engine/domains/project/project-run-defaults.js`):
**what you type in the dialog > the roadmap item's inputs > the project's run defaults > the
workflow's defaults**. The dialog marks the fields filled from the project with a "from the
project" hint. On the CLI, `--project <id>` (or the project whose folder is `--repo`) picks the
project.

**The project's workflow parameters** (#267): the inputs a workflow marks `project: true` are set
per kind in Project › Settings › Workflow parameters. For them the order is **the workflow's
default → the repository (`.craftorio/project.yaml` `kinds.<kind>`) and what is detected in the
project's files → this project's value → the run's own inputs** (`resolveProjectInputs`, which also
returns each value's origin for the screen). The run start fills each such input the run left
empty with the project's value, and the run's log says which ones it took ("Project settings:
review=multi_model"). The Start panel opens with them, still editable.

A roadmap item keeps only the inputs chosen for it (#785): what the owner changed in the Product
Owner's recommendation or in the item's Edit form, or what the plan set on purpose (the Cost step's
tests and screenshots). A value equal to the one shown anyway is not saved, and neither is an empty
one, so the project's configuration reaches the run. The Edit form and the recommendation say where
each value comes from ("from the project", "from the workflow", "on this item"). An item saved
before this keeps its values; its Edit form lists the ones that differ from the project's, with
"Use the project's values".

The project's run defaults come from the wizard's picks (#729: the `local-*` / `remote-*` /
`fork-*` variants), the Ways of working profile (Edit profile saves them on the project, with the
project's kind) and the facts read from the files; a value saved on the project
(`project.runDefaults`) wins over a derived one. No Node toolchain is assumed: a Rust project gets
`cargo test`, and no `npm …` command is offered without a `package.json`.

### What the import reads

- **Tests and tools.** Test source files determine whether the import reports a suite. Node's built-in
  runner discovers files such as `test/price.js`, while Vitest looks for `.test` and `.spec` files.
  A project without test files reports no tests even when it has a test command. The import calls out commands
  such as `vitest run --passWithNoTests` or `exit 0` that can succeed without running tests. It checks
  the executables of the proposed test and check commands, including the package scripts they call.
  Install the named tools or change the commands before activating the project.
- **Commands.** The repository's lockfile selects npm, pnpm, Yarn, or Bun for its scripts. Without a
  lockfile, the import uses the `packageManager` declaration when present. `check` takes precedence
  over `lint` and `typecheck`. If the files offer no check script, the import can use a lint command
  from `AGENTS.md` or `CLAUDE.md`. On **All right?**, choose **Include in checks** to add `build` too.
- **People and changes.** Git author e-mails, with aliases from `.mailmap`, identify contributors.
  Bot and AI identities are excluded. AI authors or AI co-author trailers indicate that the project
  uses AI. Merge commits, squash subjects and direct commits show how changes land. A solo project
  can use pull requests, and a team's commits can land directly. Preview jobs in pull request CI can
  supply the preview recommendation. A folder's import-created commit does not count as prior history.
- **Languages and README.** The import reads language markers and source files along with dependencies.
  TypeScript is shown alongside JavaScript when it sees TypeScript files, configuration or a dependency.
  Next.js and React are named, and a static HTML/CSS site is recognized. A README-only repository has
  no language yet and skips paid analyses. README names are case-insensitive and include `LEIA-ME.md`.
- **Sensitive paths and settings.** The import shows configuration, payment, login and database paths,
  including `pagamento/` and SQL files, in the question about where the AI should ask first. If you
  mark them, each project run waits for your authorization before starting its first workflow step.
  The approval lists the paths and applies to that run. Invalid `.craftorio/project.yaml` settings
  are shown with the accepted values for review in the import.

**The project's kind** (backend / frontend / full-stack / documentation) is detected from the files
(web frameworks, UI folders, a server, an E2E suite; #84: a repository with only documents, images,
upper-case files such as LICENSE and dotfiles is documentation, with the backend's defaults) and
confirmed on the wizard's review or in Ways of working. A backend project has no UI defaults: `ui_folders` empty, `screenshots: off`,
`e2e_tests: off`, no `steps_folders`; the existing conditions then skip the developer's
screenshots, the test id check and the UI Reviewer, and the run screen shows those steps dimmed
with "Doesn't apply: no UI in this project". It is `screenshots: off` and `e2e_tests: off` that
dim them: an empty `ui_folders` alone (an empty project) dims nothing, and a changed page or
component (by its extension) still counts as a UI change. A run without UI folders says in its
result that the screenshots and the UI review were skipped for that reason.

**A new project's kind** (#57): "Create new project" asks it (frontend, full-stack or backend, no UI;
frontend by default) instead of "Detect from the files", since a new folder has nothing to detect;
the pick is saved on the project and can be changed later in Ways of working. Importing a repository
keeps the detection. A project whose folder holds only a README and dotfiles has no kind yet
(undecided): its screenshots stay on with no UI folder, so the first change with pages or components
gets the developer's screenshots and the UI Reviewer, and a developer that lists no screen for it is
sent back once. A page at the root counts too: a project that is only `index.html` is a frontend. A
kind you chose as backend and a run's own `screenshots: off` are always respected; the run then
says "Screen not reviewed: <reason>" in its result and at its gates when the change has UI files.

Where each input of feature, fix and release gets its project value:

| Input | Project value |
| --- | --- |
| `mode` | the wizard's variant (`local-*`, `remote-*`, `fork-*`), else the profile's mode (`fork` when you can't push to the repository, #738) |
| `test_order` | the wizard's variant: `*-code` is `code_first`, `*-e2e` is `e2e_first` (#785) |
| `language` | every language detected from the project's files, comma-separated (#785) |
| `parent_branch` | set by the Roadmap for an item that `dependsOn` an earlier one (#738): its branch on the fork |
| `base_branch` | the repository's default branch (origin's HEAD, else `main` / `master`, else the checked-out branch: `develop` or `trunk` alike); the Roadmap's Start Test, a release, a resume and the CI reading take the same one (#579). With none set or found, the run's log says so and Start Test or a release is refused |
| `git_platform` | the linked repository's platform, else the one of the folder's `origin` host (a GitLab `origin` is `gl`, #579) |
| `base_behind` | no workflow input: what a roadmap does when its local base is behind origin (#805). `update` fast-forwards it first, `continue` goes on from it; empty asks at Start and goes on when nobody is there. Project settings |
| `test_command` (release: `unit_command`) | the profile's test command, else discovery (`package.json`, `go.mod`, `Cargo.toml` → `cargo test`, …) |
| `check_command` | the profile's check command, else the project's `check` script; `off` (Project settings) runs none |
| `check_commands` | no workflow input: what the rule check runs without a `check_command` (#50), the `check` script or the linter and type checker found; shown in Project settings and Start |
| `e2e_tests` (release: `e2e_suite`) | `off` for a backend, a unit-only profile or no E2E suite found |
| `e2e_command` | the profile's E2E command or the suite found (Playwright / Cypress config); empty otherwise |
| `ui_folders` | the UI folders found (folders with pages or components; `./` for pages at the root, which covers the pages, stylesheets and scripts anywhere; PHP, JSP, EJS, ERB, Twig, Blade, Razor and Handlebars files count when they output markup, and give their views folder, e.g. `app/views/`); empty for a backend or an empty project, never this app's `src/renderer/` |
| `screenshots` | `off` for a backend or documentation, else the workflow's default (an empty, undecided project keeps them on, #57) |
| `steps_folders` | the step folders found; empty for a backend or when the project has none |
| CI wait, budgets, review rigour, validation | none: the workflow's defaults |

Platform (#745): the Backlog, Roadmap and Epics use the project's platform (github.com → GitHub,
gitlab.com or a GitLab host → GitLab, else the platform stored on the project at onboarding); the
platform select appears only for a host the URL cannot name, and the choice is saved on the
project.
