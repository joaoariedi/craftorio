// #667: the off switch of the run resolving its own PR's conflict with the base, read from the project's settings.
// On by default. Acceptance tests, written before the code.
//
// Seams (the interface these tests assume):
//   const { parseManifest } = require('../../domains/project/project-manifest');
//   parseManifest(text) -> { ...as today, resolve_conflicts }   // .craftorio/project.yaml `resolve_conflicts: false`
//     no key -> true; `false` -> false; anything else -> true
//   run.resolveRunSettings(raw) (engine/run/setup.js, #439) -> { ...as today, resolve_conflicts?: false }
//     the start gives the project's value with the inputs; only `false` is kept (absent = on), so a resume keeps it
//     and the PR monitor reads `ctx.resolve_conflicts === false` (pr-monitor-conflict-667.test.js)
const test = require('node:test');
const assert = require('node:assert/strict');

const manifest = () => require('../../domains/project/project-manifest');
const setup = () => require('../../engine/run/setup');

const WORKFLOWS = `version: 1
workflows:
  - name: software-development
    category: team
`;

test('#667 a manifest without resolve_conflicts reads it on', () => {
  assert.equal(manifest().parseManifest(WORKFLOWS).resolve_conflicts, true);
});

test('#667 resolve_conflicts: false in the manifest turns it off', () => {
  assert.equal(manifest().parseManifest(`${WORKFLOWS}resolve_conflicts: false\n`).resolve_conflicts, false);
});

test('#667 a resolve_conflicts value that is not a boolean leaves it on', () => {
  assert.equal(manifest().parseManifest(`${WORKFLOWS}resolve_conflicts: maybe\n`).resolve_conflicts, true);
});

test('#667 the project\'s switch off reaches the run as a run setting (resolve_conflicts false)', () => {
  const { methods } = setup();
  const out = methods.resolveRunSettings.call({}, { resolve_conflicts: false });
  assert.equal(out.resolve_conflicts, false);
});

test('#667 no switch given: the run setting is left out (on by default)', () => {
  const { methods } = setup();
  const out = methods.resolveRunSettings.call({}, {});
  assert.equal('resolve_conflicts' in out, false);
});

// ---- added after the code review (round 1): the project's value and the start's overlay ---------------------------
const fs = require('fs');
const os = require('os');
const path = require('path');

// a project folder whose manifest says `resolve_conflicts: <value>` (null: no key)
function folderWith(t, value) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resolve-conflicts-667-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, '.craftorio'));
  fs.writeFileSync(path.join(folder, '.craftorio', 'project.yaml'), `${WORKFLOWS}${value == null ? '' : `resolve_conflicts: ${value}\n`}`);
  return folder;
}

test('#667 projectResolveConflicts: on when neither the Project Settings nor the manifest say', (t) => {
  assert.deepEqual([manifest().projectResolveConflicts({ folder: folderWith(t, null) }), manifest().projectResolveConflicts({})], [true, true]);
});

test('#667 projectResolveConflicts: the manifest\'s false turns it off', (t) => {
  assert.equal(manifest().projectResolveConflicts({ folder: folderWith(t, false) }), false);
});

test('#667 projectResolveConflicts: the Project Settings\' value wins over the manifest\'s', (t) => {
  const on = manifest().projectResolveConflicts({ resolveConflicts: true, folder: folderWith(t, false) });
  const off = manifest().projectResolveConflicts({ resolveConflicts: false, folder: folderWith(t, null) });
  assert.deepEqual([on, off], [true, false]);
});

const overlay = (project) => {
  const notices = [];
  const out = require('../../service/seed-runs').overlayParams({ project, wf: { inputs: { task: { type: 'string', default: '' } } } }, { file: 'feature.yaml', inputs: {}, typed: {}, detected: {}, computed: [], notices });
  return { out, lines: notices.map((n) => String(n.message)) };
};

test('#667 the start of a run of a project with the switch off gives it resolve_conflicts false and says so', (t) => {
  const { out, lines } = overlay({ id: 'p1', name: 'P', folder: folderWith(t, false) });
  assert.deepEqual([out.resolve_conflicts, lines.some((l) => /conflict/i.test(l))], [false, true]);
});

test('#667 the start of a run of a project with the switch on (the default) adds nothing about conflicts', (t) => {
  const { out, lines } = overlay({ id: 'p1', name: 'P', folder: folderWith(t, null) });
  assert.deepEqual(['resolve_conflicts' in out, lines.some((l) => /conflict/i.test(l))], [false, false]);
});
