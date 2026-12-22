// Screenshot seed of the import's end (--view onboarding-finish, #846, #607): the first-run Setup's First project opens the
// project import (views/onboarding.js drives it) on a local git repository (file://, no network), every question agreed
// with, then Activate and the Setup's Concluir (setup-next on its last step), to the state of --mode:
//   finished   the project's page with its Next steps card and no Start drawer, the Imports tray saying analyzing (pinned by
//              onboarding:changed: a simulated analysis may end before the capture)
//   duplicate  that page, then the Start drawer on analyze-project for that project and Start: the refusal
//              in #start-error (packages/ui-kit/start-drawer.js startRun), nothing started
// With --ref of an app from before #607 the New project dialog it had is captured as it opens.
// Nothing reaches the network nor a model (CRAFTORIO_SIMULATION_ONLY).

const fs = require('fs');
const path = require('path');
const onboarding = require('./onboarding');

let localRepo = null;

// a first run in a new workspace, with a reachable sample repository
function seed({ ws, project, projects, workspace }) {
  projects.removeProject(ws.projects, project.id);
  fs.rmSync(path.join(ws.backlog, `${project.id}.json`), { force: true });
  workspace.writeSettings(ws, { lastProject: null, setupDone: false });
  const folder = path.join(ws.root, 'onboarding-demo', 'billing-api');
  fs.rmSync(folder, { recursive: true, force: true });
  localRepo = onboarding.sampleRepository(folder);
}

const ANALYZING = { clone: { status: 'done' }, facts: { status: 'running' }, profile: { status: 'running' }, projectMap: { status: 'waiting' }, ranking: { status: 'waiting' } };

async function open(page) {
  const { args, click, js, pause, win } = page;
  const { importOpened, importUpTo, waitFor } = onboarding;
  await js('await window.Setup.open(\'first-project\')');
  await waitFor(js, '[data-testid="setup-new-project"]', 10000);
  await click('[data-testid="setup-new-project"]');
  if (!(await importOpened(js))) return;
  await importUpTo(page, localRepo, 'summary');
  await click('[data-testid="import-activate"]');
  await js(`
    for (let i = 0; i < 100 && window.ProjectImport.isOpen(); i++) await new Promise((r) => setTimeout(r, 100));
    if (window.ProjectImport.isOpen()) throw new Error('Activate did not close the import');`);
  // #627: the probe's offer, over the Setup, left for later (its own states: --view project --tab summary --mode offer)
  if (await js('return window.Actions.has(\'offerProbe\');')) {
    await waitFor(js, '[data-testid="probe-offer-later"]', 10000);
    await click('[data-testid="probe-offer-later"]');
  }
  await waitFor(js, '[data-testid="setup-next"]', 10000);
  await click('[data-testid="setup-next"]');
  const projectId = await js('return state.view === \'project\' ? state.pv?.project?.id || null : null;');
  if (!projectId) throw new Error('Concluir did not leave the project\'s page open');
  win.webContents.send('onboarding:changed', { projectId, status: 'analyzing', cli: null, jobs: ANALYZING });
  await waitFor(js, '[data-testid="tray-item"][data-status="analyzing"]', 5000);
  if ((args.mode || 'finished') === 'finished') return;
  await js(`await openDrawer({ workflow: 'analyze-project.yaml', project: ${JSON.stringify(projectId)} })`);
  await pause(1000); // the drawer's estimate
  // #428: the simulated analysis can end (its real onboarding:changed) during the drawer's second: pinned
  // again, and read back, so Start meets a project whose import still analyses it
  win.webContents.send('onboarding:changed', { projectId, status: 'analyzing', cli: null, jobs: ANALYZING });
  await js(`
    for (let i = 0; i < 50 && !window.ProjectImportTray.analyzing(${JSON.stringify(projectId)}); i++) await new Promise((r) => setTimeout(r, 100));
    if (!window.ProjectImportTray.analyzing(${JSON.stringify(projectId)})) throw new Error('the import is not analysing the project');`);
  await click('[data-testid="start-workflow"]');
  await js(`
    for (let i = 0; i < 50 && !document.getElementById('start-error').textContent; i++) await new Promise((r) => setTimeout(r, 100));
    if (!document.getElementById('start-error').textContent) throw new Error('the Start drawer did not refuse the second analysis');`);
}

module.exports = {
  modes: ['duplicate', 'finished'],
  open,
  seed,
};
