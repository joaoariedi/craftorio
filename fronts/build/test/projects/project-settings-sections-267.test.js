// #267: the project's Settings tab (fronts/analyser/views/project/project-settings.js) as a page of sections,
// and the workflow parameters of each kind read from the workflow's YAML (`project: true` inputs).
// Acceptance tests written before the code.
//
// Harness: packages/ui-kit/test/agent-chat-page-harness.js (the whole page on test/mini-dom.js: markup parsed, clicks
// bubble), the page opened on the project's Settings tab with openProjectView(id, { tab: 'settings' }).
// Data: api.listProjects() (the project record: `workflowInputs` { <kind>: { <input>: value } } the owner saved,
// `manifest.kinds` the repository's kinds map as projects:list adds it), api.listWorkflows(…) (each entry's `inputs`
// as the workflow declares them; the kind's workflow: feature.yaml, fix.yaml, release.yaml by name),
// api.projectInputHints(id).runDefaults (what was detected in the project's files).
//
// The data-testid contract (the developer renders exactly these):
// - project-settings-nav-<id>: the left list's entry of each section, in this order: how (#608, its own tests in
//   project-settings-how-608.test.js), workflows, params, documents, general, advanced; inside each, project-settings-summary-<id>: its current summary (non-empty text). A click on
//   an entry shows that section. project-settings-section-<id>: the section itself.
// - Workflows section: settings-workflow-row-<kind> (feature, fix, release, ci), each with tiles
//   [data-testid="settings-workflow-tile"] (the picked one aria-pressed="true", as the wizard's) and
//   settings-workflow-fills-<kind>: what the row's pick fills (non-empty). Picking a tile is an unsaved change.
// - Parâmetros section: params-kind-<kind> (feature, fix, release, ci): one tab per kind, a click shows its
//   parameters. workflow-param-<input>: one per `project: true` input of the kind's workflow (none other), with its
//   label, inside an element carrying data-param-group="<the input's group>". An enum input's choices are tiles
//   param-tile-<input>-<value> (the current one aria-pressed="true"). An input whose show_if is false is not shown
//   (absent, or inside [hidden] / .hidden). param-origin-<input>: data-origin = workflow | repository | detected |
//   project. param-reset-<input> ("voltar ao padrão"): only on a value this project changed; a click puts back the
//   value the input has without the project's choice (an unsaved change too).
// - project-settings-savebar: shown (not inside [hidden] / .hidden) only while there are unsaved changes; it lists
//   each change as [data-testid="savebar-change"] (its text names the input's label); project-settings-discard puts
//   every value back, project-settings-save sends one api.updateProject(id, { workflowInputs: { <kind>: {…} } })
//   with this project's values of every kind. Nothing is sent before Save.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const FEATURE = {
  file: 'feature.yaml', name: 'feature', steps: [], agents: {},
  inputs: {
    task: { label: 'Task', type: 'string', required: true },
    mode: { label: 'Mode', group: 'How it runs', type: 'string', enum: ['local', 'remote', 'fork'], default: 'local', project: true },
    push_after_merge: { label: 'Push after the merge', group: 'How it runs', type: 'string', enum: ['yes', 'no'], default: 'yes', show_if: "mode == 'local'", project: true },
    test_order: { label: 'Test order', group: 'Tests', type: 'string', enum: ['e2e_first', 'code_first'], default: 'e2e_first', project: true },
    // an input no screen knows: added to the YAML later, it shows with no change to the screen
    novel_knob: { label: 'Novel knob', group: 'Novel group', type: 'string', enum: ['alpha', 'beta'], default: 'alpha', project: true },
    // a free-text parameter (no enum): a text box; its description is the help the tab shows
    test_command: { label: 'Test command', group: 'Tests', type: 'string', default: 'npm test', description: 'The command that runs the unit suite.', project: true },
    hidden_thing: { label: 'Not a project parameter', type: 'string', default: '' },
  },
};
const FIX = {
  file: 'fix.yaml', name: 'fix', steps: [], agents: {},
  inputs: {
    task: { label: 'Task', type: 'string', required: true },
    mode: { label: 'Mode', group: 'How it runs', type: 'string', enum: ['local', 'remote', 'fork'], default: 'local', project: true },
    hotfix_lane: { label: 'Hotfix lane', group: 'Fix group', type: 'string', enum: ['normal', 'fast'], default: 'normal', project: true },
  },
};
const RELEASE = {
  file: 'release.yaml', name: 'release', steps: [], agents: {},
  inputs: { release_ci: { label: 'Release CI', group: 'Release', type: 'string', enum: ['wait', 'skip'], default: 'wait', project: true } },
};
const WORKFLOWS = [FEATURE, FIX, RELEASE];

