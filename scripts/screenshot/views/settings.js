// Screenshot seed of Settings (--view settings): its tabs, and two entries of the dependency cache
// (demoDepsCache, #198: a size and Clear enabled; the E2E suite seeds them too) and two toolchain
// folders of the Rust build cache (demoBuildCache, #200).
// --mode sets the machine profile of Execution › Concurrent runs (#367): machine-auto (the default:
// concurrent runs off, this machine's values), machine-manual (the owner's 3 runs, 2 workers),
// machine-unknown (the threads cannot be read: today's defaults), machine-suggestion (auto, on, and
// the memory guard held or stopped runs on 3 days of the last 7: the suggestion and its Apply),
// workspace-refused (#106: Change… picked a folder with another project's files, the refusal shown).
// accounts-v2 (#919, with --tab agents): Agents and accounts, Accounts v2 on, an account in each state, the use of the
// day and every kind of figure (official, estimate, unknown); a row expands (#922) with --click
// "[data-testid=accounts-v2-usage-toggle][data-account-id=personal]": personal has several models in both windows, grok
// unknown ones, old-import an outdated reading with an estimate; of the API accounts (#923), codex-api is prepaid with several
// models today, claude-product postpaid with three caps, claude-lab has an unknown balance, claude-trial incomplete spending
// and claude-company reached its cap; accounts-v2-waiting: the same with a run in progress and
// the next queued one waiting (scripts/screenshot/channels.js demoAccountsWaiting); accounts-v2-empty: no account;
// accounts-v2-error: a damaged accounts file; accounts-v2-add (#920): accounts-v2 with API offered too (channels.js
// demoAccountsAdd) and simulation-only on, so Sign in opens a simulated terminal and never a real CLI.
// accounts-v2-distribution (#924): accounts-v2 with no account in exclusive use, which would refuse every change of the
// Distribution tab: --click "#agents-tab-distribution"; the limits of a prepaid account: --click
// "[data-testid=accounts-v2-dist-limits][data-account-id=codex-api]", of a postpaid one: data-account-id=claude-product.
// accounts-v2-next-<state> (#925): the next run's card of that tab, with the two accounts of the Smart example (Personal 38% of
// the week, Work 70% and renewing in 15 minutes) and both strategies' flags on: priority, alternating and smart (the strategy in
// force), missing (Smart, and Claude night has no reading), wait (every Claude account at its limit) and failed (no forecast);
// the forecasts are only in the answers (channels.js demoNextRun).
// accounts-v2-exclusive-<state> (#927, #928): menu (Work's ⋯ menu), dialog (its start dialog), api (Codex API's, with the
// charges box), until (Work in exclusive use for 3 more hours, first in the list, Smart suspended) and distribution (the
// same with no end, on the read-only Distribution tab). accounts-v2-more and accounts-v2-narrow-menu (#929, with --size
// 1100x800 --oracle conversation): the Oracle open beside the page, then the More menu or Work's ⋯ menu on its stacked card.
// experimental-<state> (#931, Advanced opened by the mode itself): off (a workspace that never saved the flags: the three
// switches off, Alternating and Smart disabled with the reason), on (the three on, the accounts of accounts-v2 with no
// exclusive use) and locked (Accounts v2 on while Claude night is in exclusive use: its switch disabled with the reason).
// #984, with the command's own options: the sidebar collapsed (the compact select) is
// --click "[data-testid=area-menu-toggle]"; the search is --fill "#set-search=language" (a name no setting has: no match).
// --stable <state> (#171): the stable release check, answered by its simulation hook (no git):
// update (a newer release out: the banner with its changelog, About's last check "new version"),
// current (up to date: no banner, About's last check "up to date") or main (a checkout of main: off).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeEvents } = require('../helpers');

