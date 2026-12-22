// #785: Skills › Self-improvement, beside the learnings inbox: the automatic retrospectives' own switch (on, only at
// night, off) and caps (per day, per finished run), each project's "Retrospective after" (moved from Settings ›
// Workflow parameters), and the retrospectives that ran with what triggered them, their state and cost.
// Through the whole page (packages/ui-kit/test/agent-chat-page-harness.js), window.api answering fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');

const T = { timeout: 60000 };
const RETRO = {
  kind: 'repeat', workflow: 'feature.yaml', step: 'acceptance_tests', runId: '20261213-082735-667b2a83',
  retrospectiveRunId: '20261213-105117-ab92ff44', queuedAt: Date.parse('2026-12-13T10:51:17Z'), pending: false,
  proposals: 0, partial: false, focus: 'The acceptance_tests step failed cat 12 times.', status: 'failed', costUsd: 0.04, error: 'cut',
};

// settings: what is saved; failing: the error settings:set answers with
async function openSkills(t, { settings = { mode: 'on', perDay: 5, perRun: 2 }, failing = '', language = 'en' } = {}) {
  const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
  const calls = { settings: [], projects: [] };
  const page = await loadPage({
    api: {
      listAgents: async () => [], listSkills: async () => [], listLearnings: async () => [],
      listProjects: async () => [{ id: 'shop', name: 'Shop', folder: '/work/shop', workflowInputs: { feature: { review: 'single' } } }],
      selfImprovement: async () => ({ settings, retrospectives: [RETRO] }),
      setSettings: async (patch) => { calls.settings.push(patch); if (failing) throw new Error(failing); return {}; },
      updateProject: async (id, patch) => { calls.projects.push([id, patch]); return { id, ...patch }; },
    },
  });
  page.run(`I18n.setLanguage("${language}")`);
  page.sandbox.showView('skills');
  await settle(20);
  return { page, calls, settle };
}

test('#785 Self-improvement shows the switch, the caps and each retrospective with its trigger, state and cost', T, async (t) => {
  const { page } = await openSkills(t);
  const box = page.$('#skills-self');
  assert.ok(box, 'the Self-improvement section is on the Skills screen');
  assert.match(box.textContent, /Self-improvement/);
  assert.equal(box.querySelector('[data-testid="self-mode"]').value, 'on');
  assert.equal(box.querySelector('[data-testid="self-per-day"]').value, '5');
  assert.equal(box.querySelector('[data-testid="self-per-run"]').value, '2');
  const row = box.querySelector('[data-testid="self-retro"]');
  assert.match(row.textContent, /20261213-082735-667b2a83/);
  assert.match(row.textContent, /Repeated failure/);
  assert.match(row.textContent, /acceptance_tests/);
  assert.match(row.querySelector('[data-testid="self-retro-state"]').textContent, /Did not finish/);
});

test('#785 the switch, a cap and a project\'s "Retrospective after" are saved from Self-improvement', T, async (t) => {
  const { page, calls, settle } = await openSkills(t);
  const box = page.$('#skills-self');
  const mode = box.querySelector('[data-testid="self-mode"]');
  mode.value = 'night';
  mode.dispatchEvent(new page.sandbox.Event('change', { bubbles: true }));
  const perRun = box.querySelector('[data-testid="self-per-run"]');
  perRun.value = '1';
  perRun.dispatchEvent(new page.sandbox.Event('change', { bubbles: true }));
  const after = box.querySelector('[data-testid="self-after-shop"]');
  after.checked = true;
  after.dispatchEvent(new page.sandbox.Event('change', { bubbles: true }));
  await settle(10);
  // the page's objects come from its own realm: compared as JSON
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(calls.settings), [{ retrospectives: { mode: 'night' } }, { retrospectives: { perRun: 1 } }]);
  assert.deepEqual(plain(calls.projects), [['shop', { workflowInputs: { feature: { review: 'single', retrospective: true } } }]]);
});

const WHEN = {
  en: {
    on: 'They also run while the Night watch is off.',
    night: 'They run only while the Night watch watches.',
    off: 'No automatic retrospective starts.',
  },
  'pt-BR': {
    on: 'Rodam também com o Night watch desligado.',
    night: 'Rodam só enquanto o Night watch vigia.',
    off: 'Nenhuma retrospectiva automática começa.',
  },
};

for (const [language, texts] of Object.entries(WHEN)) {
  test(`#983 a line under the controls says when the retrospectives run, and follows the saved mode (${language})`, T, async (t) => {
    const { page, settle } = await openSkills(t, { language });
    const box = page.$('#skills-self');
    const when = () => box.querySelector('[data-testid="self-when"]').textContent;
    assert.equal(when(), texts.on);
    const mode = box.querySelector('[data-testid="self-mode"]');
    for (const value of ['night', 'off', 'on']) {
      mode.value = value;
      mode.dispatchEvent(new page.sandbox.Event('change', { bubbles: true }));
      await settle(10);
      assert.equal(when(), texts[value], value);
    }
  });
}

test('#983 when the mode cannot be saved the line keeps the saved mode\'s text, and the error shows', T, async (t) => {
  const { page, settle } = await openSkills(t, { settings: { mode: 'night', perDay: 5, perRun: 2 }, failing: 'The disk is full' });
  const box = page.$('#skills-self');
  const mode = box.querySelector('[data-testid="self-mode"]');
  mode.value = 'on';
  mode.dispatchEvent(new page.sandbox.Event('change', { bubbles: true }));
  await settle(10);
  assert.equal(box.querySelector('[data-testid="self-when"]').textContent, WHEN.en.night);
  assert.equal(box.querySelector('[data-testid="self-mode"]').value, 'night', 'the control goes back to the saved mode');
  const status = box.querySelector('[role="status"]');
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /The disk is full/);
});
