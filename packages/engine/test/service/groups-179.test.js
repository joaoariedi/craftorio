// #179 (split run and service by feature): the service's feature groups (packages/engine/service/groups.js) and the
// partial composition createService({ groups }) builds from them (packages/engine/service/index.js). A partial
// composition loads the named groups and the ones they declare; the whole one (no `groups`) every area and channel.
// A call from one group into another it does not declare is an optional call (`ctx.x?.()`): the last test checks
// that the whole composition answers each of them, so none is a call into nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createService } = require('../../service');
const { servedFronts, serviceFiles } = require('../../service/fronts');
const { checkGroups, groupClosure, groupFiles, GROUPS } = require('../../service/groups');
const { loadChannels } = require('../../service/manifest');
const { setupWorkspace } = require('../../domains/workspace/workspace');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';

const ENGINE_DIR = path.join(__dirname, '..', '..');
const SERVICE_DIR = path.join(ENGINE_DIR, 'service');
const host = () => ({ appVersion: '0.0.0', isPackaged: false, trashItem: async () => {} });

// a partial service of `groups` with no front, on a fresh workspace; shut down and removed after the test
function partial(t, groups) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'service-groups-'));
  const service = createService({ host: host(), fronts: [], groups });
  t.after(() => {
    service.shutdown();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  service.setWorkspace(setupWorkspace(dir, { persist: false }));
  return { service, dir };
}

test('#179 the groups cover service/areas and service/channels exactly', () => {
  assert.deepEqual(checkGroups(), []);
});

test('#179 checkGroups lists a file in no group and a group name that is no file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'service-groups-check-'));
  try {
    for (const sub of ['areas', 'channels']) {
      fs.mkdirSync(path.join(dir, sub));
      for (const name of GROUPS.workspace[sub].concat(GROUPS.runs[sub], GROUPS.backlog[sub], GROUPS.projects[sub])) {
        fs.writeFileSync(path.join(dir, sub, `${name}.js`), '');
      }
    }
    fs.writeFileSync(path.join(dir, 'areas', 'stray.js'), '');
    fs.rmSync(path.join(dir, 'channels', 'voice.js'));
    assert.deepEqual(checkGroups(dir), [
      'service/areas/stray.js is in no group',
      'the group workspace lists service/channels/voice.js, which does not exist',
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('#179 a group loads the groups it declares, transitively, in the groups\' order', () => {
  assert.deepEqual(groupClosure(['workspace']), ['workspace']);
  assert.deepEqual(groupClosure(['runs']), ['workspace', 'runs']);
  assert.deepEqual(groupClosure(['backlog']), ['workspace', 'runs', 'backlog', 'projects']);
  assert.deepEqual(groupClosure(['projects']), ['workspace', 'runs', 'backlog', 'projects']);
  assert.equal(groupFiles(null), null, 'no groups: the whole composition');
  assert.equal(groupFiles(undefined), null);
});

test('#179 groupFiles names the area and channel files of the closure', () => {
  const ws = groupFiles(['workspace']);
  assert.deepEqual(ws.groups, ['workspace']);
  assert.deepEqual([...ws.areas].sort(), ['cli-setup.js', 'engine-load.js', 'engine-stalls.js', 'findings.js', 'index-db.js', 'interface-language.js', 'notifications.js', 'settings.js', 'workspace.js']);
  assert.deepEqual([...ws.channels].sort(), ['agents.js', 'cli-setup.js', 'findings.js', 'notify.js', 'pasted-images.js', 'skills.js', 'storage.js', 'voice.js']);
  const runs = groupFiles(['runs']);
  assert.deepEqual(runs.groups, ['workspace', 'runs']);
  assert.equal(runs.areas.size, new Set([...GROUPS.workspace.areas, ...GROUPS.runs.areas]).size, 'the closure\'s areas, derived from the groups (#661)');
  assert.equal(runs.channels.size, new Set([...GROUPS.workspace.channels, ...GROUPS.runs.channels]).size, 'the closure\'s channels, derived from the groups (#661)');
  assert.equal(runs.areas.has('runs.js'), true);
  assert.equal(runs.areas.has('settings.js'), true, 'runs declares workspace');
  assert.equal(runs.areas.has('backlog.js'), false, 'backlog is only an optional call of runs');
  assert.equal(runs.channels.has('backlog.js'), false);
});

test('#179 an unknown group or a groups value that is no list of names is refused', () => {
  assert.throws(() => groupFiles(['nope']), { message: 'No service group "nope" (groups: workspace, runs, backlog, projects).' });
  assert.throws(() => createService({ host: host(), fronts: [], groups: ['runs', 'nope'] }), { message: /^No service group "nope"/ });
  assert.throws(() => groupFiles('runs'), { message: 'The service groups must be a list of group names.' });
  assert.throws(() => groupFiles([1]), { message: 'The service groups must be a list of group names.' });
});

test('#179 a partial composition is refused while a group lists a file that does not exist', () => {
  GROUPS.workspace.areas.push('no-such-area-179');
  try {
    assert.throws(() => groupFiles(['workspace']), (err) => {
      assert.match(err.message, /^The service groups do not match service\/areas and service\/channels/);
      assert.match(err.message, /the group workspace lists service\/areas\/no-such-area-179\.js, which does not exist/);
      return true;
    });
    assert.throws(() => createService({ host: host(), fronts: [], groups: ['runs'] }), { message: /no-such-area-179/ });
    assert.equal(groupFiles(null), null, 'the whole composition does not check the groups');
  } finally {
    GROUPS.workspace.areas.pop();
  }
  assert.deepEqual(checkGroups(), []);
});

test('#179 the workspace group alone opens a workspace, serves only its channels and shuts down', async (t) => {
  const { service, dir } = partial(t, ['workspace']);
  assert.deepEqual(service.fronts, []);
  assert.equal(service.workspace().root, dir);
  assert.equal(Array.isArray(await service.api['skills:list']()), true);
  assert.equal('runs:active' in service.api, false, 'no runs channel');
  assert.equal('backlog:watching' in service.api, false, 'no backlog channel');
  const full = createService({ host: host(), fronts: [] });
  try {
    const kernel = Object.keys(full.api);
    const own = Object.keys(service.api);
    assert.equal(own.length > 0 && own.length < kernel.length, true);
    assert.deepEqual(own.filter((c) => !kernel.includes(c)), [], 'every channel is one of the kernel\'s');
  } finally {
    full.shutdown();
  }
});

test('#179 the runs group serves the runs and workspace channels, not backlog\'s, and shuts down', async (t) => {
  const { service } = partial(t, ['runs']);
  assert.deepEqual(await service.api['runs:active'](), []);
  assert.equal(Array.isArray(await service.api['skills:list']()), true, 'runs declares workspace');
  assert.equal('backlog:watching' in service.api, false);
  assert.equal(service.isRunning(), false);
  const ws = partial(t, ['workspace']).service;
  const wsChannels = Object.keys(ws.api);
  assert.deepEqual(wsChannels.filter((c) => !(c in service.api)), [], 'every workspace channel is served');
  assert.equal(Object.keys(service.api).length > wsChannels.length, true);
});

// the optional calls `ctx.name?.(` of the service and the fronts' engine code, comments left out
function optionalHooks() {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) files.push(p);
    }
  };
  walk(SERVICE_DIR);
  walk(path.join(ENGINE_DIR, 'fronts'));
  const names = new Map();
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    for (const m of src.matchAll(/\bctx\.(\w+)\?\.\(/g)) {
      if (!names.has(m[1])) names.set(m[1], path.relative(ENGINE_DIR, file).split(path.sep).join('/'));
    }
  }
  return names;
}

// the names the whole composition defines on ctx: its areas' helpers, as createService's loadAreas defines them,
// then what its channel files set on ctx (e.g. ctx.discoveryIssueCards in fronts/plan/channels/discovery.js)
function wholeCompositionHelpers() {
  const ctx = { host: host(), events: new EventEmitter(), code: null, BUNDLED_SKILLS_DIR: null, fronts: [] };
  const served = servedFronts(null);
  ctx.fronts = served.map((f) => f.id);
  for (const { file } of serviceFiles(path.join(SERVICE_DIR, 'areas'), served, 'areas')) {
    Object.defineProperties(ctx, Object.getOwnPropertyDescriptors(require(file)(ctx)));
  }
  loadChannels(ctx, served);
  return new Set(Object.keys(ctx));
}

test('#179 every optional ctx call between groups has an area that answers it in the whole composition', () => {
  const hooks = optionalHooks();
  assert.equal(hooks.has('dispatchRoadmaps'), true, 'budget.js and runs.js call it optionally');
  assert.equal(hooks.size > 30, true);
  const defined = wholeCompositionHelpers();
  const missing = [...hooks].filter(([name]) => !defined.has(name)).map(([name, file]) => `${name} (${file})`);
  assert.deepEqual(missing, []);
});
