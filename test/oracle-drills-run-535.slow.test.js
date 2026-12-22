// #535: the Oracle drills from their command line (node scripts/oracle-drills.js), each in a process of its own: whole
// drills with the simulated Oracle (no model), woken by the runs' own events or asked the scenario's question, their
// report, and the command lines refused before anything starts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'oracle-drills.js');

// The harness run with a "real" workspace of the test's own → { code, stdout, stderr }
function harness(root, args) {
  const env = { ...process.env, CRAFTORIO_SIMULATION_ONLY: '1', CRAFTORIO_WORKSPACE: path.join(root, 'real') };
  const res = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8', timeout: 240e3, windowsHide: true });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-drills-run-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.mkdirSync(path.join(root, 'real'));
  fs.writeFileSync(path.join(root, 'real', 'keep.txt'), 'the owner\'s');
  return { root, drills: path.join(root, 'drills') };
}

test('#535 the runs\' events or the question wake the simulated Oracle, and one report keeps every score', (t) => {
  const { root, drills } = setup(t);
  const byEvent = ['D1', 'D2', 'D7', 'D12'];
  const { code, stderr } = harness(root, ['--simulated', '--dir', drills, '--only', [...byEvent, 'D8'].join(',')]);
  assert.equal(code, 0, stderr);

  const reports = path.join(drills, 'workspace', 'drills', 'reports');
  const files = fs.readdirSync(reports);
  assert.equal(files.length, 1);
  const report = fs.readFileSync(path.join(reports, files[0]), 'utf8');
  assert.match(report, /Mode: shadow\..* Cost: US\$ 0\.00/);
  assert.match(report, /no model was called/);
  assert.deepEqual(report.match(/^\| D\d+ /gm).map((row) => row.slice(2).trim()), ['D1', 'D2', 'D7', 'D8', 'D12']);
  assert.doesNotMatch(report, /not run/);

  // what the Oracle said, per drill
  const said = Object.fromEntries(report.split(/^\*\*(?=D\d+\*\*)/m).slice(1).map((part) => [part.slice(0, part.indexOf('*')), part]));
  for (const id of byEvent) assert.match(said[id] || '', /Woken by [1-9]\d* run event/, id);
  assert.match(said.D8 || '', /Simulated Oracle/);
  assert.doesNotMatch(said.D8, /Woken by/);

  assert.deepEqual(fs.readdirSync(path.join(root, 'real')), ['keep.txt']);
});

test('#535 an unknown drill is refused, naming the known ones, before the folder is made', (t) => {
  const { root, drills } = setup(t);
  const { code, stderr } = harness(root, ['--simulated', '--dir', drills, '--only', 'D1,D99']);
  assert.equal(code, 1);
  assert.match(stderr, /Unknown drill: D99\..*D12/);
  assert.equal(fs.existsSync(drills), false);
});

test('#535 a folder inside the real workspace, or with somebody else\'s files, is refused and left as it was', (t) => {
  const { root } = setup(t);
  const inReal = harness(root, ['--simulated', '--dir', path.join(root, 'real', 'drills')]);
  assert.equal(inReal.code, 1);
  assert.match(inReal.stderr, /real workspace/);

  const other = path.join(root, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'notes.txt'), 'mine');
  const taken = harness(root, ['--simulated', '--dir', other]);
  assert.equal(taken.code, 1);
  assert.match(taken.stderr, /not empty/);

  assert.deepEqual(fs.readdirSync(path.join(root, 'real')), ['keep.txt']);
  assert.deepEqual(fs.readdirSync(other), ['notes.txt']);
});
