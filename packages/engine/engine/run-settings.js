// The WorkflowRun options a run derives from the workspace's Settings (#862), shared by the app's run
// service (packages/engine/service/areas/runs.js) and the CLI (scripts/run.js), so a CLI run follows
// Settings like an app run and a new setting cannot reach only one of them. App-only options (UI
// callbacks, child runs, the PR probe, peer sessions) stay in runs.js.
//
//   runOptionsFromSettings({ settings, ws, mock, activeRuns }) -> { memoryGuard, idleWarnMs, models, fallbacks,
//     accounts, accountCooldownMs, accountsOutFile, accountsV2, accountsWorkspace, language, testWorkers, suiteWorkers,
//     orchestrator, contextGuardRail }
//     activeRuns (#272): () => the real runs active in the engine now (missing: the run is alone)
//   agentOptionsFromSettings(settings) -> { fallbacks, orchestrator }: the ones that decide what an agent runs on, alone
//     (#916: a run that has not started; runOptionsFromSettings also configures the memory guard)
//   configureGuardFromSettings(settings) -> the shared memory guard (#276), or null when turned off
//   turnAccountOptions(ws) -> { accounts, accountCooldownMs, accountsOutFile, timeLabel }: the same accounts for the
//     turns outside a run (#896, turn-account.js), Settings read at the call; timeLabel writes a time in the owner's zone
//
// configureGuardFromSettings configures the process's shared memory guard from settings.memoryGuard
// over DEFAULT_SETTINGS.memoryGuard: always with the full defaults, since configureMemoryGuard merges
// over the previous configuration. runOptionsFromSettings calls it, and the run service before the
// waits for memory of a run start (runs.js applyMemorySettings).

const path = require('path');
const { orchestratorOf } = require('@craftorio/shared/orchestrator-models');
const TimeZone = require('@craftorio/shared/time-zone');
const {
  configureMemoryGuard,
  sharedMemoryGuard,
} = require('./memory-guard');
const {
  DEFAULT_SETTINGS,
  readSettings,
} = require('../domains/workspace/settings');
const {
  readMachine,
  resolveLimits,
  suiteWorkers,
} = require('../domains/machine/machine-profile');

// #262: Settings' providers.<name>.fallbacks as the WorkflowRun `fallbacks` option ({ <provider>: [entries] })
const settingsFallbacks = (settings) => Object.fromEntries(Object.entries(settings.providers || {})
  .filter(([, p]) => Array.isArray(p?.fallbacks) && p.fallbacks.length)
  .map(([name, p]) => [name, p.fallbacks.map(String)]));

const agentOptionsFromSettings = (settings) => ({
  fallbacks: settingsFallbacks(settings),
  // #97: the orchestrator AI chosen in the Setup, read once at the start (a change reaches the next run)
  orchestrator: orchestratorOf(settings.orchestratorProvider),
});

// #312: Settings' providers.<name>.accounts (those with a folder) as the WorkflowRun `accounts` option
const settingsAccounts = (settings) => Object.fromEntries(Object.entries(settings.providers || {})
  .map(([name, p]) => [name, (Array.isArray(p?.accounts) ? p.accounts : []).filter((a) => a?.name && a?.dir)])
  .filter(([, list]) => list.length));
// #312: Settings' accountCooldownMinutes (60 by default) as the WorkflowRun `accountCooldownMs` option
const settingsAccountCooldownMs = (settings) => (settings.accountCooldownMinutes ?? 60) * 60e3;
const accountOptions = (settings, ws) => ({
  // #312: provider accounts and their cooldown
  accounts: settingsAccounts(settings),
  accountCooldownMs: settingsAccountCooldownMs(settings),
  // #651: the accounts out, and until when, kept over a restart and shared by the runs (run/accounts.js)
  accountsOutFile: ws?.root ? path.join(ws.root, 'accounts-out.json') : null,
});
function turnAccountOptions(ws) {
  const settings = readSettings(ws);
  const zone = settings.timeZone || 'UTC';
  return { ...accountOptions(settings, ws), timeLabel: (/** @type {number} */ at) => `${TimeZone.formatDateTime(at, zone)} ${zone}` };
}

// #276: Settings › Execution › Memory guard configures the shared guard real runs use
function configureGuardFromSettings(settings) {
  configureMemoryGuard({ ...DEFAULT_SETTINGS.memoryGuard, ...(settings?.memoryGuard || {}) });
  return sharedMemoryGuard();
}

/** @param {{ settings: any, ws: any, mock?: boolean, activeRuns?: (() => number) | null }} opts */
function runOptionsFromSettings({ settings, ws, mock, activeRuns = null }) {
  const guard = configureGuardFromSettings(settings);
  return {
    // null when the owner turned the guard off, and for a simulation run
    memoryGuard: mock ? null : guard,
    // Settings' idleWarningMinutes; the engine's own default when unset
    idleWarnMs: settings.idleWarningMinutes != null && Number.isFinite(+settings.idleWarningMinutes) ? +settings.idleWarningMinutes * 60e3 : undefined,
    // #262: limits per model and fallback chains per provider
    models: settings.models || {},
    ...agentOptionsFromSettings(settings),
    ...accountOptions(settings, ws),
    // #908: Accounts v2, and the workspace its choice reads; not in accountOptions: the turns outside a run that
    // follow it read it at each call (domains/accounts/support-turn.js, #914)
    accountsV2: settings.accountsV2 === true,
    accountsWorkspace: ws?.root ? { root: ws.root, settings: ws.settings } : null,
    // #327: Settings › Language, read at each turn (a change reaches the run at its next turn)
    language: () => readSettings(ws).language,
    // #367: the machine profile's test workers per run (auto from this machine, or the owner's)
    testWorkers: resolveLimits(settings, readMachine()).testWorkers,
    // #272: each suite step's workers, the machine's shared by the runs active when it starts (alone: all)
    suiteWorkers: () => suiteWorkers(settings, readMachine(), { activeRuns: typeof activeRuns === 'function' ? activeRuns() : 1 }),
    // #309: Settings › Execution's context guard rail (tokens; the engine's 200M when unset)
    contextGuardRail: settings.contextGuardRail ?? null,
  };
}

module.exports = {
  agentOptionsFromSettings,
  configureGuardFromSettings,
  runOptionsFromSettings,
  turnAccountOptions,
};