// Settings › General › Dependency cache (#198): two complete entries of the demo project (sizes
// recorded in entry.json, as after an install), so the row shows a size and Clear is enabled.
function demoDepsCache(ws, projectId) {
  if (!ws.cache) return; // an app before the cache
  const day = 864e5;
  [['3f9a1c2e7b4d5a6c8e0f1a2b', 412 * 1024 ** 2, 1], ['8c2d4e6f0a1b3c5d7e9f1a2b', 1.3 * 1024 ** 3, 6]].forEach(([key, bytes, daysAgo]) => {
    const entry = path.join(ws.cache, 'deps', projectId, key);
    fs.mkdirSync(path.join(entry, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(entry, 'node_modules', '.package-lock.json'), '{}');
    const at = new Date(Date.now() - daysAgo * day).toISOString();
    fs.writeFileSync(path.join(entry, 'entry.json'), JSON.stringify({ key, lockfile: 'package-lock.json', manager: 'npm', sentinel: '.package-lock.json', bytes, created_at: at, last_used: at }));
  });
}

// Settings › General › Rust build cache (#200): two toolchain folders of the demo project, each with
// a slot holding a small artefact (a few MB, real bytes on every file system), so the row shows a size
// and Clear
function demoBuildCache(ws, projectId) {
  if (!ws.cache) return;
  [['1.83.0-x86_64-pc-windows-msvc', 6 * 1024 ** 2], ['1.82.0-x86_64-pc-windows-msvc', 3 * 1024 ** 2]].forEach(([toolchain, bytes]) => {
    const slot = path.join(ws.cache, 'cargo', projectId, toolchain, 'slot-0', 'debug');
    fs.mkdirSync(slot, { recursive: true });
    fs.writeFileSync(path.join(slot, 'libdemo.rlib'), Buffer.alloc(bytes));
  });
}

// the memory guard's events (#276) of three runs on three days of the last week, in the index the suggestion reads (#1033)
function demoMemoryGuard(ws) {
  const { openStore } = require('@craftorio/engine/domains/workspace/store');
  const at = (days, hour) => new Date(Date.now() - days * 864e5 - hour * 36e5).toISOString();
  const runs = [
    ['20261007-221402-a1b2c3d4', [{ type: 'memory.hold', ts: at(5, 2), step_id: 'suite', free_bytes: 2.1 * 1024 ** 3 }]],
    ['20261009-031155-e5f6a7b8', [{ type: 'process.killed', ts: at(3, 4), step_id: 'develop', pid: 4242, bytes: 9.4 * 1024 ** 3 }]],
    ['20261011-235930-c9d0e1f2', [{ type: 'memory.hold', ts: at(1, 1), step_id: 'suite' }, { type: 'process.killed', ts: at(1, 0), step_id: 'suite', pid: 5151 }]],
  ];
  const store = openStore(ws);
  for (const [id, events] of runs) {
    writeEvents(path.join(ws.runs, id), id, events);
    for (const e of events) store.putGuardEvent(id, e);
  }
  store.close();
}

// --stable (#171): the release check's simulation hook (engine/simulation.js e2eReleaseCheck), set
// before the app loads; the version is a minor above the app's own (Electron's when run as a script),
// and the last check is recorded so About shows it however soon the window opens
function demoStableRelease(ws, workspace, state) {
  let current = '1.2.0';
  try { current = require('electron').app?.getVersion() || current; } catch { /* plain Node: the seed tests */ }
  const [major, minor] = current.split('.').map((n) => Number(n) || 0);
  const version = state === 'update' ? `${major}.${minor + 1}.0` : current;
  const changelog = [
    '### Minor changes',
    '- The app tells a stable install when a new release is out, with Update now and Later',
    '- Settings › About: the release check on/off and the last check',
    '### Patch changes',
    '- The Security tab follows a scan the service started',
  ].join('\n');
  process.env.CRAFTORIO_E2E_RELEASE_CHECK = JSON.stringify({ branch: state === 'main' ? 'main' : 'stable', version, changelog });
  if (state === 'main') return;
  const lastCheck = { at: Date.now() - 5 * 60e3, status: state, version: state === 'update' ? version : null };
  workspace.writeSettings(ws, { releaseCheck: { lastCheck } });
}

const HOUR = 36e5;
// the owner's prices (US$ per million tokens) of the models of Codex API, whose CLI reports no cost (#923)
const CODEX_PRICES = { 'gpt-5.5': { input: 2, output: 10 }, 'gpt-5.5-mini': { input: 0.4, output: 2 } };
// The accounts of --mode accounts-v2 (#919), in the order of registration: the account, its limits, what the app
// learned of it and its calls { tokens, usd, hours (from now; just now when left out), model (the provider's name when left out) }
function demoAccounts(now) {
  const at = (hours) => new Date(now + hours * HOUR).toISOString();
  const reading = (usedPercent, hours) => ({ reading: { usedPercent, readAt: at(-0.2), end: at(hours), noLimit: false } });
  const noLimit = { reading: { usedPercent: null, readAt: at(-0.2), end: null, noLimit: true } };
  const windows = (fiveHour, weekly) => ({ windows: { 'five-hour': fiveHour, weekly } });
  const balance = (usd) => ({ balance: { usd, updatedAt: at(-2) } });
  const signedIn = { state: 'signed-in', at: at(-1) };
  // #922: the 5 hours of Personal began 2.7 hours ago, its week 88
  const severalModels = [
    { hours: -60, model: 'claude-opus-5-5', tokens: 1640000 },
    { hours: -30, model: 'claude-sonnet-5-5', tokens: 910000 },
    { hours: -26, model: 'claude-haiku-5-5-20261001-batch-preview', tokens: 130000 },
    { hours: -2, model: 'claude-sonnet-5-5', tokens: 298000 },
    { hours: -1, model: 'claude-opus-5-5', tokens: 122000 },
  ];
  // #923: no cost reported, so the dollars are calculated; then costs as reported, and a call whose cost is not known
  const codexToday = [{ model: 'gpt-5.5', tokens: 640000 }, { model: 'gpt-5.5-mini', tokens: 210000 }];
  const productCalls = [
    { hours: -30, model: 'claude-opus-5-5', tokens: 1300000, usd: 60.1 },
    { model: 'claude-opus-5-5', tokens: 460000, usd: 21.4 },
    { model: 'claude-sonnet-5-5', tokens: 310000, usd: 9.8 },
    { model: 'claude-haiku-5-5-20261001-batch-preview', tokens: 130000, usd: 1.5 },
  ];
  const partlyKnown = [{ model: 'claude-sonnet-5-5', tokens: 380000, usd: 12.4 }, { model: 'claude-preview', tokens: 90000 }];
  // a week that renewed 20 hours ago, after a limit that was reached: the next one is an estimate
  const outdatedWeek = { reading: { usedPercent: 82, readAt: at(-50), end: at(-20), noLimit: false }, reference: { end: at(-20), tokens: 900000, unreported: 0 } };
  return [
    { name: 'Personal', provider: 'claude', learned: windows(reading(38, 2.3), reading(61, 80)), calls: severalModels },
    { name: 'Codex team', provider: 'codex', paused: true, learned: windows(reading(72, 1.1), noLimit) },
    { name: 'Work', provider: 'claude', learned: { ...windows(reading(100, 1.6), reading(84, 30)), blockedUntil: at(1.6) } },
    { name: 'Projects of the whole consulting team, second subscription', provider: 'codex', learned: { ...windows(reading(12, 3), reading(20, 120)), signIn: { state: 'sign-in-again', at: at(-1) } } },
    { name: 'Codex API', provider: 'codex', type: 'api', limits: { minBalanceUsd: 5 }, learned: balance(47.8), calls: codexToday },
    { name: 'Claude API', provider: 'claude', type: 'api', limits: { minBalanceUsd: 10 }, learned: balance(9.4) },
    { name: 'Claude company', provider: 'claude', type: 'api', limits: { dailyUsd: 30, monthlyUsd: 500 }, calls: [{ tokens: 2100000, usd: 31.2, model: 'claude-opus-5-5' }] },
    { name: 'Claude product', provider: 'claude', type: 'api', limits: { dailyUsd: 100, weeklyUsd: 300, monthlyUsd: 1200 }, calls: productCalls },
    { name: 'Claude lab', provider: 'claude', type: 'api', limits: { minBalanceUsd: 10 } },
    { name: 'Claude trial', provider: 'claude', type: 'api', limits: { dailyUsd: 40 }, calls: partlyKnown },
    { name: 'Grok', provider: 'grok', calls: [{ tokens: 8300 }] },
    { name: 'Grok reserve', provider: 'grok', learned: { signIn: { state: 'unavailable', at: at(-0.1) } } },
    { name: 'Claude night', provider: 'claude', learned: windows(reading(4, 4.2), reading(33, 100)), exclusive: true },
    { name: 'Old import', provider: 'codex', type: null, learned: { windows: { weekly: outdatedWeek } }, calls: [{ hours: -18, model: 'gpt-5.5', tokens: 300000 }] },
  ].map((a) => ({ type: 'subscription', ...a, id: a.name.toLowerCase().replace(/\W+/g, '-'), learned: { signIn: signedIn, ...a.learned } }));
}

// The accounts of --mode accounts-v2-next-<state> (#925), in priority order: demoAccounts' with the use the forecast speaks of
function nextRunAccounts(now, state) {
  const at = (hours) => new Date(now + hours * HOUR).toISOString();
  const reading = (usedPercent, hours) => ({ reading: { usedPercent, readAt: at(-0.2), end: at(hours), noLimit: false } });
  const fiveHour = (usedPercent, hours) => (state === 'wait' ? reading(100, 1.6) : reading(usedPercent, hours));
  const windows = {
    personal: { 'five-hour': fiveHour(38, 2.3), weekly: reading(38, 3 + 1 / 6) },
    work: { 'five-hour': fiveHour(60, 3.6), weekly: reading(70, 0.25) },
    'claude-night': {},
  };
  const shown = ['personal', 'work', 'codex-api', 'claude-product', ...(state === 'missing' ? ['claude-night'] : [])];
  return demoAccounts(now).filter((a) => shown.includes(a.id))
    .map((a) => (windows[a.id] ? { ...a, exclusive: false, learned: { signIn: a.learned.signIn, windows: windows[a.id] } } : a));
}

// The accounts of --mode accounts-v2-exclusive-until|distribution (#928): demoAccounts' with Work first and in exclusive use
function exclusiveAccounts(now) {
  const at = (hours) => new Date(now + hours * HOUR).toISOString();
  const reading = (usedPercent, hours) => ({ reading: { usedPercent, readAt: at(-0.2), end: at(hours), noLimit: false } });
  const accounts = demoAccounts(now).map((a) => (a.id === 'work'
    ? { ...a, exclusive: true, learned: { signIn: a.learned.signIn, windows: { 'five-hour': reading(60, 3.6), weekly: reading(70, 30) } } }
    : { ...a, exclusive: false }));
  return [...accounts.filter((a) => a.exclusive), ...accounts.filter((a) => !a.exclusive)];
}

// the strategy each of them has in force
const NEXT_STRATEGY = { alternating: 'alternating', missing: 'smart', smart: 'smart' };

async function seedAccounts(ws, workspace, mode) {
  const { writeConfig, writeState } = require('@craftorio/engine/domains/accounts/store');
  const { recordCall } = require('@craftorio/engine/domains/accounts/ledger');
  const now = Date.now();
  const next = /^accounts-v2-next-(.+)$/.exec(mode)?.[1];
  // #928, as in the mockups: Work in exclusive use, first in the list, with 60% and 70% of its windows used, and Smart the
  // strategy suspended meanwhile (both strategies' flags on)
  const during = /^accounts-v2-exclusive-(until|distribution)$/.test(mode);
  const all = next ? nextRunAccounts(now, next) : during ? exclusiveAccounts(now) : demoAccounts(now);
  const list = mode === 'accounts-v2-empty' ? [] : all;
  // #927: the menu and the start dialog need no exclusive use yet; #928: -exclusive-until has one with an end
  const starting = /^accounts-v2-(exclusive-(menu|dialog|api)|narrow-menu)$/.test(mode);
  const exclusive = mode === 'accounts-v2-distribution' || starting ? null : list.find((a) => a.exclusive);
  const until = mode === 'accounts-v2-exclusive-until' ? new Date(now + 3 * HOUR).toISOString() : null;
  const config = {
    accounts: list.map(({ id, name, provider, type, paused = false }) => ({ id, name, provider, type, dir: null, paused })),
    order: list.map((a) => a.id),
    ...(next && { strategy: NEXT_STRATEGY[next] ?? 'priority' }),
    ...(during && { strategy: 'smart' }),
    limits: Object.fromEntries(list.filter((a) => a.limits).map((a) => [a.id, a.limits])),
    exclusiveUse: exclusive ? { accountId: exclusive.id, since: new Date(now - HOUR).toISOString(), until } : null,
    importedAt: new Date(now - 72 * HOUR).toISOString(), // before every call, and after the week of Personal began (#922)
  };
  workspace.writeSettings(ws, { accountsV2: true, prices: CODEX_PRICES, ...((next || during) && { accountsAlternating: true, accountsSmart: true }) });
  await writeConfig(ws, config, { revision: 0 });
  await writeState(ws, { accounts: Object.fromEntries(list.map((a) => [a.id, a.learned])) }, { revision: 0 });
  for (const { id, provider, calls = [] } of list) {
    for (const [n, { tokens, usd = null, hours = -1 / 3600, model = provider }] of calls.entries()) {
      const call = { id: `demo-${id}-${n}`, time: new Date(now + hours * HOUR).toISOString(), accountId: id, model };
      await recordCall(ws, { ...call, tokens: { input: tokens, output: 0, cache_read: 0, cache_write: 0 }, usd });
    }
  }
  if (mode === 'accounts-v2-error') fs.writeFileSync(path.join(ws.root, 'accounts', 'config.json'), '{ "accounts": [');
}

async function seed({ args, ws, workspace, project }) {
  demoDepsCache(ws, project.id);
  demoBuildCache(ws, project.id);
  if (args.stable) demoStableRelease(ws, workspace, args.stable);
  const cr = { enabled: true, max: 3, perProject: null, countSimulations: false };
  if (args.mode === 'machine-manual') workspace.writeSettings(ws, { concurrentRuns: cr, machineProfile: { mode: 'manual', concurrentRuns: 3, testWorkers: 2 } });
  if (args.mode === 'machine-suggestion') {
    // #129: the suggestion reads the memory guard's history, so the guard is on here
    workspace.writeSettings(ws, { concurrentRuns: cr, machineProfile: { mode: 'auto' }, memoryGuard: { enabled: true, limitPercent: 25, floorPercent: 10 } });
    demoMemoryGuard(ws);
  }
  // this process is the app's main process: a machine whose threads cannot be read
  if (args.mode === 'machine-unknown') { os.availableParallelism = () => 0; os.cpus = () => []; }
  if (args.mode === 'workspace-refused') pickProjectFolder();
  if (args.mode === 'accounts-v2-add') process.env.CRAFTORIO_SIMULATION_ONLY = '1';
  if (args.mode?.startsWith('accounts-v2')) await seedAccounts(ws, workspace, args.mode);
  // #931: -off seeds nothing (the defaults); -on the accounts with no exclusive use, -locked those with Claude night's
  if (args.mode === 'experimental-on') {
    await seedAccounts(ws, workspace, 'accounts-v2-distribution');
    workspace.writeSettings(ws, { accountsAlternating: true, accountsSmart: true });
  }
  if (args.mode === 'experimental-locked') await seedAccounts(ws, workspace, 'accounts-v2');
}

// --mode workspace-refused (#106): General › Workspace folder › Change… picks a folder that holds
// another project's files (a docs-only repository); the native picker is replaced, as in the E2E
// steps, so the click reaches the real check and the General tab shows its refusal.
function pickProjectFolder() {
  const electron = require('electron');
  if (!electron.dialog) return; // plain Node (the seed tests): no picker to replace
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'craftorio-docs-repo-'));
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'README.md'), '# Team handbook\n');
  fs.writeFileSync(path.join(dir, 'docs', 'onboarding.md'), '# Onboarding\n');
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
}

