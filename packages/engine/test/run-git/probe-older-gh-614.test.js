// #614: the wait for a pull request's checks with an older gh (Ubuntu's own package, 2.46): it refuses the field
// baseRefOid, and every read used to fail, so the run woke an agent each minute and kept its run slot (2026-12-11,
// runs of #610 and #616). A fake gh on PATH, as it answers; no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PR = { state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', headRefOid: 'a1', baseRefName: 'main', comments: [], reviews: [], statusCheckRollup: [{ __typename: 'CheckRun', name: 'unit', status: 'IN_PROGRESS', conclusion: '', detailsUrl: '' }] };

// a gh that knows no baseRefOid, and writes each call's arguments
function olderGh(t, { api = true } = {}) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-old-'));
  const log = path.join(bin, 'calls.log');
  fs.writeFileSync(log, '');
  fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env node
const args = process.argv.slice(2);
require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
if (args[0] === 'api') { if (!${api}) { console.error('HTTP 404'); process.exit(1); } console.log(JSON.stringify({ base: { ref: 'main', sha: 'b1' } })); process.exit(0); }
const fields = args[args.indexOf('--json') + 1].split(',');
if (fields.includes('baseRefOid')) { console.error('Unknown JSON field: "baseRefOid"\\nAvailable fields:\\n  baseRefName'); process.exit(1); }
console.log(JSON.stringify(${JSON.stringify(PR)}));
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh.cmd'), '@echo off\r\nnode "%~dp0gh" %*\r\n');
  const before = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  // the engine resolves gh itself: on Windows any gh.exe on PATH wins over this .cmd, and on macOS the login shell's PATH
  // (with Homebrew's real gh) comes first. The fake is what it resolves, on every OS; probes are loaded after this (fresh)
  const providers = require('../../engine/providers');
  const resolve = providers.resolveCommand;
  providers.resolveCommand = (cmd) => (cmd === 'gh' ? { file: path.join(bin, process.platform === 'win32' ? 'gh.cmd' : 'gh'), shell: process.platform === 'win32' } : resolve(cmd));
  t.after(() => { providers.resolveCommand = resolve; process.env.PATH = before; fs.rmSync(bin, { recursive: true, force: true }); });
  return () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
// each test its own module: what a gh refused is remembered per process
function fresh() {
  const file = require.resolve('../../engine/probes');
  delete require.cache[file];
  return require(file);
}
const target = 'https://github.com/acme/shop/pull/9';

test('#614 an older gh: the checks are read, the base comes from the REST API, and the field is asked only once', async (t) => {
  const calls = olderGh(t);
  const { runProbe } = fresh();
  for (let i = 0; i < 2; i++) {
    const r = await runProbe({ probe: 'pr_checks', target, snapshot: true });
    assert.equal(r.state, 'pending', JSON.stringify(r));
    assert.deepEqual(r.snapshot.base, { ref: 'main', head: 'b1' });
  }
  assert.equal(calls().filter((a) => a.join(' ').includes('baseRefOid')).length, 1);
});

test('#614 an older gh and no answer from the REST API: the checks are still read', async (t) => {
  olderGh(t, { api: false });
  const r = await fresh().runProbe({ probe: 'pr_checks', target, snapshot: true });
  assert.equal(r.state, 'pending', JSON.stringify(r));
  assert.deepEqual(r.snapshot.base, { ref: 'main', head: null });
});
