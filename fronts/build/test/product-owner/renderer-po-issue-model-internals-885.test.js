// #885: the "Issue writing model" of the Product Owner's settings, beyond its acceptance tests: a refused
// save, the panel opened again, no project, and the drawer's header in Register an issue.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openProductOwner, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const OPUS = 'claude-opus-5-5';
const FABLE = 'claude-fable-5-2';

async function open({ updateProject = async (id, patch) => ({ id, ...patch }), project = { id: 'demo', name: 'Demo project' } } = {}) {
  const page = await openProductOwner({
    listAgents: async () => [{ id: 'product-owner', name: 'Product Owner', system: true, appearance: {}, model: 'claude-sonnet-5-5', effort: 'low' }],
    updateProject,
    appInfo: async () => ({ simulationOnly: false }), // the header names the model only outside Simulation mode
  });
  page.sandbox.BacklogActions.project = () => project;
  page.$('#btn-po-settings').click();
  await settle();
  const select = page.$('#po-set-issue-model');
  const choose = async (model) => {
    select.value = model;
    select.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
    await settle();
  };
  return { page, select, choose };
}

test('#885 a refused save says why and shows the saved model again', async () => {
  const { page, select, choose } = await open({ updateProject: async () => { throw new Error('The disk is full'); } });
  await choose(FABLE);
  assert.match(page.$('#po-set-status').textContent, /The disk is full/);
  assert.equal(select.value, OPUS);
});

test('#885 the panel opened again shows what was saved', async () => {
  const { page, select, choose } = await open();
  await choose(FABLE);
  page.$('#btn-po-settings-back').click();
  page.$('#btn-po-settings').click();
  await settle();
  assert.equal(select.value, FABLE);
});

test('#885 with no project chosen the issue writing model cannot be changed', async () => {
  const { page, select } = await open({ project: null });
  assert.equal(select.disabled, true);
  assert.equal(page.callsTo('updateProject').length, 0);
});

test('#885 Register an issue names the issue writing model in the header', async () => {
  const { page, choose } = await open();
  await choose(FABLE);
  page.$('#po-chips [data-mode="issue"]').click();
  await settle();
  assert.equal(page.$('#po-sub').textContent, `${FABLE} · high`);
});
