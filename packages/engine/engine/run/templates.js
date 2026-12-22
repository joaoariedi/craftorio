// @ts-check
// Templates and expressions of a run (#250, from packages/engine/engine/workflow.js): the nunjucks environment
// (`render`, autoescape off) with the filters the workflows use (`to_yaml`, `to_json`, `from_json`, `shuffle(seed)`,
// `build_change`, `build_command`, `clamp(lo, hi)`, `github_repo`, `pr_url`, `shell_quote`, `git_commits`, `git_only_on`, `git_goes_up` and `git_count_only_on` (#613), `commits_ahead`, `git_log_stat`, `git_tags`, `project_version`,
// #580 `declared_language`, `project_has`, `project_script`, `screenshot_command`, `doc_translation`,
// `filed_issues`, `developer_gaps`, `developer_output`, `developer_table_gaps`, `e2e_due`, `e2e_scenarios`, `suite_failures`, `missing_test_ids`, `ui_files`, `ui_files_without_view`, `visual_impact` (#1100),`acceptance_findings`, `light_path`, `screen_not_reviewed`, `check_command`, `checks_off`, `check_before_answer` (#654), `expected_docs`, `issue_numbers`,
// `failure_kind` and `failure_brief` (#1139), `issue_lines`, `join` (#446: a missing list joins to ''), `one_line`, `secret_findings`, `secret_review`, `suite_lines`, `tests_plan_text`, `translated`; the security and releases modules' filters come from
// the composition the run is handed at start, step-registry.js, #177, #499), `evalExpr` for `when:` conditions, and `testsPlan` (the
// unit/E2E test inputs as the templates read them). Pure: no run state. nunjucks has no sandbox: the
// loader's checks (`SHELL_SAFE_FILTERS`, `UNSAFE_TEMPLATE_NAMES`, #469, #474) keep templates safe.

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { gitSync } = require('../engine-git');
const yaml = require('js-yaml');
const nunjucks = require('nunjucks');
const I18n = require('@craftorio/shared/i18n');
const Language = require('@craftorio/shared/language');
const { checksOff } = require('@craftorio/shared/run-inputs');
const checkStep = require('../check-step');
const { commitConvention } = require('../conventional-commits');
const {
  closingIssues,
  issueList,
} = require('../closing-trailer');
const { inputIssueRefs } = require('./closing-issues');
const {
  buildChange,
  e2eDue,
  wideChange,
} = require('../e2e-wide');
const expectedFiles = require('../expected-files');
const failureKind = require('@craftorio/shared/failure-kind.cjs');
const gateSummary = require('../gate-summary');
const { lightPath } = require('../light-path');
const { packageScript } = require('../package-script');
const { changedUiFiles, visualImpact } = require('../project-pages');
const { projectVersion } = require('../project-version');
const { repositoryLanguage } = require('../repository-language');
const scenarios = require('../scenarios');
const secretScan = require('../secret-scan');
const suiteStep = require('../suite-step');
const { deliveryHistory, lastDelivery } = require('./delivery-history');
const { untrustedBlock } = require('../untrusted');
const {
  openTasks,
  tasksNotDone,
  tasksUnreported,
} = require('../task-list');
const testIds = require('../test-ids');
const uiReviewChecks = require('../ui-review-checks');
const { docsTranslation } = require('../work-item');
const { projectCommands } = require('./project-commands');

// ---------------------------------------------------------------------------
// Templates and expressions
// ---------------------------------------------------------------------------
const tpl = new nunjucks.Environment(null, { autoescape: false });
// #446: a missing list (an output the run does not have) joins to '' instead of throwing in the render
const builtinJoin = tpl.getFilter('join');
tpl.addFilter('join', (arr, ...rest) => builtinJoin(arr ?? [], ...rest));
tpl.addFilter('to_yaml', (v) => yaml.dump(v ?? null, { lineWidth: 120 }).trim());
tpl.addFilter('to_json', (v) => JSON.stringify(v, null, 2));
// #1078: what a `set:` kept with to_json (a run variable is text); null when empty or no JSON
//   {% set pending = vars.ui_review_pending | from_json %}
tpl.addFilter('from_json', (text) => {
  try { return JSON.parse(String(text ?? '')); } catch { return null; }
});
// Deterministic shuffle: the same seed (e.g. run_id) gives the same order in every step,
// so anonymized labels ("Proposal 2") stay consistent within a run but vary across runs.
tpl.addFilter('shuffle', (arr, seed = '') => {
  const out = [...(arr || [])];
  let h = crypto.createHash('sha256').update(String(seed)).digest().readUInt32BE(0);
  const rand = () => { h = (Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9) >>> 0; return h / 2 ** 32; };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
});

