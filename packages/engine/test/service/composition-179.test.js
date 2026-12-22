// #179 (split run and service by feature): pins what the service's compositions serve today, so moving
// the areas and channels into feature groups keeps it. composition-179.json was written from the
// unchanged code (main of refactor/modules): the channels and notifications of the kernel alone
// (`fronts: []`), the ones each front adds on top of it, and the public keys of the built service.
// The lists are names only: the contract hash (one-front-composition-590.test.js) pins their params
// and schemas. A channel added, moved to a front or removed on purpose updates the JSON.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createService } = require('../../service');
const { installedFronts } = require('../../service/fronts');
const { makeService } = require('./helpers');
const PIN = require('./composition-179.json');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';

// a service on no workspace, as scripts/contract.js builds it: its lists, then shut down
function served(fronts) {
  const service = createService({ host: { appVersion: '0.0.0', isPackaged: false }, fronts });
  try {
    return {
      fronts: service.fronts.slice(),
      api: Object.keys(service.api).sort(),
      notifications: Object.keys(service.notifications).sort(),
      keys: Object.keys(service).sort(),
      monitorNull: service.monitorWebhook === null,
      mockupNull: service.mockupLiveLink === null,
    };
  } finally {
    service.shutdown();
  }
}

const without = (list, other) => list.filter((x) => !other.includes(x));

test('#179 the installed fronts are ai, analyser, build and plan', () => {
  assert.deepEqual(installedFronts().map((f) => f.id), PIN.ids);
});

test('#179 the kernel alone (fronts: []) serves the pinned channels and notifications', () => {
  const kernel = served([]);
  assert.deepEqual(kernel.fronts, []);
  assert.equal(kernel.api.length, PIN.kernel.api.length, 'the count follows the pinned list, not a literal (#661)');
  assert.deepEqual(kernel.api, PIN.kernel.api);
  assert.deepEqual(kernel.notifications, PIN.kernel.notifications);
  assert.equal(kernel.monitorNull, true, 'no ai front: no Monitor webhook');
  assert.equal(kernel.mockupNull, true, 'no plan front: no mockup live link');
});

for (const id of PIN.ids) {
  test(`#179 the ${id} front alone adds its pinned channels to the kernel's`, () => {
    const kernel = served([]);
    const one = served([id]);
    assert.deepEqual(one.fronts, [id]);
    assert.deepEqual(without(kernel.api, one.api), [], 'every kernel channel is still served');
    assert.deepEqual(without(one.api, kernel.api), PIN.fronts[id].api);
    assert.deepEqual(without(one.notifications, kernel.notifications), PIN.fronts[id].notifications);
    assert.equal(one.monitorNull, PIN.fronts[id].monitorNull);
    assert.equal(one.mockupNull, PIN.fronts[id].mockupNull);
  });
}

test('#179 the full composition is the kernel plus every front, the fronts disjoint', () => {
  const full = served(null);
  assert.deepEqual(full.fronts, PIN.ids);
  const expected = [...PIN.kernel.api, ...PIN.ids.flatMap((id) => PIN.fronts[id].api)].sort();
  assert.equal(new Set(expected).size, expected.length, 'no channel is in two groups');
  assert.equal(full.api.length, expected.length, 'the count follows the sets, not a literal (#661)');
  assert.deepEqual(full.api, expected);
  assert.equal(full.notifications.length, PIN.fullNotifCount);
  assert.equal(full.monitorNull, false);
  assert.equal(full.mockupNull, false);
});

test('#179 the built service exposes the same public members', () => {
  const full = served(null);
  assert.deepEqual(full.keys, PIN.keys);
  assert.deepEqual(served([]).keys, PIN.keys, 'a partial composition has the same shape');
});

test('#179 a kernel-only service on a workspace answers the kernel channels and knows no front channel', async (t) => {
  const { service, api } = makeService(t, { fronts: [] });
  assert.deepEqual(service.fronts, []);
  assert.deepEqual(await api['runs:active'](), []);
  assert.deepEqual(await api['projects:list'](), []);
  for (const id of PIN.ids) {
    assert.deepEqual(PIN.fronts[id].api.filter((c) => api[c]), [], `none of ${id}'s channels`);
  }
});
