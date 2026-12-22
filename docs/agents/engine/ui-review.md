# When a UI review is due (#1078, #1100)

A Feature run's UI review is due on visual impact, not on a file a page happens to load: the per-file verdict, what protects a review, and what the run records when it skips one.

- **Captured, then due.** `developer_screenshots` runs after `develop` in every mode for a UI change (screenshots listed
  or files under `ui_folders`, the `ui_files` filter) and records the review that is due in `vars.ui_review_pending`
  (#1078): the checks, corrections and gates between the capture and `code_review` keep it.
- **Runtime dependency is not visual impact (#1100).** A script or stylesheet a page loads is a UI file for `ui_files`,
  the light path and `changedPages` (the pages the capture step opens): their meaning is unchanged. Only the review
  decision reads the `visual_impact` filter (`project-pages.js visualImpact`, the pure rule in
  `packages/shared/ui-files.js`), which gives each changed file a verdict and a one-line reason:
  - `visual`: a page, component, template or stylesheet; or a script line that writes markup, the DOM, a class or a
    style, renders, or changes text shown to the user (a catalog key, a label); or a line in, or calling, a declaration
    that does; or a changed declaration (or state it writes) whose uses reach such code, in the file or, through
    `git grep` on its exports, in the UI files that use them (3 files deep);
  - `non-visual`: outside the UI, or a script whose every changed line is logic that reaches no such code;
  - `uncertain`, counted as visual: no checkout or base, a diff that fails, a deleted, binary, minified or too large
    file, a dynamic import or `eval`, a file that is not a script, uses too many to follow, any error.
  No model and no network call; the rule reads the diff against the base's merge-base, never the extension alone, the
  absence of screenshots or what the developer says, and holds no project path or allowlist.
- **The base** resolves as the run's worktree started from it (`base-ref.js knownBaseRef`, the rule of the suite's
  changed files, #444): a local run (`worktree.remote` false) reads the local base first, a remote one `origin/<base>`;
  a base that does not resolve is `uncertain`.
- **A dropped result** (`recordFailure(err);`) carries nothing to its caller, unless the called function writes an
  argument in place (`list.sort()`, `item.x = …`, `arr[i] = …`): then its caller changes too (`sortByDate(list);`
  before `el.innerHTML = …` is visual), and so does a function that passes its argument on to one. Not seen: a
  function that changes what it is handed through another object (`Object.assign(target, …)`, `this`), or a shared
  value it reaches by a name its file does not declare.
- **Protected.** The review is recorded for screens develop listed, captures taken, a failed capture of a UI change
  (`output.errors`), and any `visual` or `uncertain` verdict, in every mode (validated included).
- **Skipped says why.** With UI files that are all `non-visual` and none of the above, no review is recorded and
  `vars.ui_review_skipped` holds "No UI review: …" and one `<file>: <verdict>, <reason>` line per UI file (on the
  run's `step.transition` event). result.md's "Screen not reviewed" (`developUiFiles`) leaves such files out unless
  develop listed screens.
- Tests: `packages/engine/test/project/visual-impact.test.js` (generic fixtures in
  `packages/engine/test/fixtures/visual-impact/`), `packages/engine/test/workflow/ui-review-routes.test.js`.