// PR URL (agent output) → HOST/OWNER/REPO for `gh --repo`. Actions run in a shell, so anything
// that is not strictly a pull request URL throws instead of being interpolated.
tpl.addFilter('github_repo', (url) => {
  const m = /^https:\/\/([A-Za-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/\d+(?:\/[A-Za-z0-9_-]*)?$/.exec(String(url ?? '').trim());
  if (!m) throw new Error(`not a GitHub pull request URL: ${JSON.stringify(url)}`);
  return `${m[1]}/${m[2]}/${m[3]}`;
});

// PR/MR URL (agent output) passed as is to a command in an action: a GitHub pull request or a
// GitLab merge request URL, or it throws.
tpl.addFilter('pr_url', (url) => {
  const u = String(url ?? '').trim();
  const ok = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/.test(u)
    || /^https:\/\/[A-Za-z0-9.-]+(?:\/[A-Za-z0-9_.-]+)+\/-\/merge_requests\/\d+$/.test(u);
  if (!ok) throw new Error(`not a pull/merge request URL: ${JSON.stringify(url)}`);
  return u;
});

// A value passed as one argument to the shell of an action (#469): single quotes for sh, double
// quotes for cmd.exe, which cannot quote " % ! ^ or a line break, so those throw instead. Trailing
// backslashes are doubled there, or the argv parser reads `\"` as a literal quote (`"C:\proj\\"`).
tpl.addFilter('shell_quote', (v) => {
  const s = String(v ?? '');
  if (process.platform !== 'win32') return `'${s.replace(/'/g, `'\\''`)}'`;
  if (/["%!^\r\n]/.test(s)) throw new Error(`not a value cmd.exe can quote: ${JSON.stringify(v)}`);
  return `"${s.replace(/(\\+)$/, '$1$1')}"`;
});

// The filters an action or a ship.build may pass agent output through (#469): each one validates or
// quotes its value for a shell. The loader refuses there any other value than the names the workflow
// or the user controls and an output field the output schema types as a number or a boolean.
const SHELL_SAFE_FILTERS = [
  'github_repo',
  'pr_url',
  'shell_quote',
];

// The names a template may not reach (#474): nunjucks has no sandbox, so `''.constructor.constructor`
// is the Function constructor and runs in the app's process. The loader refuses a template naming one.
const UNSAFE_TEMPLATE_NAMES = [
  '__proto__',
  'constructor',
  'process',
  'require',
];

// A number kept between bounds, e.g. a timeout that grows with the run's issues:
//   timeout: "{{ (30 + 10 * ((inputs.issues | length) - 1)) | clamp(30, 60) }}m"
tpl.addFilter('clamp', (v, lo = -Infinity, hi = Infinity) => Math.min(Math.max(Number(v) || 0, lo), hi));

// The commits of a folder's checkout since a base ref, one `<sha> <subject>` per line, for a gate's
// message: `{{ worktree_dir | git_commits('origin/' ~ inputs.base_branch) }}`. Empty without a
// folder (simulations have no worktree) or when git fails: a message never fails on it.
tpl.addFilter('git_commits', (dir, base) => (base ? gitOut(dir, ['log', '--oneline', '--no-decorate', '-n', '30', `${base}..HEAD`]) : ''));

// #290: what a release review reads instead of the run's logs. Each is '' without a folder or when
// git or the file fails: a prompt never fails on them. #657: a template is rendered in one go, so these wait for git
// with the engine held: every one is bounded (30 commits, 200 at most, a count, a name) and timed (engine-git.js gitSync).
const gitOut = (dir, args) => {
  if (!dir || !fs.existsSync(String(dir))) return '';
  try {
    return gitSync(String(dir), args, { timeout: 10000 }).trim();
  } catch { return ''; }
};
// #588: what a ref has and the folder's checkout has not, one `<sha> <subject>` per line (merges left out: a
// version landed by pull request leaves only a merge commit there), for a `when:` and a gate's message:
// `{{ worktree_dir | git_only_on('origin/' ~ inputs.production_branch) }}`. '' without a folder or when git fails.
// #613 `since`: a commit (the run's reading of that ref, `git_rev`) whose history is left out too: what the ref got after it
const onlyOnRange = (ref, since) => [`HEAD..${ref}`, ...(since ? [`^${since}`] : [])];
tpl.addFilter('git_only_on', (dir, ref, since = '') => (ref ? gitOut(dir, ['log', '--oneline', '--no-decorate', '--no-merges', '-n', '30', ...onlyOnRange(ref, since), '--']) : ''));
// #613: how many commits git_only_on lists, without its 30-line cap (a gate's "The team has N changes"); 0 when git fails
tpl.addFilter('git_count_only_on', (dir, ref, since = '') => (ref ? Number(gitOut(dir, ['rev-list', '--count', '--no-merges', ...onlyOnRange(ref, since), '--'])) || 0 : 0));
// #613: the commit a ref names in the folder's checkout ('' when it does not resolve), e.g. the run's reading of
// origin's work branch at its start, so a later gate says only what came after it
tpl.addFilter('git_rev', (dir, ref) => (ref ? gitOut(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) : ''));
// #613: what a version takes to production, for the Ship gate: the checkout's commits since `productionRef` (merges left
// out, oldest first, `<sha> <subject>`), the issues their messages close ("Issues: #12, #13") and, when `workRef` has
// commits the checkout has not, "N changes are not in this version." In the interface language; '' when git fails.
//   {{ worktree_dir | git_goes_up('origin/' ~ inputs.production_branch, 'origin/' ~ inputs.base_branch) }}
// `versionRef`: the version's commit when the folder's checkout is not it (a simulation, which has no worktree).
tpl.addFilter('git_goes_up', (dir, productionRef, workRef = '', versionRef = 'HEAD') => {
  if (!productionRef) return '';
  const log = gitOut(dir, ['log', '--no-merges', '--reverse', '--no-decorate', '-n', '200', '--format=%h %s%x1f%B%x1e', `${productionRef}..${versionRef}`, '--']);
  const entries = log.split('\x1e').map((e) => e.trim()).filter(Boolean).map((e) => e.split('\x1f'));
  const lines = entries.map(([head]) => head);
  const issues = issueList(entries.flatMap(([, body]) => closingIssues(body || '')));
  if (issues.length) lines.push(I18n.t('engine.release_goes_up_issues', { issues: issues.map((n) => `#${n}`).join(', ') }));
  const missing = workRef ? gitOut(dir, ['rev-list', '--count', '--no-merges', `${versionRef}..${workRef}`, '--']) : '';
  if (/^\d+$/.test(missing) && Number(missing) > 0) lines.push(I18n.t('engine.release_not_in_version', { count: Number(missing) }));
  return lines.join('\n');
});
// `git log --stat` of a folder's checkout since a base ref (the files and lines each commit changed)
tpl.addFilter('git_log_stat', (dir, base) => (base ? gitOut(dir, ['log', '--stat', '--no-decorate', '--format=%h %s', '-n', '30', `${base}..HEAD`]) : ''));
// #208: how many commits a folder's checkout has ahead of the base (origin/<base>, else the local <base>), for a
// `when:` that ends a run with nothing to merge: `(worktree_dir | commits_ahead(inputs.base_branch)) == 0`. -1 when
// unknown: no folder or base, git fails, or the checkout is the base branch itself (no branch of the run's own).
tpl.addFilter('commits_ahead', (dir, base) => {
  const head = base ? gitOut(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) : '';
  if (!head || head === String(base)) return -1;
  for (const ref of [`origin/${base}`, `refs/heads/${base}`]) {
    if (!gitOut(dir, ['rev-parse', '--verify', '--quiet', ref])) continue;
    const n = gitOut(dir, ['rev-list', '--count', `${ref}..HEAD`]);
    return /^\d+$/.test(n) ? Number(n) : -1;
  }
  return -1;
});
// #522: the files a folder's checkout changed since the base that every screen loads (the project's
// e2e-suites.json `everyScreen`, e2e-wide.js), for the `when:` that runs feature's e2e step on them:
// `(worktree_dir | e2e_wide(inputs.base_branch)) | length`. [] without a folder, a base or the list.
tpl.addFilter('e2e_wide', (dir, base) => wideChange(dir, base));
// #619: whether a green unit suite goes on to the E2E suite (e2e-wide.js e2eDue), for the `when:` of every
// workflow that changes code and writes no scenario of its own: `inputs | e2e_due(worktree_dir)`
tpl.addFilter('e2e_due', (inputs, dir) => e2eDue(inputs, dir));
// #578: whether the checkout changed a build file or a dependency list since the base (e2e-wide.js buildChange; true in
// doubt), and the command that builds it: the given one, else the one its files say ('' when none: project-commands.js)
//   when: "worktree_dir | build_change(inputs.base_branch)"   command: "{{ worktree_dir | build_command(inputs.build_command) }}"
tpl.addFilter('build_change', (dir, base) => buildChange(dir, base));
tpl.addFilter('build_command', (dir, command) => String(command || '').trim() || (dir && fs.existsSync(String(dir)) ? projectCommands(String(dir)).build_command : ''));
// #580: what a prompt says of the project is read from its checkout, so a project that has none of a convention is
// never told about it ('' or false without a folder):
// - `declared_language`: the label of the language its .craftorio/project.yaml declares (English, Português (Brasil)),
//   '' when it declares none (never the one its README reads like: a review asks only what the team declared);
// - `project_has(rel)`: the checkout has that file or folder (docs/work, .changeset);
// - `project_script(name)`: `npm run <name>` when its package.json has that script, else '';
// - `screenshot_command`: its screenshot command (screenshot-step.js screenshotCommand), else '';
// - `doc_translation(dir)` on a write-doc run's inputs: the label of the translation its documents keep (work-item.js
//   docsTranslation: declared in the manifest's `docs`, the run's `docs_translation` input, or the item has one), else ''.
//   {% set language = worktree_dir | declared_language %}{% if language %}… in {{ language }}{% endif %}
const folderOf = (dir) => (dir && fs.existsSync(String(dir)) ? String(dir) : null);
const languageLabel = (tag) => (tag ? Language.labelOf(Language.repositoryCode(tag)) : '');
tpl.addFilter('declared_language', (dir) => languageLabel(folderOf(dir) && repositoryLanguage(String(dir))));
tpl.addFilter('project_has', (dir, rel) => !!folderOf(dir) && !!rel && fs.existsSync(path.join(String(dir), String(rel))));
tpl.addFilter('project_script', (dir, name) => {
  if (!folderOf(dir) || !name) return '';
  const script = packageScript(`npm run ${name}`, String(dir));
  return typeof script === 'string' && script.trim() ? `npm run ${name}` : '';
});
// - `script_args` on a command: '-- ' when it is a package script (npm/pnpm/yarn), whose own arguments follow `--`;
//   '' for a command run as is (#580: `npx playwright test --grep …`, where a `--` makes `--grep` a file filter)
tpl.addFilter('script_args', (command) => (/^(npm|pnpm|yarn)\s/.test(String(command || '').trim()) ? '-- ' : ''));
// - `commit_style`: 'conventional' or 'free', the commit style the checkout keeps (conventional-commits.js
//   commitConvention: declared, a commitlint config, else its history), 'conventional' without a folder;
tpl.addFilter('commit_style', (dir) => (folderOf(dir) ? commitConvention(String(dir)) : 'conventional'));
// required here: screenshot-step.js reads the domains the run's templates never need
tpl.addFilter('screenshot_command', (dir) => (folderOf(dir) ? require('../screenshot-step').screenshotCommand(String(dir)) || '' : ''));
tpl.addFilter('doc_translation', (inputs, dir) => {
  const i = inputs && typeof inputs === 'object' ? inputs : {};
  return languageLabel(docsTranslation({ project: folderOf(i.project_path) || folderOf(dir), docs: folderOf(dir) || folderOf(i.project_path), folder: i.docs_folder, item: i.item, doc: i.document, wanted: i.docs_translation }));
});
// the repository's last tags, newest first, one per line; with a `prefix` (#46), only that product's: the prefix, then a number
tpl.addFilter('git_tags', (dir, n = 5, /** @type {string | null} */ prefix = null) => gitOut(dir, ['tag', '--sort=-creatordate', '--list']).split('\n').filter(Boolean)
  .filter((t) => prefix == null || (t.startsWith(prefix) && /^\d/.test(t.slice(prefix.length)))).slice(0, Number(n) || 5).join('\n'));
// the project's own version from its version file (package.json, pyproject.toml), e.g. "package.json: 0.3.0";
// with a `folder` (#46), that product's
tpl.addFilter('project_version', (dir, folder = '') => {
  const found = dir ? projectVersion(path.join(String(dir), String(folder || ''))) : null;
  return found ? `${path.posix.join(String(folder || ''), found.file)}: ${found.version}` : '';
});

// The issues an issue-tracker run created, as its `issues` output (#134): the `file` step's created
// issues with the analysis' complexity and grouping advice (`group_with`: the open issues it advised
// to run with them), what a `queue` chain groups by (chain-model queueBatches).
tpl.addFilter('filed_issues', (filed, analysis) => {
  const a = analysis || {};
  const groupWith = a.grouping === 'group' ? (a.nearby || []).filter((n) => n?.advice === 'group_with' && Number.isInteger(n.number)).map((n) => n.number) : [];
  return (filed || []).filter((f) => f?.action === 'created' && Number.isInteger(f.number) && f.number > 0).map((f) => ({
    number: f.number, url: f.url || '', title: f.title || '', complexity: a.complexity?.score ?? null, grouping: a.grouping || 'alone', group_with: groupWith,
  }));
});

// The developer's declared gaps (`left_out`, #98) that are really theirs (#173): an issue's Tests
// task belongs to the test writer and its Measure task to the owner's real runs, so an entry led by
// "Tests"/"Measure" (bold or not, then `:`, `-`, `(` or nothing) never sends the run back to develop
// nor to the requirements_left_out gate; it stays in the develop output of the run's summary.
const NOT_DEVELOPER_TASK = /^[\s>*_#[\]x-]*(?:tests?|measures?|measurements?)\b[*_\s]*(?::|-|–|—|\(|$)/i;
tpl.addFilter('developer_gaps', (gaps) => (Array.isArray(gaps) ? gaps : []).filter((g) => !NOT_DEVELOPER_TASK.test(String(g?.requirement ?? ''))));
// #238: the incomplete rows of the developer's review table (develop's `requirements` and `reuse`): a
// criterion with no `evidence` and no `left_out_reason`, a reuse item not used with no `why_not` (blank
// strings count as missing). Tests/Measure criteria are never the developer's (#173), as in developer_gaps.
// An answer without the table has no incomplete row.
//   {% if output | developer_table_gaps | length %}
const blank = (v) => v == null || String(v).trim() === '';
tpl.addFilter('developer_table_gaps', (output) => {
  const o = output && typeof output === 'object' ? output : {};
  const requirements = (Array.isArray(o.requirements) ? o.requirements : [])
    .filter((r) => r && !NOT_DEVELOPER_TASK.test(String(r.criterion ?? '')) && blank(r.evidence) && blank(r.left_out_reason));
  const reuse = (Array.isArray(o.reuse) ? o.reuse : []).filter((r) => r && r.used !== true && blank(r.why_not));
  return [...requirements, ...reuse];
});

// The steps whose agent writes the run's change on its branch (#130): `develop` (feature, fix), `optimize`
// (perf.yaml, #281) and `refactor` (refactor.yaml), the first one a run has. The shared fragments (pr-pipeline, check-pipeline), the PR monitor's
// fix round (pr-fix.js) and the #116 commit check read the developer through it.
const DEVELOPER_STEPS = [
  'develop',
  'optimize',
  'refactor',
];
// The developer step's output of a run's `steps` ({} when none answered yet).
//   {% set dev = steps | developer_output %}Branch `{{ dev.branch }}`
const developerOutput = (steps) => DEVELOPER_STEPS.map((id) => steps?.[id]?.output).find((o) => o && typeof o === 'object') || {};
tpl.addFilter('developer_output', developerOutput);
// #188: the run's branch (`run_branch`, checkout.js ensureRunBranch) is set before a step or a delegation whose
// template reads it, so a workflow with no developer step (Security) still names a branch in its PR steps:
//   {% set branch = run_branch or (steps | developer_output).branch %}
const readsRunBranch = (template) => /\brun_branch\b/.test(String(template ?? ''));

// The E2E scenarios of a step output for a gate's message (#143): counts, one line per scenario
// with its status and reason, the note; '' when the output has no `scenarios` (packages/engine/engine/scenarios.js).
//   {{ steps.test.output | e2e_scenarios }}
tpl.addFilter('e2e_scenarios', (output) => scenarios.scenariosMessage(output));

// A `type: suite` step's output for a prompt or a gate (#177): the result, the log path and one line
// per failing test; '' when the output is not a suite's (packages/engine/engine/suite-step.js).
//   {{ steps.suite.output | suite_failures }}
tpl.addFilter('suite_failures', (output) => suiteStep.suiteMessage(output));
// #1139: an agent step's failure as the engine reads it (failure-kind.js): `output | failure_kind('build_status')` is
// environment | code | unknown ('' when the step did not fail); failure_brief(statusKey, again) the gate's line with
// the kind, the evidence and the recovery (the agent's own recovery first)
tpl.addFilter('failure_kind', (output, statusKey = 'build_status') => failureKind.outputFailure(output, statusKey)?.kind || '');
tpl.addFilter('failure_brief', (output, statusKey = 'build_status', again = '') => {
  const f = failureKind.outputFailure(output, statusKey);
  if (!f) return '';
  const recovery = String(output.recovery || '').trim() || failureKind.recoveryOf(f.kind, f.signal, again);
  return I18n.t('engine.gate_failure_kind', { kind: f.kind, evidence: f.evidence.join('; ') || '-', recovery });
});

// #727: external reports in prompts. This filter does not quote a shell argument.
tpl.addFilter('delivery_history', deliveryHistory);
tpl.addFilter('last_delivery', lastDelivery);
tpl.addFilter('untrusted', untrustedBlock);
// How one round of a suite step ran (#324), for a release summary: focused on some files (then the
// whole suite) or whole, with its tests and minutes; '' when the output is not a suite's.
//   {% for o in steps.e2e.outputs %}{{ o | suite_scope('scenario') }}{% endfor %}
tpl.addFilter('suite_scope', (output, noun) => suiteStep.suiteScope(output, noun || undefined));

// A `type: secret_scan` step's output for a prompt (#49, packages/engine/engine/secret-scan.js): the findings for
// the developer, and what the change makes gitleaks skip (or that nothing was scanned) for the code review;
// '' when there is nothing to say. Never a value.
//   {{ steps.secret_scan.output | secret_findings(inputs.base_branch) }}   {{ steps.secret_scan.output | secret_review }}
tpl.addFilter('secret_findings', (output, base) => secretScan.findingsPrompt(output, base));
tpl.addFilter('secret_review', (output) => secretScan.reviewPrompt(output));

// The test ids the E2E step definitions of a checkout use and its renderer lacks (#246, the rule of
// packages/engine/engine/test-ids.js), one line per id with the step files that use it; '' when none or without
// a folder. Optional folders, repository-relative, one or a list (#588): steps (features/steps), renderer
// (src/renderer).
//   {{ worktree_dir | missing_test_ids(inputs.steps_folders, inputs.ui_folders) }}
tpl.addFilter('missing_test_ids', (dir, steps, renderer) => {
  if (!dir || !fs.existsSync(String(dir))) return '';
  try {
    // #80: an empty renderer list (no UI folders) is the whole repository, never src/renderer
    return testIds.missingTestIdLines(testIds.missingTestIds(String(dir), { steps: steps || undefined, renderer: renderer ?? undefined }));
  } catch { return ''; }
});

// The files of a list (a step's files_changed) under the project's UI folders (#588, #80; the rule:
// packages/shared/ui-files.js uiFiles); without folders a UI file is known by its extension,
// never Craftorio's src/renderer. #576: in a run with a worktree, a .php file counts only when it outputs markup and
// a script or stylesheet counts wherever a page loads it (project-pages.js changedUiFiles); nunjucks gives the
// filter its context as `this`.
//   when: "(output.files_changed or []) | ui_files(inputs.ui_folders) | length"
/** @param {any} context @param {any} files @param {any} folders */
const uiFilesOf = (context, files, folders) => changedUiFiles(context?.lookup?.('worktree_dir'), files, folders);
tpl.addFilter('ui_files', /** @this {any} */ function uiFilesFilter(files, folders) { return uiFilesOf(this, files, folders); });

// #1100: what a change does to the screens (project-pages.js visualImpact, read in the worktree against the base):
// { due, files: [{ file, verdict, reason, ui }], reasons }. due: a UI file whose verdict is visual or uncertain; reasons:
// one `<file>: <verdict>, <reason>` line per UI file, what the run records when no UI review is due. Only the UI review
// decision reads it (feature.yaml developer_screenshots); `ui_files` keeps every runtime dependency of the UI. `remote`:
// the workflow's orchestrator.worktree.remote (false: a local run, its base read from the local branch first).
//   {% set impact = (steps.develop.output.files_changed or []) | visual_impact(inputs.ui_folders, inputs.base_branch, inputs.mode != 'local') %}
tpl.addFilter('visual_impact', /** @this {any} */ function visualImpactFilter(files, folders, base, remote = true) {
  const list = visualImpact(this?.lookup?.('worktree_dir'), base, files, folders, { remote: remote !== false }).filter((v) => v.ui);
  return { due: list.some((v) => v.verdict !== 'non-visual'), files: list, reasons: list.map((v) => `${v.file}: ${v.verdict}, ${v.reason}`).join('\n') };
});

// #237: the UI files of a change no screen is derived from (not in a views/<view>/ folder,
// packages/shared/ui-files.js uiFilesWithoutView): only those make develop list its screens.
//   when: "(output.files_changed or []) | ui_files_without_view(inputs.ui_folders) | length"
tpl.addFilter('ui_files_without_view', /** @this {any} */ function withoutViewFilter(files, folders) {
  return testIds.uiFilesWithoutView(files, folders, uiFilesOf(this, files, folders));
});

// #138: the review findings on an acceptance file (the acceptance step's tests_added and e2e_files,
// the files the developer may not edit): they go to the test writer. Paths compared with `/`, no
// leading `./` and no `:line` suffix; [] without the acceptance step's output.
//   when: "(output.results.reviewer.findings or []) | acceptance_findings(steps.acceptance_tests.output) | length"
const findingPath = (file) => String(file || '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/:\d+(:\d+)?$/, '');
tpl.addFilter('acceptance_findings', (findings, acc) => {
  if (!Array.isArray(findings) || !acc) return [];
  const files = new Set([...(acc.tests_added || []), ...(acc.e2e_files || [])].map(findingPath).filter(Boolean));
  return findings.filter((f) => f && files.has(findingPath(f.file)));
});

// #148: the run takes the light path (packages/engine/engine/light-path.js): no warm-up, screenshots,
// build nor evidence for a small issue whose change touches no UI folder (`vars.light_path: full` once
// an agent step's change touched one, set by run/setup.js decideAfterStep).
//   when: "not steps.develop.output and (inputs | light_path(vars))"
tpl.addFilter('light_path', (inputs, vars) => lightPath(inputs, vars).light);

// #57: why the developer's change, with UI files, gets no visual review ('' when it has none or is reviewed;
// packages/shared/ui-files.js screenNotReviewed), for the gates' "Screen not reviewed: <reason>".
//   {% set nr = steps.develop.output | screen_not_reviewed(inputs) %}{% if nr %}Screen not reviewed: {{ nr }}{% endif %}
tpl.addFilter('screen_not_reviewed', /** @this {any} */ function notReviewedFilter(develop, inputs) {
  return testIds.screenNotReviewed(develop, inputs, true, uiFilesOf(this, develop?.files_changed, inputs?.ui_folders));
});

// The mockups an issue's text embeds or links (#670, packages/engine/engine/ui-review-checks.js):
// [{ file, ref }]; [] for an issue without mockups, whose screens are reviewed as before.
// #303 the documents folder as an argument (docs/work when empty):
//   {% for m in inputs.task | mockups(inputs.docs_folder) %}- {{ m.file }}: {{ m.ref }}{% endfor %}
tpl.addFilter('mockups', (text, folder) => uiReviewChecks.issueMockups(text, folder || undefined));

// The docs an issue's text lists under `## Expected files` (#757, packages/engine/engine/expected-files.js):
// [] for a task without the section or without docs in it, whose run never visits docs_check.
//   - when: "output.committed and inputs.task | expected_docs | length"
// #647: the first path of each line, as the docs check reads them
tpl.addFilter('expected_docs', (text) => expectedFiles.expectedDocs(String(text ?? '')));

// The open `- [ ]` items of an issue's task list (#548, packages/engine/engine/task-list.js): [] without one,
// so the Refactor workflow's task check is skipped.
//   skip: { when: "not (inputs.task | open_tasks | length)", goto: review }
tpl.addFilter('open_tasks', (text) => openTasks(text));
// The task check's `not_done` entries, and the open tasks its report leaves unsettled (#548, task-list.js):
//   when: "output.tasks | tasks_not_done | length"   {% for t in tasks | tasks_unreported(inputs.task) %}
tpl.addFilter('tasks_not_done', (reported) => tasksNotDone(reported));
tpl.addFilter('tasks_unreported', (reported, text) => tasksUnreported(reported, text));

// The project's check command of a checkout (#404, packages/engine/engine/check-step.js): the given one (the
// check_command input), else `npm run check` when its package.json has a `check` script, else the linter and type
// checker found in it (#50, joined with ` && `); '' when none, off or without a folder, so a route to the check step is skipped.
//   when: "worktree_dir | check_command(inputs.check_command)"
tpl.addFilter('check_command', (dir, command) => {
  if (!dir || !fs.existsSync(String(dir))) return '';
  return checkStep.checkCommands(String(dir), command).join(' && ');
});

// #50: the check_command input turns the rule checks off
//   {% if inputs.check_command | checks_off %}
tpl.addFilter('checks_off', (command) => checksOff(command));

// #654: what the developer checks before its final answer, the same paragraph in every development workflow
// (feature, fix, refactor, chore): the check command last, fixed and run again until it passes on the last
// commit, a `[fix: <command>]` finding fixed by its command; one line when the checks are off.
//   {{ worktree_dir | check_before_answer(inputs.check_command) }}
tpl.addFilter('check_before_answer', (dir, command) => {
  if (checksOff(command)) return 'The project\'s rule checks are turned off for this run: run none (`checks: off`).';
  const given = String(command ?? '').trim();
  const found = dir && fs.existsSync(String(dir)) ? checkStep.checkCommands(String(dir), command).join(' && ') : '';
  const tools = !['', 'npm run check', given].includes(found)
    ? ' These are the project\'s own linter and type checker (#50): only what your change added goes back, leave the findings the base has.'
    : '';
  return `Before your final answer, run the project's check command (\`${found || given || 'npm run check'}\`; none: say so) in the foreground, output in a log. Fix, commit and run it again until it passes on your last commit; for \`[fix: <command>]\` run that command, commit what it wrote. Result in \`checks\` (\`checks: pass\` or the findings left); rule_check reruns it.${tools}`;
});

// The numbers of the run's issues (#223: their BDD tags @issue-<n>), from `issue` and `issues` (URLs
// ending in the number), without duplicates; [] without an issue.
//   {% for n in inputs | issue_numbers %}@issue-{{ n }}|{% endfor %}@smoke
tpl.addFilter('issue_numbers', (inputs) => [...new Set(inputIssueRefs(inputs).map((u) => /(\d+)\D*$/.exec(String(u || ''))?.[1]).filter(Boolean))]);

// A gate's `summary:` (#213): one ✔ / ✖ line per issue of a developer's or a verifier's output
// (`'not_done'` keeps the failed ones), one ✖ line per failing test of a suite's output, and a long
// text (a report, an error) on one line cut with an ellipsis.
//   {{ steps.verify_change.output.issues | issue_lines }}   {{ steps.suite.output | suite_lines }}
//   {{ steps.build.output.report | one_line(110) }}
tpl.addFilter('issue_lines', (issues, only = null) => gateSummary.issueLines(issues, { only }));
tpl.addFilter('one_line', (s, n = 110) => gateSummary.oneLine(s, n));
tpl.addFilter('suite_lines', (output) => gateSummary.suiteLines(output));

// A gate's text in the interface language (#70): the YAML's own text in English, the catalog key's in
// another language ({name} from params; the YAML's text when no catalog has the key).
//   {% filter translated('engine.test_failed_healer', { summary: x }) %}The healer: {{ x }}{% endfilter %}
tpl.addFilter('translated', (text, key, params = {}) => {
  const given = Object.fromEntries(Object.entries(params || {}).map(([k, v]) => [k, v ?? '']));
  return I18n.translated(String(key), String(text ?? ''), given);
});

// The run's tests (`tests_plan`) at a gate, in the interface language (#70); `plan`: testsPlan's items.
//   {{ tests_plan | tests_plan_text(tests_plan_items) }}
tpl.addFilter('tests_plan_text', (text, plan) => (I18n.getLanguage() === 'en' || !Array.isArray(plan) ? text : plan.map((p) => I18n.t(p.source === CHOSEN ? 'engine.tests_plan_chosen' : 'engine.tests_plan_default', {
  label: I18n.translated(`workflow_texts.feature_${p.input}_label`, p.label),
  value: I18n.translated(`workflow_texts.feature_${p.input}_opt_${p.value}`, p.value_label),
})).join(' ')));

// The test inputs of the development workflows (#203): what the run summary and the gates say
// ("Unit tests: Off (workflow default)"), and their evidence screenshots (#205: "Screenshots: Off").
const CHOSEN = 'chosen for this run';
const TEST_INPUTS = { unit_tests: 'Unit tests', e2e_tests: 'E2E tests', screenshots: 'Screenshots' };
function testsPlan(defs, given, resolved) {
  return Object.entries(TEST_INPUTS).filter(([k]) => defs?.[k]).map(([k, label]) => {
    const def = defs[k];
    const value = resolved[k];
    const chosen = given?.[k] !== undefined && given[k] !== '' && given[k] !== def.default;
    return { input: k, label: def.label || label, value, value_label: def.options?.[value] || String(value), source: chosen ? CHOSEN : 'workflow default' };
  });
}

// The filters the modules above the run own (#177: security's `version_major`, `dependency_*`, `security_*`;
// releases' `release_flow_template`), from the composition the run is handed at start (#499, step-registry.js).
require('./step-registry').onComposition(({ filters }) => {
  for (const [name, fn] of Object.entries(filters)) tpl.addFilter(name, fn);
});

// name (#446): the template's path in the workflow (`steps.<id>.prompt`), which a render error names
// instead of nunjucks' "(unknown path)"
/** @param {any} s @param {any} scope @param {string} [name] */
const render = (s, scope, name) => (s == null ? '' : tpl.renderString(String(s), scope, name ? { path: name } : {}));
const evalExpr = (expr, scope) => render(`{% if ${expr} %}1{% else %}0{% endif %}`, scope).trim() === '1';

// How a taken transition ends (finishStep): `endStatus` when it ends the run with a non-success
// `status`; #208 `log`, its rendered `message:` (why the run goes on or ends; a failed end's message).
// #548 `missing_tasks:` (a partial end): one task per line of the rendered template, kept on the run's end.
function transitionEnd(t, stepId, target, scope) {
  const ends = target === 'end' && t.status && t.status !== 'success';
  const said = t.message ? render(t.message, scope).trim() : '';
  const missing = ends && t.missing_tasks ? render(t.missing_tasks, scope).split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : null;
  /** @type {{ status: string, message: string, missing_tasks?: string[] } | null} */
  const endStatus = ends ? { status: t.status, message: said || `Run ended as ${t.status} at step "${stepId}" (${t.when}).`, ...(missing ? { missing_tasks: missing } : {}) } : null;
  return {
    log: said ? { level: ends ? 'warn' : 'info', step_id: stepId, message: said } : null,
    endStatus,
  };
}

// #548 `skip:` on a step: when its `when` holds, the step does not start; its rendered `message:` is
// logged and the run goes to `goto` (Refactor's task_check without a task list). null otherwise.
function stepSkip(step, scope) {
  if (!step.skip || !evalExpr(step.skip.when, scope)) return null;
  const said = step.skip.message ? render(step.skip.message, scope).trim() : '';
  return { goto: step.skip.goto, message: said || `Step "${step.id}" skipped (${step.skip.when}).` };
}

// The names of the inputs a template reads ({{ inputs.<name> }})
const inputsRead = (template) => [...String(template ?? '').matchAll(/\binputs\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
// The defaults of a workflow's inputs ({ name: default }; a short-form input is its own default), to render
// `{{ inputs.x }}` without a run: the Agents screen (domains/agents) and the load checks (load.js, #188).
function inputDefaults(wf) {
  return Object.fromEntries(Object.entries(wf.inputs || {}).map(([k, d]) => [k, d && typeof d === 'object' ? d.default ?? '' : d ?? '']));
}

module.exports = {
  DEVELOPER_STEPS,
  developerOutput,
  evalExpr,
  inputDefaults,
  inputsRead,
  readsRunBranch,
  render,
  SHELL_SAFE_FILTERS,
  stepSkip,
  testsPlan,
  transitionEnd,
  UNSAFE_TEMPLATE_NAMES,
};
