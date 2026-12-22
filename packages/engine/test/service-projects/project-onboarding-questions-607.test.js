// #607: the import's questions are saved with the project, which is active only once they are finished; a project of
// today that goes through them stays active. Acceptance tests, written before the code; a fake git, no AI, no network.
// The contract assumed here (packages/engine/service/areas/project-onboarding.js): saveWizard(projectId, { step, picks })
// takes the question screens (the ids of packages/shared/import-rules.js that have a screen) and `summary`, the answers
// in picks.answers; for a project without an onboarding too, whose record stays active.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const projects = require('../../domains/project/projects');
const { createOnboarding } = require('../../service/areas/project-onboarding');

const SCREENS = ['source', 'changes', 'test_environment', 'delivery', 'when_release', 'ai_merge', 'summary'];
const ANSWERS = { changes: 'remote', test_environment: 'branch', work_branch: 'stage', ai_merge: 'see_first' };

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-607-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const projectsDir = path.join(root, 'projects');
  const git = async (args) => {
    if (args[0] === 'ls-remote') return 'abc123\tHEAD\n';
    if (args[0] === 'clone') fs.mkdirSync(path.join(args[2], '.git'), { recursive: true });
    return '';
  };
  const nothing = async () => ({});
  const ids = ['history', 'branches', 'ci', 'tests', 'docs', 'sensitive'];
  const ob = createOnboarding({
    projectsDir,
    reposDir: path.join(root, 'repos'),
    git,
    cli: async () => ({ installed: true, signedIn: true }),
    jobs: { facts: nothing, profile: nothing, projectMap: nothing, ranking: nothing },
    readings: Object.fromEntries(ids.map((id) => [id, async () => ({ facts: [] })])),
    slotsDir: path.join(root, 'locks'),
    emit: () => {},
  });
  const activeOf = (id) => projects.listProjects(projectsDir).find((p) => p.id === id)?.active;
  return { activeOf, ob, projectsDir, root };
}

async function imported(t) {
  const ws = workspace(t);
  const { projectId } = await ws.ob.start({ name: 'Widgets', repo: 'https://github.com/acme/widgets.git' });
  for (let i = 0; i < 300 && (await ws.ob.status(projectId)).status === 'cloning'; i++) await new Promise((r) => setTimeout(r, 10));
  return { ...ws, projectId };
}

for (const step of SCREENS) {
  test(`#607 an import left on "${step}" comes back there with its answers, and its project is not active yet`, async (t) => {
    const { activeOf, ob, projectId } = await imported(t);
    await ob.saveWizard(projectId, { step, picks: { answers: ANSWERS } });
    const { wizard } = await ob.status(projectId);
    assert.deepEqual([wizard?.step, wizard?.picks?.answers, activeOf(projectId)], [step, ANSWERS, false]);
  });
}

test('#607 once finished from "All right?", the project is active', async (t) => {
  const { activeOf, ob, projectId } = await imported(t);
  await ob.saveWizard(projectId, { step: 'summary', picks: { answers: ANSWERS } });
  await ob.finish(projectId);
  assert.equal(activeOf(projectId), true);
});

test('#607 a project of today that goes through the questions stays active all along', async (t) => {
  const { activeOf, ob, projectsDir, root } = workspace(t);
  const folder = path.join(root, 'app');
  fs.mkdirSync(folder);
  const { id } = await projects.createProject(projectsDir, { name: 'Today', folder });
  await ob.saveWizard(id, { step: 'changes', picks: { answers: { changes: 'remote' } } });
  assert.equal(activeOf(id), true, 'while the questions are answered');
  await ob.finish(id);
  assert.equal(activeOf(id), true, 'once they are answered');
});