// #984: a section opens from the app's submenu, its only menu
const sectionItem = (tab) => `.nav-item[data-view="settings"][data-tab="${tab}"]`;

// #927: the account whose ⋯ menu (and start dialog) the -exclusive-<state> modes open, as in the mockups
const EXCLUSIVE_ACCOUNT = { 'accounts-v2-exclusive-menu': 'work', 'accounts-v2-exclusive-dialog': 'work', 'accounts-v2-exclusive-api': 'codex-api' };

// The modes that click on the accounts page: with no --tab (the every-view capture test) they open it themselves
const ON_ACCOUNTS = new Set([...Object.keys(EXCLUSIVE_ACCOUNT), 'accounts-v2-exclusive-distribution', 'accounts-v2-more', 'accounts-v2-narrow-menu']);

async function afterOpen({ args, click, pause }) {
  if (args.tab) await click(sectionItem(args.tab));
  else if (ON_ACCOUNTS.has(args.mode)) { await click(sectionItem('agents')); await pause?.(400); }
  else if (args.mode?.startsWith('experimental-')) { await click(sectionItem('advanced')); await pause?.(400); }
  // #927: the menu, then the dialog, opened by the mode itself (the capture keeps no --click of its own)
  const account = EXCLUSIVE_ACCOUNT[args.mode];
  if (account) {
    await click(`[data-testid="accounts-v2-more"][data-account-id="${account}"]`);
    if (args.mode !== 'accounts-v2-exclusive-menu') await click('[data-testid="accounts-v2-menu-exclusive"]');
    await pause?.(800);
  }
  // #929: the More menu of a narrow page (--size 1100x800 --oracle conversation)
  // #928: the Distribution tab, read-only under the banner (the capture keeps no --click of its own)
  if (args.mode === 'accounts-v2-exclusive-distribution') { await click('#agents-tab-distribution'); await pause?.(400); }
  // --oracle only sets the Oracle's demo state: its drawer opens from the header button, as --view oracle does
  if (args.mode === 'accounts-v2-more' || args.mode === 'accounts-v2-narrow-menu') {
    if (args.oracle) { await click('#nav-oracle'); await pause?.(400); }
    // -narrow-menu: the stacked card of Work with its ⋯ menu open (Use only this account, Rename, Remove), as in Exclusiva-menu.png
    await click(args.mode === 'accounts-v2-more' ? '[data-testid="accounts-v2-tab-more"]' : '[data-testid="accounts-v2-more"][data-account-id="work"]');
    await pause?.(400);
  }
  if (args.mode === 'workspace-refused') {
    if (!args.tab) await click(sectionItem('general'));
    await click('#btn-ws-change');
  }
}

module.exports = {
  afterOpen,
  demoBuildCache,
  demoDepsCache,
  modes: [
    'accounts-v2',
    'accounts-v2-add',
    'accounts-v2-distribution',
    'accounts-v2-empty',
    'accounts-v2-error',
    'accounts-v2-exclusive-api',
    'accounts-v2-exclusive-dialog',
    'accounts-v2-exclusive-distribution',
    'accounts-v2-exclusive-menu',
    'accounts-v2-exclusive-until',
    'accounts-v2-more',
    'accounts-v2-narrow-menu',
    'accounts-v2-next-alternating',
    'accounts-v2-next-failed',
    'accounts-v2-next-missing',
    'accounts-v2-next-priority',
    'accounts-v2-next-smart',
    'accounts-v2-next-wait',
    'accounts-v2-waiting',
    'experimental-locked',
    'experimental-off',
    'experimental-on',
    'machine-auto',
    'machine-manual',
    'machine-suggestion',
    'machine-unknown',
    'workspace-refused',
  ],
  options: {
    stable: ['current', 'main', 'update'],
  },
  seed,
  tabs: ['general', 'interface', 'notifications', 'agents', 'execution', 'backlog', 'budget', 'oracle', 'data', 'advanced', 'about'],
};