const PROJECT = { id: 'p1', name: 'Shop', description: '', repo: 'https://github.com/o/shop.git', folder: 'C:/p/shop', exists: true, isGit: true, runDefaults: {} };

async function settings({ project = {}, runDefaults = {} } = {}) {
  const record = { ...PROJECT, ...project };
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true }),
      listProjects: async () => [JSON.parse(JSON.stringify(record))],
      listWorkflows: async () => JSON.parse(JSON.stringify(WORKFLOWS)),
      listPipelines: async () => [],
      projectInputHints: async () => ({ runDefaults }),
      updateProject: async (id, patch) => ({ ...record, ...JSON.parse(JSON.stringify(patch)) }),
    },
  });
  page.run("openProjectView('p1', { tab: 'settings' })");
  await settle(40);
  return page;
}

const q = (page, testid) => page.$(`[data-testid="${testid}"]`);
const shown = (el) => !!el && !el.closest('[hidden], .hidden');
const attr = (el, name) => (el ? el.getAttribute(name) : null);
const textOf = (el) => String(el?.textContent || '').replace(/\s+/g, ' ').trim();
async function click(page, testid) {
  const el = q(page, testid);
  assert.equal(!!el, true, `[data-testid="${testid}"] exists`);
  el.click();
  await settle(20);
}
async function params(page, kind = 'feature') {
  await click(page, 'project-settings-nav-params');
  await click(page, `params-kind-${kind}`);
}
const paramNames = (page) => [...page.document.querySelectorAll('[data-testid^="workflow-param-"]')].filter(shown).map((el) => el.getAttribute('data-testid').slice('workflow-param-'.length)).sort();
const pressed = (page, input, value) => attr(q(page, `param-tile-${input}-${value}`), 'aria-pressed');
const updates = (page) => page.callsTo('updateProject');
const savebarChanges = (page) => [...page.document.querySelectorAll('[data-testid="project-settings-savebar"] [data-testid="savebar-change"]')].map(textOf);

// ---- the page of six sections ----------------------------------------------------------------------

test('#267 #608 Settings lists its six sections on the left, in order: How it works, Workflows, Parameters, Documents, General, Advanced', async () => {
  const page = await settings();
  const ids = [...page.document.querySelectorAll('[data-testid^="project-settings-nav-"]')].map((el) => el.getAttribute('data-testid').slice('project-settings-nav-'.length));
  assert.deepEqual(ids, ['how', 'workflows', 'params', 'documents', 'general', 'advanced']);
});

test('#267 each section of the list shows its current summary', async () => {
  const page = await settings();
  const empty = ['how', 'workflows', 'params', 'documents', 'general', 'advanced'].filter((id) => !textOf(q(page, `project-settings-summary-${id}`)));
  assert.deepEqual(empty, []);
});

test('#267 a click on a section of the list shows that section', async () => {
  const page = await settings();
  await click(page, 'project-settings-nav-documents');
  assert.equal(shown(q(page, 'project-settings-section-documents')), true);
});

// ---- the Workflows section ----------------------------------------------------------------------------

