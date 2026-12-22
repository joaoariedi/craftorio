// #885: the Product Owner settings' "Issue writing model" and its effort, saved on the project. Acceptance
// tests written before the code, on the whole page (agent-chat-page-harness.js), window.api as the boundary.
// Contract the developer provides, in the panel of backlog-po-settings-panel.js:
// - #po-set-issue-model: a <select> labelled "Issue writing model", one option per Claude model
//   (ChatModels.models('claude')), each with its estimate ("~US$ <n>") in the option's text;
// - #po-set-issue-effort: effort buttons like #po-set-effort's ([data-effort], the chosen one .active);
// - shown: the project's issueModel, else the Product Owner agent's, else claude-opus-5-5 / high;
// - a change saves both fields with api.updateProject(<project>, { issueModel: { model, effort } }).
// The engine side: packages/engine/test/po/issue-writing-model-885.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openProductOwner, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const FABLE = 'claude-fable-5-2';
const HAIKU = 'claude-haiku-5-5';

// the drawer's settings opened on the project "demo"; `project` / `agent`: their saved issueModel
async function openSettings({ project, agent } = {}) {
  const demo = { id: 'demo', name: 'Demo project', repo: 'https://github.com/o/demo.git', ...(project ? { issueModel: project } : {}) };
  const po = { id: 'product-owner', name: 'Product Owner', system: true, appearance: {}, model: SONNET, effort: 'low', calibration: 2, cost: 2, ...(agent ? { issueModel: agent } : {}) };
  const page = await openProductOwner({
    listProjects: async () => [demo],
    listAgents: async () => [po],
    saveAgent: async (id, data) => ({ ...po, ...data }),
    updateProject: async (id, patch) => ({ ...demo, ...patch }),
  });
  page.sandbox.BacklogActions.project = () => demo;
  page.$('#btn-po-settings').click();
  await settle();
  const select = page.$('#po-set-issue-model');
  assert.equal(select === null, false, 'the settings have the issue writing model (#po-set-issue-model)');
  const options = () => Array.from(select.querySelectorAll('option')).map((o) => ({ value: o.value, text: o.textContent }));
  const effort = () => Array.from(page.document.querySelectorAll('#po-set-issue-effort .active')).map((b) => b.dataset.effort).join();
  // what was saved on the project, as plain data of this realm
  const saved = () => JSON.parse(JSON.stringify(page.callsTo('updateProject')));
  return { page, select, options, effort, saved, shown: () => [select.value, effort()] };
}

test('#885 the settings have a labelled "Issue writing model" that offers the Claude models', async () => {
  const { page, options } = await openSettings();
  assert.match(String(page.$('label[for="po-set-issue-model"]')?.textContent), /Issue writing model/);
  assert.deepEqual(options().map((o) => o.value).sort(), [FABLE, HAIKU, OPUS, SONNET]);
});

test('#885 each issue writing model shows its estimated US$ per issue', async () => {
  const { options } = await openSettings();
  assert.deepEqual(options().filter((o) => !/~\s?US\$\s?\d/.test(o.text)).map((o) => o.value), []);
});

test('#885 with nothing set, the settings show Opus 5.5 at high effort, not the agent\'s model', async () => {
  const { shown } = await openSettings();
  assert.deepEqual(shown(), [OPUS, 'high']);
});

test('#885 the settings show the project\'s issue model over the agent\'s', async () => {
  const { shown } = await openSettings({ project: { model: OPUS, effort: 'medium' }, agent: { model: HAIKU, effort: 'low' } });
  assert.deepEqual(shown(), [OPUS, 'medium']);
});

test('#885 the settings show the agent\'s issue model when the project has none', async () => {
  const { shown } = await openSettings({ agent: { model: HAIKU, effort: 'medium' } });
  assert.deepEqual(shown(), [HAIKU, 'medium']);
});

test('#885 choosing an issue writing model saves it on the project only', async () => {
  const { page, select, saved } = await openSettings();
  select.value = FABLE;
  select.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  await settle();
  assert.deepEqual(saved(), [['demo', { issueModel: { model: FABLE, effort: 'high' } }]]);
  assert.equal(page.callsTo('saveAgent').length, 0);
});

test('#885 choosing the issue writing effort saves it on the project with the model shown', async () => {
  const { page, saved, effort } = await openSettings({ project: { model: OPUS, effort: 'high' } });
  page.$('#po-set-issue-effort [data-effort="medium"]').click();
  await settle();
  assert.deepEqual(saved(), [['demo', { issueModel: { model: OPUS, effort: 'medium' } }]]);
  assert.equal(effort(), 'medium');
});
