# The old New project dialog (retired)

Where each part of the old New project dialog (`project-wizard*.js`, #629) lives since the full-screen import took its place (#607).

The dialog `#project-wizard` and its files `fronts/build/views/projects/project-wizard*.js` left in #607: every door
(Home, Projects, the Start drawer's +, the header's project menu, the Setup's last step) opens the full-screen import,
described in [project-import.md](project-import.md). This page maps what the dialog had to where it is now, for the
decisions and issues that still name it.

## What the dialog had, and where it is now

| The old dialog | Now |
| --- | --- |
| Step 1, a repository of a platform or a URL (`project-wizard-repos.js`) | the screen choose, `project-import-repos.js` |
| Step 2, a folder on this computer (`project-wizard-folder.js`, #98) | the screen folder, `project-import-folder.js` |
| Where the documents live (`project-wizard-docs.js`, #304, #475) | a line of "All right?", `project-import-docs.js` |
| The kind of project and its correction | "What I understood" (`import-understood-line`) and a line of "All right?" |
| The workflow of each kind of issue (`project-wizard-workflows*.js`, #790, #791) | `import-workflow[data-type]` in "All right?", `project-import-workflows.js` |
| The commands found for the tests and the checks | the lines `test_command` and `check_command` of "All right?", changed in place and saved in `runDefaults` |
| The project's language | a line of "All right?", read from the files: the only one with nothing to change |
| A manifest that declares the way of working | `project-import-answers.js` (`decided()`): it wins over what the history says, its file given as the reason |
| The "Next steps" card | the project's page, opened by Activate |
| What each paid analysis may cost (`project-wizard-costs.js`, #74) | `import-summary-cost` in "All right?", `project-import-costs.js` |
| The terminal of the clone and the progress tray | `project-import-terminal.js`, `project-import-tray.js` |
| Resuming a half-done import (`project-wizard-resume.js`) | `ProjectImport.open({ projectId })`; the old saved steps (`OnboardingModel.CLASSIC_STEPS`: `repository`, `analysis`, `review`) go on in the import, the project kept |
| A project finished in the dialog (its onboarding kept at `{ step: 'review', finished: true }`) | stays active; its Projects card offers the questions once (`project-questions`, `questionsOffered` in `projects.js`), filled in with what it has; left half way (its picks say `today`, "All right?" included), the same button goes on at its question; once Activate saved its wizard with `picks.answered` (the record was already finished, so `step: 'summary'` alone is no sign), the button leaves |
| "Analyze with AI / Define manually / later" and the review step | left: the import always reads the project; the paid analyses start on Activate, their cost said before it (#600 adds the rest of the deep analysis) |

The scenarios and unit tests that left with it, and why, are listed in project-import.md, "What left with the old
dialog (#607)".

## A folder on this computer (engine side, unchanged)

- The screen folder asks the engine what the picked folder is through `onboarding:inspect-folder`
  (`packages/engine/domains/project/folder-import.js` `inspectFolder`): `repository` (git with a commit; a bare
  repository too), `empty-repository`, `plain`, `missing`, `unreadable`.
- A repository is cloned into `<workspace>/repos/<name>` (`file://` URL). A plain folder or a repository without a
  commit becomes a new repository in `repos/` from a copy of its files: one first commit, minus what its `.gitignore`
  ignores; the original folder is only read.
- `onboarding:start` refuses a copy before making anything: `folder-too-large` (over 500 MB,
  `FOLDER_IMPORT_LIMIT_BYTES`), `nested-repository`, `no-git`.

## Where the documents live (engine side, unchanged)

- The choice is saved as the project's `docs` with `api.updateProject` on Activate: `{ mode: 'local' }` (the engine
  makes `<workspace>/documents/<id>`, a git repository without a remote), `{ mode: 'repo', project }`, or nothing for
  this repository. Local only is the default of an import (#475); a repository manifest that declares `docs` wins.
- The engine refuses `mode: 'new'` (`refuseNewDocsRepo` in `projects.js`): the repository is created by hand and
  picked in Project Settings.