test('#267 Workflows has one row of tiles per kind (Feature, Fix, Release, CI), each saying what it fills', async () => {
  const page = await settings();
  await click(page, 'project-settings-nav-workflows');
  const rows = ['feature', 'fix', 'release', 'ci'].map((kind) => [kind, !!q(page, `settings-workflow-row-${kind}`), !!textOf(q(page, `settings-workflow-fills-${kind}`))]);
  assert.deepEqual(rows, [['feature', true, true], ['fix', true, true], ['release', true, true], ['ci', true, true]]);
});

// what a row fills reads "Label: value", one space after the colon (a lost space reads "Mode:local")
test('#267 the text under a row of tiles names each parameter it fills as "Label: value"', async () => {
  const page = await settings();
  await click(page, 'project-settings-nav-workflows');
  const fills = textOf(q(page, 'settings-workflow-fills-feature'));
  assert.deepEqual([/Mode: \S/.test(fills), /Test order: \S/.test(fills), /\w:\S/.test(fills)], [true, true, false], fills);
});

test('#267 picking another workflow tile is an unsaved change: the save bar shows, nothing is sent', async () => {
  const page = await settings();
  await click(page, 'project-settings-nav-workflows');
  const row = q(page, 'settings-workflow-row-feature');
  const other = row && [...row.querySelectorAll('[data-testid="settings-workflow-tile"]')].find((el) => el.getAttribute('aria-pressed') !== 'true');
  assert.equal(!!other, true, 'the Feature row has a tile that is not picked');
  other.click();
  await settle(20);
  assert.deepEqual([shown(q(page, 'project-settings-savebar')), updates(page).length], [true, 0]);
});

// the project's workflows list (project-workflows.js, #791) sits in the Workflows section: its kind's workflow select
// saves on its own, so changing it is no unsaved change of the page (no save bar)
test('#267 changing a kind\'s workflow in the workflows list of the Workflows section leaves the page with no unsaved change', { timeout: 30000 }, async () => {
  const installed = [...WORKFLOWS, { file: 'my-fix.yaml', name: 'my-fix', steps: [], agents: {}, inputs: { task: {} } }].map((w) => ({ category: 'build', origin: 'bundled', ...w }));
  let record = { ...PROJECT, workflowKinds: { feature: { name: 'feature', inputs: {} }, fix: { name: 'fix', inputs: {} } } };
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true }),
      listProjects: async () => [JSON.parse(JSON.stringify(record))],
      listWorkflows: async () => JSON.parse(JSON.stringify(installed)),
      listPipelines: async () => [],
      projectInputHints: async () => ({ runDefaults: {} }),
      projectManifest: async () => null,
      listProjectRuns: async () => ({ runs: [], project: JSON.parse(JSON.stringify(record)), local: null }),
      getBacklog: async () => ({ platform: 'github', syncedAt: '2026-10-01T00:00:00Z', issues: [], epics: [] }),
      getRepositoryPerformance: () => new Promise(() => {}),
      envDetails: async () => [],
      updateProject: async (id, patch) => { record = { ...record, ...JSON.parse(JSON.stringify(patch)) }; return JSON.parse(JSON.stringify(record)); },
    },
  });
  page.run("openProjectView('p1', { tab: 'settings' })");
  await settle(40);
  await click(page, 'project-settings-nav-workflows');
  const holder = q(page, 'project-kind-workflow-fix');
  const select = holder && (String(holder.tagName).toUpperCase() === 'SELECT' ? holder : holder.querySelector('select'));
  assert.equal(!!select, true, 'the Workflows section holds the Fix workflow select');
  assert.equal(!!select.closest('[data-testid="project-settings-section-workflows"]'), true, 'the select is inside the Workflows section');
  select.value = 'my-fix.yaml';
  if (select.value !== 'my-fix.yaml') select.value = 'my-fix';
  select.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  await settle(40);
  assert.equal(shown(q(page, 'project-settings-savebar')), false);
});

