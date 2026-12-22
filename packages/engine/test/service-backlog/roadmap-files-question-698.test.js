// #698 a planned item whose issues name no file: the roadmap service asks the Product Owner once, in the background,
// "Which files will this change?", keeps the answer (its paths on the base, or new) in the item's stored map, writes
// it back into the issue, and never asks in a simulation or for a simulated item.
// Seam: service/roadmap-files.js built alone over a real git repository, as roadmap-files-640.test.js's split-folder
// tests. The boundaries are replaced at the module's exports, as there: the model call (po-item-files askItemFiles)
// and the platform write (po-item-files saveExpectedFiles, gh/glab). The service is told it is not in a simulation;
// CRAFTORIO_SIMULATION_ONLY stays set, so a provider still refuses any real call.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { commit, git, scratch } = require('../worktree-helpers');
const roadmaps = require('../../domains/roadmap/roadmap');

const QUESTION = /Which files will this change\?/;

/**
 * A repository with src/a.js and src/b.js; a roadmap with #1 (names no file) and #2 (expects src/a.js).
 * `answer()` is the Product Owner's guess (or throws), `save()` the platform write (or throws).
 */
function setup(t, { answer = async () => [], save = async () => 'written', simulated = false, mock = false } = {}) {
  const repo = scratch(t, 'canonical');
  git(repo, 'init', '-q');
  fs.mkdirSync(path.join(repo, 'src'));
  for (const f of ['src/a.js', 'src/b.js']) commit(repo, f, `${f}\n`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roadmap-files-698-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const issue = (number, body) => ({ number, title: `Issue ${number}`, url: `https://github.com/o/r/issues/${number}`, body, pullRequests: [] });
  const issues = [issue(1, 'The roadmap card looks dull.\n\n## Why\n\nNobody reads it.\n'), issue(2, '## Expected files\n\n- `src/a.js`\n')];
  roadmaps.saveStages(dir, 'proj', [{ items: issues.map((i) => ({ workflow: 'feature.yaml', number: i.number, mock, inputs: { mode: 'local' } })) }], { issues });

  const simulation = require('../../engine/simulation');
  const po = require('../../domains/po/po-item-files');
  const real = { simulationOnly: simulation.simulationOnly, askItemFiles: po.askItemFiles, saveExpectedFiles: po.saveExpectedFiles };
  t.after(() => Object.assign(simulation, { simulationOnly: real.simulationOnly }) && Object.assign(po, { askItemFiles: real.askItemFiles, saveExpectedFiles: real.saveExpectedFiles }));
  simulation.simulationOnly = () => simulated;
  const asked = [];
  const saved = [];
  po.askItemFiles = async ({ issues: of }) => { asked.push(of.map((i) => i.number)); return answer(); };
  po.saveExpectedFiles = async ({ issue: target, files }) => { saved.push({ number: target.number, files: files.map((f) => f.path) }); return save(); };

  let redispatched = 0;
  const build = () => require('../../service/roadmap-files')({ ws: { backlog: dir }, productOwnerAgentOptions: () => ({}) }, {
    readProject: () => ({ folder: repo }),
    runEvents: () => [],
    redispatch: () => { redispatched += 1; },
  });
  const mapOf = (number) => roadmaps.readRoadmap(dir, 'proj').stages[0].items.find((x) => x.number === number).fileMap;
  // the question runs in the background: wait until it has been answered and the roadmap dispatched again
  const answered = async (n) => {
    for (let i = 0; i < 200 && redispatched < n; i++) await new Promise((r) => setImmediate(r));
    assert.equal(redispatched, n, `${n} answers`);
  };
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  return { asked, saved, build, mapOf, answered, settle };
}

const guess = (...paths) => async () => paths.map((p) => ({ path: p.replace(/ \(new\)$/, ''), isNew: / \(new\)$/.test(p) }));

test('#698 an item that names no file is asked once; the paths on the base or new become its files and are written into its issue', async (t) => {
  const s = setup(t, { answer: guess('src/b.js', 'src/ghost.js', 'src/new.js (new)') });
  const files = s.build();
  await files.checkRoadmap('proj', () => null);
  assert.match(String(s.mapOf(1).question?.text), QUESTION, 'the stored map carries the question before the answer');
  await s.answered(1);
  await files.checkRoadmap('proj', () => null);
  await files.checkRoadmap('proj', () => null);
  const map = s.mapOf(1);
  assert.deepEqual([s.asked, map.files, map.question?.answer], [[[1]], ['src/b.js', 'src/new.js'], ['src/b.js', 'src/new.js']]);
  assert.deepEqual(s.saved, [{ number: 1, files: ['src/b.js', 'src/new.js'] }]);
  assert.equal(s.mapOf(2).question, undefined, 'an item that names its files is never asked');
});

test('#698 a write into the issue that fails keeps the Product Owner\'s answer in the item\'s map', async (t) => {
  const s = setup(t, { answer: guess('src/b.js'), save: async () => { throw new Error('no network'); } });
  const files = s.build();
  await files.checkRoadmap('proj', () => null);
  await s.answered(1);
  await files.checkRoadmap('proj', () => null);
  assert.deepEqual([s.saved.length, s.mapOf(1).files, s.mapOf(1).question?.answer], [1, ['src/b.js'], ['src/b.js']]);
});

test('#698 a question that gets no answer stores none, is not asked again by the same service, and is asked again after a restart', async (t) => {
  const s = setup(t, { answer: async () => { throw new Error('over the budget'); } });
  const first = s.build();
  await first.checkRoadmap('proj', () => null);
  await s.answered(1);
  await first.checkRoadmap('proj', () => null);
  await s.settle();
  assert.deepEqual([s.asked.length, s.saved.length, s.mapOf(1).question?.answer, s.mapOf(1).files], [1, 0, undefined, []]);
  await s.build().checkRoadmap('proj', () => null); // a new service: nothing in memory
  await s.answered(2);
  assert.equal(s.asked.length, 2);
});

test('#698 an answer stored in the item\'s map is used again after a restart, with no new question', async (t) => {
  const s = setup(t, { answer: guess('src/b.js') });
  const first = s.build();
  await first.checkRoadmap('proj', () => null);
  await s.answered(1);
  await first.checkRoadmap('proj', () => null);
  const kept = s.mapOf(1);
  await s.build().checkRoadmap('proj', () => null);
  await s.settle();
  assert.deepEqual([s.asked.length, s.mapOf(1)], [1, kept]);
  assert.deepEqual(kept.question?.answer, ['src/b.js']);
});

test('#698 in a simulation, or for a simulated item, nobody is asked and the item keeps its question with no answer', async (t) => {
  for (const options of [{ simulated: true }, { mock: true }]) {
    const s = setup(t, { answer: guess('src/b.js'), ...options });
    await s.build().checkRoadmap('proj', () => null);
    await s.settle();
    const map = s.mapOf(1);
    assert.deepEqual([s.asked.length, s.saved.length, map?.question?.answer, map?.files ?? []], [0, 0, undefined, []], JSON.stringify(options));
  }
});
