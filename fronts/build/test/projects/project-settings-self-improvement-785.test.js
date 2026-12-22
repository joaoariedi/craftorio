// #785: "Retrospective after" (feature.yaml's project input `retrospective`) is set in Skills › Self-improvement,
// beside the automatic retrospectives, and leaves the project's Settings › Workflow parameters; the other project
// inputs stay. The page is the real one (agent-chat-page-harness.js), as in project-settings-sections-267.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const FEATURE = {
  file: 'feature.yaml', name: 'feature', steps: [], agents: {},
  inputs: {
    task: { label: 'Task', type: 'string', required: true },
    review: { label: 'Review', group: 'How it runs', type: 'string', enum: ['single', 'multi_model'], default: 'single', project: true },
    retrospective: { label: 'Retrospective after', group: 'How it runs', type: 'boolean', default: false, project: true },
  },
};
const PROJECT = { id: 'p1', name: 'Shop', description: '', repo: 'https://github.com/o/shop.git', folder: 'C:/p/shop', exists: true, isGit: true, runDefaults: {} };

test('#785 Settings › Workflow parameters no longer lists "Retrospective after"', async () => {
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true }),
      listProjects: async () => [JSON.parse(JSON.stringify(PROJECT))],
      listWorkflows: async () => JSON.parse(JSON.stringify([FEATURE])),
      listPipelines: async () => [],
      projectInputHints: async () => ({ runDefaults: {} }),
      updateProject: async (id, patch) => ({ ...PROJECT, ...JSON.parse(JSON.stringify(patch)) }),
    },
  });
  page.run("openProjectView('p1', { tab: 'settings' })");
  await settle(40);
  for (const testid of ['project-settings-nav-params', 'params-kind-feature']) {
    page.$(`[data-testid="${testid}"]`).click();
    await settle(20);
  }
  const names = [...page.document.querySelectorAll('[data-testid^="workflow-param-"]')].map((el) => el.getAttribute('data-testid').slice('workflow-param-'.length));
  assert.deepEqual(names, ['review']);
});