// ---- Parâmetros do workflow: from the YAML ------------------------------------------------------------

test('#267 Parameters has one tab per kind: Feature, Fix, Release, CI', async () => {
  const page = await settings();
  await click(page, 'project-settings-nav-params');
  assert.deepEqual(['feature', 'fix', 'release', 'ci'].filter((kind) => !q(page, `params-kind-${kind}`)), []);
});

test('#267 the Feature tab lists the project: true inputs of the workflow, an input added later included, and no other', async () => {
  const page = await settings();
  await params(page, 'feature');
  assert.deepEqual(paramNames(page), ['mode', 'novel_knob', 'push_after_merge', 'test_command', 'test_order']);
});

test('#267 the Fix tab lists the fix workflow\'s own project inputs', async () => {
  const page = await settings();
  await params(page, 'fix');
  assert.deepEqual(paramNames(page), ['hotfix_lane', 'mode']);
});

test('#267 the parameters are grouped by their input\'s group', async () => {
  const page = await settings();
  await params(page);
  const groupOf = (input) => attr(q(page, `workflow-param-${input}`)?.closest('[data-param-group]'), 'data-param-group');
  assert.deepEqual([groupOf('mode'), groupOf('test_order'), groupOf('novel_knob')], ['How it runs', 'Tests', 'Novel group']);
});

test('#267 a parameter shows its label and an enum\'s choices as tiles, the current one pressed', async () => {
  const page = await settings();
  await params(page);
  assert.deepEqual([textOf(q(page, 'workflow-param-novel_knob')).includes('Novel knob'), pressed(page, 'novel_knob', 'alpha'), pressed(page, 'novel_knob', 'beta')], [true, 'true', 'false']);
});

test('#267 a parameter shows its help text (the input\'s description in the YAML)', async () => {
  const page = await settings();
  await params(page);
  assert.equal(textOf(q(page, 'workflow-param-test_command')).includes('The command that runs the unit suite.'), true);
});

// typing in a free-text parameter: the box is not redrawn under the cursor (same element, still focused) and the
// save bar lists the change
test('#267 typing in a text parameter keeps the same focused box and lists the change in the save bar', async () => {
  const page = await settings();
  await params(page);
  const box = () => q(page, 'workflow-param-test_command')?.querySelector('input, textarea') || null;
  const before = box();
  assert.equal(!!before, true, 'test_command is a text box');
  before.focus();
  page.dom.type(before, 'npm run test:ci');
  await settle(20);
  const after = box();
  const changes = savebarChanges(page);
  assert.deepEqual(
    [after === before, page.document.activeElement === before, String(after?.value ?? ''), changes.some((c) => c.includes('Test command')), updates(page).length],
    [true, true, 'npm run test:ci', true, 0],
  );
});

test('#267 show_if: push_after_merge shows in Local mode only', async () => {
  const local = await settings();
  await params(local);
  const remote = await settings({ project: { workflowInputs: { feature: { mode: 'remote' } } } });
  await params(remote);
  assert.deepEqual([shown(q(local, 'workflow-param-push_after_merge')), shown(q(remote, 'workflow-param-push_after_merge'))], [true, false]);
});

test('#267 show_if follows the value being chosen: picking Remote hides push_after_merge', async () => {
  const page = await settings();
  await params(page);
  await click(page, 'param-tile-mode-remote');
  assert.equal(shown(q(page, 'workflow-param-push_after_merge')), false);
});

// ---- the save bar: unsaved changes, Discard, Save -------------------------------------------------------

test('#267 changing a parameter shows the save bar listing the change, and sends nothing', async () => {
  const page = await settings();
  await params(page);
  assert.equal(shown(q(page, 'project-settings-savebar')), false, 'no save bar before a change');
  await click(page, 'param-tile-novel_knob-beta');
  const changes = savebarChanges(page);
  assert.deepEqual([shown(q(page, 'project-settings-savebar')), changes.length, changes.some((c) => c.includes('Novel knob')), updates(page).length], [true, 1, true, 0]);
});

