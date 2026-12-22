// #910, beyond the acceptance tests (sign-in-terminal.test.js): an account saved with the path of the CLI's default
// folder instead of null is on that folder too, for the macOS rule and for the check that also asks the Keychain.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const accountsArea = require('../../service/areas/accounts');
const { readConfig, readState, writeConfig } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');

async function setup(t, dirOf, { paused = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-in-910-internals-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  writeSettings(ws, { accountsV2: true });
  const account = { id: 'work', name: 'Work', provider: 'claude', type: 'subscription', dir: dirOf(root), paused };
  await writeConfig(ws, /** @type {any} */ ({ accounts: [account], order: ['work'] }), { revision: 0 });
  /** @type {string[]} */
  const asked = [];
  const events = new EventEmitter();
  const area = accountsArea({
    ws,
    events,
    host: { cliHome: root },
    signedInOnDefault: async () => { asked.push('default'); return true; },
    accountStatus: async () => { asked.push('folder'); return { signedIn: true }; },
  });
  return { area, asked, closed: new Promise((resolve) => { events.once('accounts:changed', resolve); }), ws };
}

function onPlatform(t, platform) {
  const own = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(process, 'platform'));
  t.after(() => Object.defineProperty(process, 'platform', own));
  Object.defineProperty(process, 'platform', { ...own, value: platform });
}

test('#910 on macOS a Claude account saved with the default folder\'s own path signs in, checked as the default folder', async (t) => {
  const s = await setup(t, (root) => path.join(root, '.claude'));
  onPlatform(t, 'darwin');
  s.area.accountToSignIn('work').onClose();
  await s.closed;
  assert.deepEqual(s.asked, ['default']);
  assert.equal(readState(s.ws).accounts.work.signIn?.state, 'signed-in');
});

// the Keychain answers for the default folder only: checked as another folder, this account would stay paused on macOS
test('#910 a resume checks an account saved with the default folder\'s own path as the default folder', async (t) => {
  const s = await setup(t, (root) => path.join(root, '.claude'), { paused: true });
  const answer = await s.area.resumeAccount({ revision: readConfig(s.ws).revision, accountId: 'work' });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual(s.asked, ['default']);
  assert.equal(Boolean(readConfig(s.ws).accounts[0].paused), false);
});

test('#910 macOS refuses a Claude sign-in outside the default folder before probing it', async (t) => {
  const s = await setup(t, (root) => path.join(root, 'profiles', 'work'));
  onPlatform(t, 'darwin');
  assert.throws(() => s.area.accountToSignIn('work'), /macOS.*Keychain/i);
  assert.deepEqual(s.asked, []);
});

test('#910 on Linux an account on another folder has that folder checked', async (t) => {
  const s = await setup(t, (root) => path.join(root, 'profiles', 'work'));
  onPlatform(t, 'linux');
  s.area.accountToSignIn('work').onClose();
  await s.closed;
  assert.deepEqual(s.asked, ['folder']);
});
