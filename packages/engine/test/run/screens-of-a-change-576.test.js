// #576: the screenshots of a project without an E2E suite, when develop listed no screen. Acceptance
// tests written before the code:
// - the screens that load what changed, when the pages say it;
// - otherwise every known screen, within a limit that the run says;
// - a change that is no UI change captures nothing.
// Seam: the bundled Feature workflow's own screenshots step (WorkflowRun#runScreenshots) with the real
// capture of a Run App project (.craftorio/local-preview.yaml); only the browser is replaced, by a
// stub that writes the image and keeps the entry. A screen is told by its entry's name or options.
require('../../domains/run').useRunComposition(); // #179: the run's own machine steps come with its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { WorkflowRun, loadWorkflow } = require('../../engine/workflow');
const { captureScreenshots } = require('../../engine/screenshot-step');
const { runDefaultsWith } = require('../../domains/project/project-run-defaults');
const { page, PAGES_FOLDER_SITE, project } = require('../helpers/site-fixtures-576');

const FEATURE = path.join(__dirname, '..', '..', '..', '..', 'workflows', 'feature.yaml');
const step = { ...loadWorkflow(FEATURE).steps.find((s) => s.id === 'developer_screenshots'), base: undefined };
const PREVIEW = { '.craftorio/local-preview.yaml': 'command: node serve.js\nurl: http://localhost:4173\n' };
const LIMIT = 8; // the screenshots step's limit of screens per round

// the step after develop changed `files` and listed no screen → { screens, output, said }
async function capture(t, site, files) {
  const dir = project(t, { ...site, ...PREVIEW });
  const runDir = project(t);
  const screens = new Set();
  const said = [];
  const { ui_folders: folders } = runDefaultsWith({ project: { folder: dir } });
  const run = Object.create(WorkflowRun.prototype);
  Object.assign(run, {
    mock: false, mockSequences: {}, runDir, runId: 'run-576', worktree: null, abort: new AbortController(), wf: {},
    machine: {
      simulated: false,
      captureScreenshots: (opts) => captureScreenshots({
        ...opts,
        slot: async () => ({ token: 'test', release() {} }),
        capturePreview: async ({ entry, out }) => {
          screens.add([entry.name, ...entry.args].join(' '));
          fs.writeFileSync(out, 'png');
        },
      }),
    },
    ctx: {
      worktree_dir: dir, vars: {},
      inputs: { ui_folders: folders, screenshots: 'changed', e2e_tests: 'off', e2e_command: '' },
      steps: { develop: { output: { committed: true, screenshots: [], files_changed: files } } },
    },
    watchMemory: () => ({ stop() {} }),
    emitEvent: (type, data) => { if (type === 'log') said.push(String(data.message)); },
  });
  const output = await run.runScreenshots(step, { visits: 1 });
  return { screens: [...screens], said: [...said, output.message].join('\n') };
}

const pagesShown = (screens, names) => names.filter((n) => screens.some((s) => s.includes(n)));

test('#576 a script changed: the screens captured are those that load it', async (t) => {
  const { screens } = await capture(t, PAGES_FOLDER_SITE, ['js/shop.js']);
  assert.deepEqual(pagesShown(screens, ['catalog', 'basket', 'about']), ['catalog', 'basket']);
});

test('#576 a page changed: the screen captured is that page', async (t) => {
  const { screens } = await capture(t, PAGES_FOLDER_SITE, ['pages/about.html']);
  assert.deepEqual(pagesShown(screens, ['catalog', 'basket', 'about']), ['about']);
});

test('#576 a style no page names: every known screen is captured', async (t) => {
  const { screens } = await capture(t, { ...PAGES_FOLDER_SITE, 'pages/theme.css': 'body { margin: 0 }\n' }, ['pages/theme.css']);
  assert.deepEqual(pagesShown(screens, ['catalog', 'basket', 'about']), ['catalog', 'basket', 'about']);
});

test('#576 more known screens than the limit: the capture stops at the limit and the run says it', async (t) => {
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`pages/screen-${i + 1}.html`, page(`Screen ${i + 1}`)]));
  const { screens, said } = await capture(t, { ...many, 'pages/theme.css': 'body { margin: 0 }\n' }, ['pages/theme.css']);
  assert.equal(screens.length, LIMIT);
  assert.match(said, /limit/i);
});

test('#576 a change that is no UI change captures no screen', async (t) => {
  const { screens } = await capture(t, PAGES_FOLDER_SITE, ['tools/seed.js']);
  assert.deepEqual(screens, []);
});