// the change reads "Label: was → now", one space after the colon (a lost space reads "Novel knob:alpha")
test('#267 a change in the save bar reads "Label: was → now"', async () => {
  const page = await settings();
  await params(page);
  await click(page, 'param-tile-novel_knob-beta');
  const change = savebarChanges(page).find((c) => c.includes('Novel knob')) || '';
  assert.match(change, /Novel knob: \S+ → beta/i);
});

test('#267 Discard puts the value back and hides the save bar, nothing sent', async () => {
  const page = await settings();
  await params(page);
  await click(page, 'param-tile-novel_knob-beta');
  await click(page, 'project-settings-discard');
  assert.deepEqual([pressed(page, 'novel_knob', 'alpha'), shown(q(page, 'project-settings-savebar')), updates(page).length], ['true', false, 0]);
});

test('#267 Save sends one updateProject with the project\'s workflow parameters of the kind', async () => {
  const page = await settings({ project: { workflowInputs: { fix: { hotfix_lane: 'fast' } } } });
  await params(page);
  await click(page, 'param-tile-novel_knob-beta');
  await click(page, 'project-settings-save');
  const sent = updates(page);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0][0], sent[0][1]?.workflowInputs?.feature?.novel_knob ?? null, sent[0][1]?.workflowInputs?.fix?.hotfix_lane ?? null], ['p1', 'beta', 'fast']);
});

// ---- where each value comes from, and "voltar ao padrão" ----------------------------------------------

test('#267 a value nobody set says it is the workflow\'s, with no reset', async () => {
  const page = await settings();
  await params(page);
  assert.deepEqual([attr(q(page, 'param-origin-novel_knob'), 'data-origin'), !!q(page, 'param-reset-novel_knob')], ['workflow', false]);
});

test('#267 a value this project chose says so and offers the reset', async () => {
  const page = await settings({ project: { workflowInputs: { feature: { test_order: 'code_first' } } } });
  await params(page);
  assert.deepEqual([attr(q(page, 'param-origin-test_order'), 'data-origin'), pressed(page, 'test_order', 'code_first'), !!q(page, 'param-reset-test_order')], ['project', 'true', true]);
});

test('#267 a value from the repository\'s kinds says it comes from the repository', async () => {
  const page = await settings({ project: { manifest: { kinds: { feature: { name: 'feature', inputs: { test_order: 'code_first' } } } } } });
  await params(page);
  assert.deepEqual([attr(q(page, 'param-origin-test_order'), 'data-origin'), pressed(page, 'test_order', 'code_first')], ['repository', 'true']);
});

test('#267 a value detected in the project\'s files says it was detected', async () => {
  const page = await settings({ runDefaults: { test_order: 'code_first' } });
  await params(page);
  assert.deepEqual([attr(q(page, 'param-origin-test_order'), 'data-origin'), pressed(page, 'test_order', 'code_first')], ['detected', 'true']);
});

test('#267 the reset puts back the value without the project\'s choice, as an unsaved change Save sends', async () => {
  const page = await settings({ project: { workflowInputs: { feature: { test_order: 'code_first', novel_knob: 'beta' } } } });
  await params(page);
  await click(page, 'param-reset-test_order');
  const before = [pressed(page, 'test_order', 'e2e_first'), attr(q(page, 'param-origin-test_order'), 'data-origin'), shown(q(page, 'project-settings-savebar')), updates(page).length];
  await click(page, 'project-settings-save');
  const feature = updates(page)[0]?.[1]?.workflowInputs?.feature || {};
  assert.deepEqual([...before, 'test_order' in feature, feature.novel_knob ?? null], ['true', 'workflow', true, 0, false, 'beta']);
});
