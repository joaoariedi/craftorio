// @ts-check
// The workflow YAML's field rules as a table (#352): `FIELD_RULES` holds one entry per checked field,
// `{ field, appliesTo, type, template, required, message }` (plus `values` for a `one of` type,
// `present` when "set" is not "defined", `elsewhere: 'skip'` for a field ignored on other step types,
// `placeMessage` when being on the wrong step type has its own message). `checkField` is the small
// interpreter that applies one entry; packages/engine/engine/run/load.js runs them in its order, between the
// named rules that span several fields. `fieldReference` is the Markdown table `npm run docs`
// writes to docs/agents/engine/field-reference.md (gitignored), so the docs follow the checks.
// With them, the vocabularies (`SESSION_MODES`, `MACHINE_STEP_TYPES`, `GATE_KINDS`, `END_STATUSES`)
// and the value parsers (`parseDuration`, `parseTokens`, `parseRequests`) the table's types use.
// `PROBES` (packages/engine/engine/probes.js) and `VARIABLE_NAME` (packages/engine/engine/child-env.js) live here so the
// table needs no other module: a static page loads it without Node (#488).
// Browser: window.FieldRules; Node: module.exports.

'use strict';

(function (/** @type {any} */ root) {
  const node = typeof module === 'object' && module.exports;

  // the CI and PR/MR states a step's `wait.probe` can wait for (packages/engine/engine/probes.js reads them)
  const PROBES = ['pr_checks', 'pr_changes', 'workflow_run', 'pr_mergeable'];
  // an environment variable's name (env.passthrough; packages/engine/engine/child-env.js)
  const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

  function parseDuration(v, def) {
    if (v == null) return def;
    if (typeof v === 'number') return v;
    const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)$/.exec(String(v).trim());
    return m ? +m[1] * { ms: 1, s: 1e3, m: 6e4, h: 36e5 }[m[2]] : def;
  }

  // Token counts written as 150k / 1.2m / 150000 (max_context).
  function parseTokens(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return v > 0 ? v : null;
    const m = /^(\d+(?:\.\d+)?)\s*([km]?)$/i.exec(String(v).trim());
    return m ? Math.round(+m[1] * { '': 1, k: 1e3, m: 1e6 }[m[2].toLowerCase()]) : null;
  }

  // A number of model requests (max_requests, #302): a positive whole number.
  function parseRequests(v) {
    const n = typeof v === 'number' ? v : /^\d+$/.test(String(v ?? '').trim()) ? +String(v).trim() : NaN;
    return Number.isInteger(n) && n > 0 ? n : null;
  }

  // Outcome of a run that reaches `end` through a transition with `status:` (default success),
  // e.g. a rejected failure gate → failed, a rejected merge → cancelled; #548 partial: the issue's tasks
  // are not all done (Refactor's task check), nothing merged.
  const END_STATUSES = ['success', 'failed', 'cancelled', 'partial'];

  // persistent: one conversation for the whole run (max_context: a fresh one with the handoff note
  // once a turn ends above it); ephemeral: a fresh session per turn with only the step prompt;
  // handoff: a fresh session per turn that starts from the agent's latest handoff note.
  const SESSION_MODES = ['persistent', 'ephemeral', 'handoff'];
  // #495: edits_tests' values (`paths`: tests may only move, test-paths.js)
  const EDITS_TESTS = [true, false, 'paths'];
  const EDITS_TESTS_MESSAGE = 'edits_tests must be true, false or "paths".';
  // Step types without an agent: the engine does the work (no supervisor, no stall check, no agent keys)
  const MACHINE_STEP_TYPES = [
    'break_on_purpose',
    'check',
    'commit_check',
    'dependency_check',
    'docs_check',
    'format_check',
    'human_approval',
    'human_edit',
    'measure',
    'pr_monitor',
    'probe_report',
    'project_map',
    'push_base',
    'push_docs',
    'record_docs',
    'record_release',
    'refactor_proposals',
    'release_notes',
    'release_version',
    'screenshots',
    'secret_scan',
    'security_rerun',
    'suite',
    'test_ids',
    'throwaway_copy',
    'visual_baselines',
    'workflow',
  ];
  // Human gates (#41): `decision` (default) is a choice only the person makes (scope, merge, publish);
  // `escalation` is a problem the supervisor on call tries to solve before the person is asked.
  const GATE_KINDS = ['decision', 'escalation'];
  // `type: project_map` (#372, analyze #381): what the step does (packages/engine/engine/run/project-map-steps.js)
  const PROJECT_MAP_ACTIONS = ['facts', 'validate', 'save', 'analyze', 'fail'];
  // `type: refactor_proposals` (#378): what the step does (packages/engine/domains/refactor/refactor-proposals-steps.js)
  const REFACTOR_PROPOSALS_ACTIONS = ['facts', 'propose', 'prioritize', 'file'];
  const DISPLAY_MAX = 40;

  // The value types of the table: name → check of a value that is set (a template is checked before)
  const TYPES = {
    'amount': (v) => typeof v === 'number' && v >= 0,
    'any': () => true,
    'boolean': (v) => typeof v === 'boolean',
    'display name': (v) => typeof v === 'string' && Boolean(v.trim()) && v.length <= DISPLAY_MAX,
    'duration': (v) => parseDuration(v, null) != null,
    'field names': (v) => Array.isArray(v) && v.length > 0 && v.every((f) => typeof f === 'string' && f),
    'file list': (v) => typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string')),
    'map': (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v),
    'non-blank text': (v) => typeof v === 'string' && Boolean(v.trim()),
    'non-blank value': (v) => Boolean(String(v).trim()),
    'non-empty list': (v) => Array.isArray(v) && v.length > 0,
    'one of': (v, rule) => rule.values.includes(v),
    'plain name': (v) => /^[\w-]+$/.test(String(v)),
    'request count': (v) => Boolean(parseRequests(v)),
    'text': (v) => typeof v === 'string',
    'token count': (v) => Boolean(parseTokens(v)),
    'variable names': (v) => Array.isArray(v) && v.length > 0 && v.every((f) => typeof f === 'string' && VARIABLE_NAME.test(f)),
  };

  // Where a step field applies: every step type, a list of types, or every type except some
  const AGENT_STEPS = { except: MACHINE_STEP_TYPES };
  const NO_AGENT_TYPES = ['break_on_purpose', 'check', 'commit_check', 'dependency_check', 'docs_check', 'format_check', 'measure', 'pr_monitor', 'probe_report', 'project_map', 'push_base', 'push_docs', 'record_docs', 'record_release', 'refactor_proposals', 'release_version', 'screenshots', 'secret_scan', 'security_rerun', 'suite', 'test_ids', 'throwaway_copy', 'visual_baselines'];
  // The protected gates: only the person ends them; human_edit (#647) also takes the person's edit
  // requests, each a turn of its named agent, while it waits
  const GATE = ['human_approval', 'human_edit'];
  const AGENTS = 'agents and defaults';
  const INPUTS = 'inputs';
  const WORKFLOW = 'workflow';

  /**
   * @typedef {{ field: string, appliesTo: any, type: string, template: boolean, required: boolean, message: string,
   *   values?: any[], placeMessage?: string, elsewhere?: string }} FieldRule
   * @returns {FieldRule}
   */
  const entry = (field, appliesTo, type, message, more = {}) => ({ field, appliesTo, type, template: false, required: false, message, ...more });
  const gateText = (key) => entry(`steps[].${key}`, GATE, 'text', `${key} must be a text (a template), on a human_approval step.`, { template: true });
  const text = (key, types) => entry(`steps[].${key}`, types, 'text', `${key} must be a string (a template).`, { template: true, elsewhere: 'skip' });
  const folder = (key, types = ['test_ids']) => entry(`steps[].${key}`, types,'non-blank text', `${key} must be a repository-relative folder (a template).`, { template: true, elsewhere: 'skip' });
  const noAgent = (key) => entry(`steps[].${key}`, { except: NO_AGENT_TYPES }, 'any', 'a {type} step has no agent.', { present: 'truthy' });
  const amount = (path, message) => entry(`orchestrator.supervisor.${path}`, WORKFLOW, 'amount', message);
  const waitOutput = (key) => entry(`steps[].wait.${key}`, 'all', 'map', `wait.${key} must be a map of output fields, and only applies to the pr_checks and workflow_run probes.`);

  // The table: the field's path (agents.*, steps[], steps[].transitions[] or from the workflow's root),
  // the step types it applies to, its type, whether a template (`{{ … }}`) skips the type check,
  // whether it is required (when its parent is set) and the error message (after "Step "<id>": " or
  // "Agent "<name>": "; `{type}` is the step's type)
  const FIELD_RULES = [
    entry('steps', WORKFLOW, 'non-empty list', 'Workflow has no "steps".', { required: true }),
    entry('agents', WORKFLOW, 'any', 'Workflow has no "agents".', { required: true }),
    entry('agents.*.session', AGENTS, 'one of', `session must be one of ${SESSION_MODES.join(', ')}.`, { values: SESSION_MODES }),
    entry('agents.*.max_context', AGENTS, 'token count', 'max_context must be a token count such as 150k.', { template: true }),
    entry('agents.*.max_requests', AGENTS, 'request count', 'max_requests must be a whole number of model requests such as 40.', { template: true }),
    entry('agents.*.fresh_after_idle', AGENTS, 'duration', 'fresh_after_idle must be a duration such as 55m.'),
    entry('agents.*.persona', AGENTS, 'one of', 'persona must be "random".', { values: ['random'] }),
    // #495: `paths` = test files may only move and change their require/import paths (a move refactor)
    entry('agents.*.edits_tests', AGENTS, 'one of', EDITS_TESTS_MESSAGE, { values: EDITS_TESTS }),
    // #283: false = the agent writes tests only (a file outside tests_paths sends the turn back)
    entry('agents.*.edits_code', AGENTS, 'boolean', 'edits_code must be true or false.'),
    entry('agents.*.protect_files', AGENTS, 'file list', 'protect_files must be a file list: a template or a list of paths.', { template: true }),
    entry('agents.*.read_dirs', AGENTS, 'file list', 'read_dirs must be a folder or a list of folders (templates; an empty one is dropped).', { template: true }),
    entry('agents.*.display', AGENTS, 'display name', `display must be a name of 1 to ${DISPLAY_MAX} characters.`),
    // #267: a parameter the project's Settings edit per kind of work (load.js checks each input as { inputs: { '*': def } })
    entry('inputs.*.project', INPUTS, 'boolean', 'project must be true or false.'),
    entry('steps[].display', 'all', 'display name', `display must be a name of 1 to ${DISPLAY_MAX} characters.`),
    // #495: a template too (the Refactor workflow's `paths` for a `move` contract), rendered when the step runs
    entry('steps[].edits_tests', 'all', 'one of', EDITS_TESTS_MESSAGE, { values: EDITS_TESTS, template: true }),
    entry('steps[].edits_code', 'all', 'boolean', 'edits_code must be true or false.'),
    // #220: files its agent may not change (a template, e.g. another step's tests_added)
    entry('steps[].protect_files', AGENT_STEPS, 'file list', 'protect_files must be a file list: a template or a list of paths.', { template: true, placeMessage: 'protect_files is only valid on an agent step.' }),
    // #219: the code → tests map given to its prompt as {{ test_map }}
    entry('steps[].test_map', AGENT_STEPS, 'boolean', 'test_map must be true or false, on an agent step.'),
    // #567: the agent may answer `needs_human` (a question); the engine opens a gate on the step
    entry('steps[].ask_human', AGENT_STEPS, 'boolean', 'ask_human must be true or false, on an agent step.'),
    noAgent('agent'),
    noAgent('agents'),
    // `agents: [...]` = fan-out: the same prompt goes to several agents in parallel
    entry('steps[].agents', AGENT_STEPS, 'non-empty list', 'agents must be a non-empty list.', { present: 'truthy', elsewhere: 'skip' }),
    // `type: screenshots` (#144): the screens listed in `from`'s `screenshots` output
    entry('steps[].folder', ['screenshots'], 'plain name', 'folder must be a plain folder name (e.g. developer).', { elsewhere: 'skip' }),
    entry('steps[].timeout', ['screenshots'], 'duration', 'timeout must be a duration such as 3m.', { elsewhere: 'skip' }),
    // #237: no screen listed in `from`: capture the screens of its changed views/<view>/ folders (--view <view>)
    entry('steps[].derive_views', ['screenshots'], 'boolean', 'derive_views must be true or false, on a screenshots step.'),
    entry('steps[].push', ['push_base', 'push_docs'], 'one of', 'push must be yes or no (a template), on a push_base or push_docs step.', { values: ['yes', 'no'], template: true }),
    // #588: an urgent fix pushed to the production branch is brought to this branch too (a template; empty: none)
    entry('steps[].bring_to', ['push_base'], 'text', 'bring_to must be a string (the branch the pushed fix is brought to, a template), on a push_base step.', { template: true, elsewhere: 'skip' }),
    // `type: suite` (#177): the project's whole test suite, once per visit; `type: check` (#404): the
    // project's rule checks (empty = its package.json `check` script)
    entry('steps[].command', ['check', 'suite'], 'text', 'command must be a string (a template; empty = found from the project\'s files).', { template: true, elsewhere: 'skip' }),
    // `type: measure` (#281): the measure command, run `runs` times; `checkout: base` runs it on the base
    // (the baseline), `compare` is the baseline's output it gates against with `target` (a gain in percent)
    entry('steps[].command', ['measure'], 'non-blank text', 'command must be the measure command (a template), on a measure step.', { template: true, required: true, elsewhere: 'skip' }),
    entry('steps[].timeout', ['measure'], 'duration', 'timeout must be a duration such as 10m.', { template: true, elsewhere: 'skip' }),
    entry('steps[].checkout', ['measure'], 'one of', 'checkout must be "base" (the baseline on the base) or "run" (the run\'s checkout), on a measure step.', { values: ['base', 'run'], template: true, elsewhere: 'skip' }),
    text('compare', ['measure']),
    entry('steps[].timeout', ['check', 'suite'], 'duration', 'timeout must be a duration such as 30m.', { template: true, elsewhere: 'skip' }),
    // #212/#521: affected = the affected test files each visit, the run's gate (the whole suite only for a
    // whole-suite selection); #324: failed = whole first, then the files that failed in the previous round
    // and the whole suite; #175: module = the changed modules' tests and their direct consumers'; full = every test
    entry('steps[].scope', ['suite'], 'one of', 'scope must be affected, changed, failed, module or full.', { values: ['affected', 'changed', 'failed', 'module', 'full'], template: true, elsewhere: 'skip' }),
    // #787: `full_fallback: false` never widens an affected round to the whole suite (the hotfix lane's module tests)
    entry('steps[].full_fallback', ['suite'], 'boolean', 'full_fallback must be true or false.', { elsewhere: 'skip' }),
    // #197: the moved local base is merged into the branch before the round instead of rebasing it (sync-fork.yaml)
    entry('steps[].keep_merges', ['suite'], 'boolean', 'keep_merges must be true or false.', { elsewhere: 'skip' }),
    // #220: given test files only, and `expect: red` for tests written before the code (the red check);
    // #355: `expect: green` for tests that pin the current behaviour (they must pass on the unchanged code)
    entry('steps[].files', ['suite'], 'file list', 'files must be a file list: a template or a list of paths.', { template: true, elsewhere: 'skip' }),
    // #495: the commit whose test files and tests a green round must still have (a move refactor; empty: no check)
    entry('steps[].same_test_files', ['suite'], 'text', 'same_test_files must be a commit: a template such as "{{ steps.pin_behaviour.output.commit }}".', { template: true, elsewhere: 'skip' }),
    // #571: the E2E selection the command runs (feature.yaml's e2e_selection); not `full`: "N of M scenarios"
    entry('steps[].scenario_selection', ['suite'], 'text', 'scenario_selection must be text: a template such as "{{ inputs.e2e_selection }}".', { template: true, elsewhere: 'skip' }),
    entry('steps[].expect', ['suite'], 'one of', 'expect must be "red", with files (the red check of tests written before the code), or "green" (the green check of tests that pin the current behaviour).', { values: ['red', 'green'], elsewhere: 'skip' }),
    // #283: the stability check: the listed files run that many times, alone (a flaky one fails it)
    entry('steps[].runs', ['suite'], 'request count', 'runs must be a whole number of runs such as 3, with files (the stability check).', { elsewhere: 'skip' }),
    // #281: how many times a measure step runs its command (the median and spread of those runs)
    entry('steps[].runs', ['measure'], 'request count', 'runs must be a whole number of runs such as 5 (a template), on a measure step.', { template: true, elsewhere: 'skip' }),
    // `type: test_ids` (#246): the test ids the E2E step definitions use and the renderer lacks
    folder('steps', ['test_ids', 'visual_baselines']),
    folder('renderer'),
    // `type: visual_baselines` (#696): the baselines the issues' @visual scenarios use and the checkout lacks
    text('issues', ['visual_baselines']),
    // `type: release_version` (#325): the release's version into the project's package.json; #304 `type:
    // record_release`: the version that shipped the initiative (default `from`'s version output)
    text('version', ['record_release', 'release_version']),
    // #46: the product the release is of, when the repository declares some
    text('product', ['release_version']),
    // `type: check` (#63): the folder it runs in (default the run's checkout); release_version and
    // release_notes (#224): the repository
    text('dir', ['check', 'release_notes', 'release_version']),
    // #235: the guard list (test/guards.json) whose test files a check runs after its command
    text('guards', ['check']),
    text('branch', ['record_docs', 'record_release', 'release_notes', 'release_version']),
    // #224: the merged issues' real titles, "#n Title" lines (release.yaml's issue_titles input)
    text('titles', ['release_notes']),
    // #685: the notes the owner saved on the Releases screen (release.yaml's release_notes input), written instead of the draft
    text('owner_notes', ['release_notes']),
    // `type: record_docs` (#702): the work item whose docs record the Code & Build run (default inputs.item)
    text('item', ['record_docs', 'record_release']),
    // sdlc-test's own record: the Test stage's status (in review | passed | failed) and its summary
    text('stage', ['record_docs']),
    text('stage_summary', ['record_docs']),
    // `type: secret_scan` (#49): the input that turns it off, and the tag a release scans from (empty: the whole history)
    text('enabled', ['secret_scan']),
    text('since', ['secret_scan']),
    // whether the run sends the change outside the computer (a push, a pull request): a scan that did not happen asks first
    entry('steps[].sends', ['secret_scan'], 'one of', 'sends must be yes or no (a template), on a secret_scan step.', { values: ['yes', 'no'], template: true }),
    // `type: security_rerun` (#159): the dependency scanners run with the finding's own tool (default npm-audit, osv-scanner)
    entry('steps[].scanners', ['security_rerun'], 'non-empty list', 'scanners must be a non-empty list of security tool ids (e.g. npm-audit, osv-scanner).', { elsewhere: 'skip' }),
    // `type: pr_monitor` (#809): the PR/MR the run waits to see merged (a template; empty: the ci or pr_open step's pr_url)
    text('target', ['pr_monitor']),
    // #613: false = the run never merges that PR/MR itself, whatever the project's auto-merge (a version's pull request
    // waits for the team's approval)
    entry('steps[].auto_merge', ['pr_monitor'], 'boolean', 'auto_merge must be true or false, on a pr_monitor step.', { elsewhere: 'skip' }),
    // #611 `type: pr_monitor`: the PR/MR's base branch its conflict note names (a template; empty: "its base branch")
    text('base', ['pr_monitor']),
    // `type: measure` (#281): the gain the issue asks for, in percent (a template; empty: any significant gain)
    text('target', ['measure']),
    // `type: project_map` (#372): the project map's machine steps, `from` the step whose output they read
    entry('steps[].action', ['project_map'], 'one of', `action must be one of ${PROJECT_MAP_ACTIONS.join(', ')}, on a project_map step.`, { values: PROJECT_MAP_ACTIONS, required: true, elsewhere: 'skip' }),
    // `type: refactor_proposals` (#378): the Refactor proposals workflow's machine steps, `from` as above
    entry('steps[].action', ['refactor_proposals'], 'one of', `action must be one of ${REFACTOR_PROPOSALS_ACTIONS.join(', ')}, on a refactor_proposals step.`, { values: REFACTOR_PROPOSALS_ACTIONS, required: true, elsewhere: 'skip' }),
    entry('steps[].goal.until', 'all', 'any', 'goal requires "until".', { required: true, present: 'truthy' }),
    entry('steps[].wait', { except: GATE }, 'any', 'wait is only valid on a single-agent step with a loop.'),
    entry('steps[].wait.probe', 'all', 'one of', `wait.probe must be one of ${PROBES.join(', ')}.`, { values: PROBES, required: true }),
    entry('steps[].wait.target', 'all', 'any', 'wait requires "target" (the PR/MR or CI run URL).', { required: true }),
    waitOutput('output'),
    waitOutput('infra_output'),
    // #184: what the step ends with when it sees no check and the repository's CI has no trigger for the PR/MR
    waitOutput('no_trigger_output'),
    entry('steps[].wait.grace', 'all', 'duration', 'wait.grace must be a duration such as 10m.'),
    // #738: a PR/MR URL (a template) the step waits to see merged before its own probe (a split implementation's parent)
    entry('steps[].wait.parent', 'all', 'text', 'wait.parent must be a string (a template): the PR/MR URL the step waits to see merged first.', { template: true }),
    entry('steps[].choices', GATE, 'any', 'choices is only valid for human_approval.', { present: 'truthy' }),
    entry('steps[].full_suite', AGENT_STEPS, 'one of', 'full_suite must be "warn", on an agent step (a whole-suite command its agent starts is noted, #177).', { values: ['warn'] }),
    entry('steps[].commit_tests', AGENT_STEPS, 'one of', 'commit_tests must be true, on a single-agent step (the orchestrator commits the test files its agent left uncommitted, #209).', { values: [true] }),
    // #432: the output fields a person reads (`issues[].body`, `text` for a text answer): the slop check sends hits back once
    entry('steps[].human_text', AGENT_STEPS, 'field names', 'human_text must be a non-empty list of output field names (e.g. message, issues[].body), on an agent step.'),
    entry('steps[].base_worktree', AGENT_STEPS, 'boolean', 'base_worktree must be true or false, on an agent step of a workflow with orchestrator.worktree.'),
    // #425: after the turn the engine squashes the run's branch into the agent's output.commits (worktree.js cleanHistory)
    entry('steps[].squash_history', AGENT_STEPS, 'one of', 'squash_history must be true, on a single-agent step whose output has commits (the orchestrator squashes the run\'s branch into them, #425).', { values: [true] }),
    // #425: before the turn the engine reads the run's commits; a WIP one skips it with output.wip_commits (history-guard.js wipGuardOutput)
    entry('steps[].wip_guard', AGENT_STEPS, 'one of', 'wip_guard must be true, on an agent step that pushes the run\'s branch (a branch with a work-in-progress commit skips the turn with output.wip_commits, #425).', { values: [true] }),
    entry('steps[].local_preview', GATE, 'boolean', 'local_preview must be true or false, on a human_approval step.'),
    entry('steps[].diff_base', GATE, 'non-blank text', 'diff_base must be a ref (e.g. "origin/{{ inputs.base_branch }}"), on a human_approval step.', { template: true }),
    // #588: the Ship gate says to which branch the version goes and what goes up (both templates, shown on the card)
    entry('steps[].ship_target', GATE, 'text', 'ship_target must be a string (the branch the version goes to, a template), on a human_approval step.', { template: true }),
    entry('steps[].goes_up', GATE, 'text', 'goes_up must be a string (what goes up since the last version, a template), on a human_approval step.', { template: true }),
    // #613: what origin's work branch got while the suites ran (a template; empty: not shown)
    entry('steps[].remote_moved', GATE, 'text', 'remote_moved must be a string (what origin got while the suites ran, a template), on a human_approval step.', { template: true }),
    // #613: the ref (a tag) whose CI run the gate shows, read from the platform when it opens (`release.ci_run`)
    entry('steps[].ci_run', GATE, 'non-blank text', 'ci_run must be a ref (e.g. the release\'s tag), on a human_approval step.', { template: true }),
    entry('steps[].save_to_issue', GATE, 'any', 'save_to_issue must be the id of one of the step\'s choices (e.g. accept), on a human_approval step.'),
    // #729: the answer that goes on with a red suite (the Oracle names it only when the red is on the base)
    entry('steps[].lands_red', GATE, 'any', 'lands_red must be the id of one of the step\'s choices, or approve on an Approve / Reject gate (the answer that goes on with a red suite), on a human_approval step.'),
    // #30: the check step whose environment failure ({ reason, dir }) the gate passes to the screens
    entry('steps[].environment', GATE, 'text', 'environment must be the id of a check step (e.g. rule_check), on a human_approval step.'),
    // #166: the dependency_check step whose packages and reason the gate passes to the screens
    entry('steps[].dependencies', GATE, 'text', 'dependencies must be the id of a dependency_check step (e.g. dependency_check), on a human_approval step.'),
    // a gate's summary for a person (#213), what its buttons say and do
    gateText('summary'),
    gateText('recommend'),
    gateText('approve_label'),
    gateText('reject_label'),
    gateText('approve_help'),
    gateText('reject_help'),
    // `kind: escalation`: a gate about a problem, where the supervisor on call tries first;
    // `decision` (default): a choice only the person makes, never answered by it
    entry('steps[].kind', GATE, 'one of', `kind must be one of ${GATE_KINDS.join(', ')}, on a human_approval step.`, { values: GATE_KINDS }),
    // a deterministic PR/MR check before a gate opens
    entry('steps[].check', GATE, 'any', 'check is only valid for human_approval.'),
    entry('steps[].stall.same_output_fields', 'all', 'field names', 'stall.same_output_fields must be a non-empty list of output field names.', { required: true }),
    // #548: the step does not start when `when` holds; the run logs `message` and goes to `goto`
    entry('steps[].skip.when', 'all', 'non-blank value', 'skip requires "when" (an expression).', { required: true }),
    entry('steps[].skip.goto', 'all', 'non-blank text', 'skip requires "goto" (the step the run goes to instead).', { required: true }),
    entry('steps[].skip.message', 'all', 'text', 'skip.message must be a string (a template).', { template: true }),
    entry('steps[].transitions[].set', 'all', 'map', 'transition set must be a map of run variables.'),
    entry('steps[].transitions[].status', 'all', 'one of', `transition status must be one of ${END_STATUSES.join(', ')}.`, { values: END_STATUSES }),
    // #646: the step whose counted visits (max_visits) start over, e.g. ci's corrections after the person's own instruction
    entry('steps[].transitions[].reset_visits', 'all', 'non-blank text', 'transition reset_visits must be the id of a step.'),
    // #208: why the run goes on or ends (a log line; the end message of a failed end)
    entry('steps[].transitions[].message', 'all', 'non-blank value', 'transition message must be a non-blank text.', { template: true }),
    // #548: the tasks a partial end leaves undone (a template, one task per line), kept on the run's end
    entry('steps[].transitions[].missing_tasks', 'all', 'text', 'transition missing_tasks must be a string (a template, one task per line).', { template: true }),
    entry('steps[].transitions[].merge', 'all', 'one of', 'transition merge must be "local".', { values: ['local'] }),
    // #197: `merge: local` merges a moved base into the branch instead of rebasing it (a fork's sync keeps its merge)
    entry('steps[].transitions[].keep_merges', 'all', 'boolean', 'transition keep_merges must be true or false.'),
    // `ship: { tag }` (#260): only the answer a person gives at a decision gate ships a release
    entry('steps[].transitions[].ship.tag', 'all', 'non-blank value', 'transition ship needs a tag (ship: { tag: "{{ inputs.version }}" }).', { template: true, required: true }),
    // #588: the production branch a version goes up to after the work branch is pushed ('' : one branch, as today)
    entry('steps[].transitions[].ship.production', 'all', 'text', 'transition ship.production must be a string (the production branch, a template).', { template: true }),
    // #588: how that version lands on production (release-production.js landingMethod; empty: merge)
    entry('steps[].transitions[].ship.landing', 'all', 'one of', 'transition ship.landing must be merge or pull_request (a template).', { values: ['merge', 'pull_request'], template: true }),
    // #470 (SEC-5): variables passed to agents and commands beyond the allowlist (packages/engine/engine/child-env.js)
    entry('env.passthrough', WORKFLOW, 'variable names', 'env.passthrough must be a non-empty list of variable names.'),
    entry('orchestrator.limits.max_total_context', WORKFLOW, 'token count', 'orchestrator.limits.max_total_context must be a token count such as 20M.', { template: true, present: 'set' }),
    // #147: the context allowance per complexity point of the run's issues, between a floor and a ceiling
    entry('orchestrator.limits.context_per_point', WORKFLOW, 'token count', 'orchestrator.limits.context_per_point must be a token count such as 8M.', { template: true, present: 'set' }),
    entry('orchestrator.limits.context_floor', WORKFLOW, 'token count', 'orchestrator.limits.context_floor must be a token count such as 20M.', { template: true, present: 'set' }),
    entry('orchestrator.limits.context_ceiling', WORKFLOW, 'token count', 'orchestrator.limits.context_ceiling must be a token count such as 120M.', { template: true, present: 'set' }),
    entry('orchestrator.local_preview.command', WORKFLOW, 'non-blank value', 'orchestrator.local_preview needs a command (e.g. "npm start").', { required: true, present: 'set' }),
    entry('orchestrator.supervisor.on_call', WORKFLOW, 'boolean', 'orchestrator.supervisor.on_call must be true or false.'),
    amount('max_cost_usd', 'orchestrator.supervisor.max_cost_usd must be a number of US$ (0 or more).'),
    amount('stall.same_output', 'orchestrator.supervisor.stall.same_output must be a number (0 = off).'),
    amount('stall.slow_factor', 'orchestrator.supervisor.stall.slow_factor must be a number (0 = off).'),
  ];

  // The scopes the loader walks: an entry's path inside the object it checks
  const SCOPES = ['steps[].transitions[].', 'steps[].', 'agents.*.'];
  const localPath = (field) => {
    const scope = SCOPES.find((p) => field.startsWith(p)) || '';
    return field.slice(scope.length).split('.');
  };
  const valueAt = (obj, keys) => keys.reduce((o, k) => (o == null ? undefined : o[k]), obj);
  const PRESENT = {
    defined: (v) => v !== undefined,
    set: (v) => v != null,
    truthy: (v) => Boolean(v),
  };
  const appliesHere = (appliesTo, type) => (Array.isArray(appliesTo) ? appliesTo.includes(type)
    : typeof appliesTo === 'object' ? !appliesTo.except.includes(type) : true);
  const isTemplate = (v) => typeof v === 'string' && v.includes('{{');

  // The interpreter: one entry on the object of its scope (the workflow, an agent, a step, a
  // transition); ctx: { prefix, type } (the error's prefix, the step's type)
  function checkField(rule, obj, ctx = {}) {
    const keys = localPath(rule.field);
    const present = PRESENT[rule.present || 'defined'];
    // a required field is checked when its parent is set, another one when it is set itself
    const gate = rule.required ? (keys.length > 1 ? valueAt(obj, keys.slice(0, -1)) : obj) : valueAt(obj, keys);
    if (!present(gate)) return;
    const here = appliesHere(rule.appliesTo, ctx.type);
    if (!here && rule.elsewhere === 'skip') return;
    const value = valueAt(obj, keys);
    const fail = (message) => { throw new Error(`${ctx.prefix || ''}${message.replace('{type}', ctx.type)}`); };
    if (rule.required && !value) fail(rule.message);
    if (!(rule.template && isTemplate(value)) && !TYPES[rule.type](value, rule)) fail(rule.message);
    if (!here) fail(rule.placeMessage || rule.message);
  }

  // A loader's sequence: a name (an entry's path after `prefix`: every entry of that field, in table
  // order) or a named rule (a function); an unknown name throws when the loader loads
  function resolveChecks(prefix, checks) {
    return checks.map((c) => {
      if (typeof c === 'function') return c;
      const rules = FIELD_RULES.filter((r) => r.field === `${prefix}${c}`);
      if (!rules.length) throw new Error(`No field rule for ${prefix}${c}.`);
      return (obj, ctx) => { for (const r of rules) checkField(r, obj, ctx); };
    });
  }

  const runChecks = (checks, obj, ctx) => { for (const check of checks) check(obj, ctx); };

  // The field reference (docs/agents/engine/field-reference.md, written by `npm run docs`)
  const appliesText = (a) => (Array.isArray(a) ? a.join(', ')
    : typeof a === 'object' ? (a === AGENT_STEPS ? 'agent steps' : `all except ${a.except.join(', ')}`)
      : a === 'all' ? 'all steps' : a);
  const where = (r) => (typeof r.appliesTo === 'string' ? appliesText(r.appliesTo)
    : `${appliesText(r.appliesTo)} (${r.elsewhere === 'skip' ? 'ignored' : 'an error'} elsewhere)`);
  const cell = (s) => String(s).replace(/\|/g, '\\|');

  function fieldReference() {
    const rows = FIELD_RULES.map((r) => [
      `\`${r.field}\``,
      where(r),
      r.type === 'one of' ? `one of ${/** @type {string[]} */ (r.values).join(', ')}` : r.type,
      r.template ? 'yes' : '',
      r.required ? 'yes' : '',
      r.placeMessage ? `${r.message} / ${r.placeMessage}` : r.message,
    ].map(cell));
    return [
      '# Workflow field reference',
      '',
      '<!-- Generated by `npm run docs` from FIELD_RULES (packages/engine/engine/run/field-rules.js): edit the table, not this file. -->',
      '',
      'Every field the workflow loader checks on its own (#352). Rules across fields (references between',
      'steps, agents, transitions and groups) are the named rules of `packages/engine/engine/run/load.js`, whose check',
      'sequences also give the order errors are reported in. Template: a `{{ … }}` text skips the type check.',
      'Required: needed when its parent is set.',
      '',
      '| Field | Applies to | Type | Template | Required | Message |',
      '|---|---|---|---|---|---|',
      ...rows.map((r) => `| ${r.join(' | ')} |`),
      '',
    ].join('\n');
  }

  const api = {
    checkField,
    END_STATUSES,
    FIELD_RULES,
    fieldReference,
    GATE,
    GATE_KINDS,
    MACHINE_STEP_TYPES,
    parseDuration,
    parseRequests,
    parseTokens,
    PROBES,
    PROJECT_MAP_ACTIONS,
    REFACTOR_PROPOSALS_ACTIONS,
    resolveChecks,
    runChecks,
    SESSION_MODES,
    VARIABLE_NAME,
  };
  if (node) module.exports = api;
  else root.FieldRules = api;
})(globalThis);
