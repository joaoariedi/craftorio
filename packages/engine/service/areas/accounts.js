// @ts-check
// Service area: the accounts of Accounts v2 (#907): their list and each change the owner makes, one at a time
// (channels/accounts.js; the data: packages/engine/domains/accounts/store.js). A run started with the flag on takes its
// account from them (#908, domains/accounts/run-choice.js); one started with it off uses the accounts of Settings.
// - A change names the revision of config.json it was based on and answers { ok: true, revision }. Each saved one
//   emits accounts:changed, with no account data: a window lists again.
// - A refusal is an answer, { ok: false, reason, message }, since the server sends only an error's message. It changes
//   nothing, and its message never repeats a value it was given. A damaged file is an error and is left as it is.
// - The list (#919) comes in the owner's priority order. Beside what is known of each account it has:
//   - `position`, its index in the order of registration, which no pause, use or priority changes;
//   - `today`, its use of the day in the workspace's time zone. `complete` is false when some of it is not known.
//   - in each window (#922), `models`, what each model used of its `tokens`, most used first (null when its start is not
//     known), `complete`, false when some of that use is not known, and `outdated` (readings.js).
//   - of an API account (#923), `today.models`, what each model used of the day, most used first, `today.tokensComplete`,
//     false when some of its tokens are not known, and `complete` in each period and in the balance, false when a call
//     they count has no known cost: more was spent than they say, and less is left.
//   `recordedSince` is when Accounts v2 was first turned on, the start of the recorded use, null when not known.
//   `waiting` has the turns that wait for an account now, of the runs in progress in this process, simulated ones too.
//   The reason is null in a run started with Accounts v2 off, the next attempt when no return is known.
// The reasons, in the order they are checked:
//   accounts-v2-off     the accountsV2 flag is off (the list too)
//   stale-revision      the configuration changed since the window read it, also while this change was being checked
//   unknown-account     no account has that id
//   unknown-provider    add: not a CLI of the app
//   one-account-only    add: the CLI (Grok) takes one account and has it
//   one-account-on-macos  add: the same for Claude on macOS, when the service chooses the folder
//   duplicate-folder    add: another account of the provider is on that folder, the CLI's default one included
//   cannot-resume       resume: signed out now, or anything else that keeps the account from being used (`reasons`)
//   exclusive-use       locked while exclusive use is in force (#918, below)
//   live-run            remove: a real run, in any live process of the app, has an open session on the account
//   not-an-api-account  a dollar limit (also in add and in confirm type) or a balance for an account that is not API
//   invalid-limit       a threshold outside 50 to 95 in steps of 5, an API account left with no limit, or a bad amount
//   strategy-off        the strategy's own flag is off
//   invalid-order       the order misses, repeats or invents an account
//   order-not-priority  another order while the strategy that results from the same save is not Priority
//   policy-forbids-api      start exclusive use: an API account under Subscriptions only, also with the charges confirmed
//   cannot-start-exclusive  the same: the account is paused, of a type to confirm or signed out now (`reasons`)
//   charges-not-confirmed   the same: an API account without confirmCharges: true
//   duration-not-available  the same: when the account's 5-hour window renews is not known
// - Exclusive use (#918; the rules: domains/accounts/exclusive.js). Its start checks the sign-in as Resume does, and replaces
//   the one in force. An account at its quota, a cap or its minimum balance can start: its work waits. The options run
//   the same checks and write nothing, so they do not keep the sign-in they found.
//   - Locked meanwhile, for every window: the distribution, the limits of every account, the removal of its account and
//     confirming that one as API (it would skip the confirmation of the charges). The balance, Pause, Resume, Rename,
//     Add and the removal of another account are not. The flag accountsV2 stays on too (settings:set, channels/app.js).
//   - No timer unlocks: each change compares the end with its own time (exclusiveUseAt), as an expired one stays in the file.
//   - `waiting` names the agents of other providers: of the runs in progress in this process (agentsToWait of
//     engine/run/accounts.js; another process records no pending choice), the first one of the next new queued run, and
//     the assistants, which always call Claude.
// - Add (#920) with no `dir`, as the screen sends it: the service chooses the folder, <home>/.craftorio/accounts/<id>, out of
//   the workspace since the CLI keeps its credential there. A CLI that takes one account (domains/accounts/connections.js,
//   whose rule also gives the list's `connectionTypes` and the sign-in terminal's refusals) uses its default folder. The
//   account is recorded as signed out before it enters config.json, so no work goes to it before the sign-in.
//   With a `dir`, null included, the folder is the owner's and its sign-in is not touched. The answer has the new id.
// - Add and Confirm type take optional `limits`, saved in the same write. During exclusive use only Add does, as it changes
//   no account already there.
// - Add never creates or reads the profile folder. Remove never deletes it, and keeps the account's readings and ledger
//   lines: an id is never used again.
// - Removal compares the account's id with the one a session of a flag-on run records. A session with no id has the name
//   Settings gives the account: provider and folder, or provider and name once Settings no longer has that name. A simulated run uses no profile folder: it blocks nothing.
// - nextRunAccount (#916) tells the account the next new run of the queue should use, and changes nothing: the queue gives
//   the run (areas/runs.js nextQueuedRun), engine/run/first-agent.js its agent, forecastAccount the choice. Under Smart the
//   answer also has the pick's `comparison` (#925, domains/accounts/smart.js), which says why; no other answer has it. A wait that
//   comes from exclusive use (#917) is the answer, with no fallback tried; the answer does not name it. A run it
//   cannot tell has `unavailable` with a fixed message, since an error's own text can quote an input or an override:
//     parent-accounts-v2-off  a child run whose parent started with Accounts v2 off
//     resumed-run             a child run that goes on from an earlier one, whose conversations keep their account
//     workflow-not-loaded     its workflow is missing or no longer valid
//     cannot-start            the start would be refused (an input, an override, the project)
//     no-agent                no step from the first one on has an agent that calls a model
//     no-account-provider     the provider is no CLI of the app, so it has no account
// - The sign-in terminal (#910, areas/terminals.js) asks here which account it opens on. Its refusals are client errors
//   (status 400), since term:open answers a terminal. When it closes, the account's sign-in is checked again and saved.

const os = require('os');
const path = require('path');
const registry = require('@craftorio/shared/providers');
const { describeAccount, inOrder } = require('../../domains/accounts/choice');
const { approveOnce, costPolicy } = require('../../domains/accounts/cost-policy');
const {
  connectionTypes,
  isProved,
  oneAccountReason,
} = require('../../domains/accounts/connections');
const {
  durationOptions,
  endExclusiveUse: saveExclusiveEnd,
  exclusiveUseAt,
  startExclusiveUse: saveExclusiveStart,
} = require('../../domains/accounts/exclusive');
const {
  duplicateReason,
  newAccount,
} = require('../../domains/accounts/import');
const {
  mostUsedFirst,
  readModels,
  readTotals,
} = require('../../domains/accounts/ledger');
const {
  isBalanceComplete,
  limitsProblems,
  readBalance,
  readCaps,
  updateBalance,
} = require('../../domains/accounts/limits');
const {
  readAccount,
  recordNewAccount,
  recordSignIn,
} = require('../../domains/accounts/readings');
const {
  forecastAccount,
  runsInProgress,
} = require('../../domains/accounts/run-choice');
const {
  readConfig,
  initialCredit,
  readState,
  STRATEGY_FLAGS,
  THRESHOLD,
  writeConfig,
} = require('../../domains/accounts/store');
const {
  cliConfigDirs,
  samePath,
} = require('../../domains/platform');
const { readSettings } = require('../../domains/workspace');
const { turnAccountOptions } = require('../../engine/run-settings');
const {
  loadWorkflow,
  WorkflowRun,
} = require('../../engine/workflow');
const { clientError } = require('../common');

/**
 * @typedef {import('../../domains/accounts/store').Workspace & { runs: string }} Workspace
 * @typedef {import('../../domains/accounts/store').Account} Account
 * @typedef {import('../../domains/accounts/store').AccountLimits} AccountLimits
 * @typedef {import('../../domains/accounts/store').Config} Config
 * @typedef {import('../../domains/accounts/store').SavedConfig} SavedConfig
 * @typedef {'accounts-v2-off' | 'stale-revision' | 'unknown-account' | 'unknown-provider' | 'one-account-only'
 *   | 'one-account-on-macos' | 'duplicate-folder' | 'cannot-resume' | 'live-run' | 'not-an-api-account' | 'invalid-limit' | 'strategy-off'
 *   | 'invalid-order' | 'order-not-priority' | 'exclusive-use' | 'policy-forbids-api' | 'cannot-start-exclusive'
 *   | 'charges-not-confirmed' | 'duration-not-available'} RefusalReason
 * @typedef {{ ok: true, revision: number }} Saved
 * @typedef {{ ok: false, reason: RefusalReason, message: string, reasons?: string[] }} Refused
 * @typedef {{ revision: number, accountId: string }} OnAccount
 * @typedef {import('../../domains/accounts/exclusive').DurationId} DurationId
 * @typedef {{ agent: string, provider: string, run: { id?: string, title: string } | null }} Waiting run: null for an assistant
 * @typedef {{ provider: string, account?: string, account_id?: string, closed_at: string | null, id: string }} Session a run's, as recorded
 */

/** A change that is not made: thrown by the checks, answered by `answering`. */
class Refusal extends Error {
  constructor(/** @type {RefusalReason} */ reason, /** @type {string} */ message, /** @type {{ reasons?: string[] }} */ more = {}) {
    super(message);
    this.status = 400; // where it is thrown to the window instead of answered (accountToSignIn)
    this.answer = /** @type {Refused} */ ({ ok: false, reason, message, ...more });
  }
}

const stale = () => new Refusal('stale-revision', 'The accounts changed since they were read. Read them again and repeat the change.');

// what does not keep a paused account from being resumed
const RESUMES_WITH = new Set(['paused', 'type-to-confirm']);

// what keeps an account from starting exclusive use, besides a sign-in that is out now (#918)
const BARS_EXCLUSIVE = new Set(['paused', 'type-to-confirm']);

// the assistants that work outside a run (#918), all on Claude
const ASSISTANTS = ['Oracle', 'Product Owner', 'Refactor ranking', 'Supervisor chat'];
const ASSISTANTS_PROVIDER = registry.byId('claude').id;

// why the account of the next run cannot be told (the header)
const UNAVAILABLE = {
  'cannot-start': 'This run cannot start as it is: its start would be refused.',
  'no-account-provider': 'The first agent of this run is on a provider that has no accounts.',
  'no-agent': 'No agent of this run calls a model.',
  'parent-accounts-v2-off': 'The run that started this one began with Accounts v2 off, and this one follows it.',
  'resumed-run': 'This run goes on from an earlier one and keeps the accounts of its conversations.',
  'workflow-not-loaded': 'The workflow of this run does not load. Open it in Workflows to see why.',
};

// rounded: 100 - 33.3 is not 66.7 as a float
const percentLeft = (/** @type {number | null} */ used) => (used === null ? null : Math.round((100 - used) * 1e6) / 1e6);

function checkThreshold(/** @type {number | undefined} */ threshold) {
  if (threshold !== undefined && !THRESHOLD.enum.includes(threshold)) {
    throw new Refusal('invalid-limit', 'The threshold must be from 50 to 95, in steps of 5.');
  }
}

/** @returns {AccountLimits} the limits given for an account of this type, refused when they are not valid */
function checkedLimits(/** @type {Account['type']} */ type, /** @type {AccountLimits} */ limits) {
  const given = /** @type {AccountLimits} */ (Object.fromEntries(Object.entries(limits).filter(([, value]) => value !== undefined)));
  const { threshold, ...dollars } = given;
  if (type !== 'api' && Object.keys(dollars).length) throw new Refusal('not-an-api-account', 'Only an API account has limits in dollars.');
  checkThreshold(threshold);
  const problems = type === 'api' ? limitsProblems(given) : [];
  if (problems.length) throw new Refusal('invalid-limit', `The limits are not valid: ${problems.join('; ')}.`);
  return given;
}

/** @returns {Workspace} the open workspace, kept by the change through its waits */
function enabledWorkspace(/** @type {any} */ ctx) {
  const { ws } = ctx;
  if (readSettings(ws).accountsV2 !== true) throw new Refusal('accounts-v2-off', 'Accounts v2 is off in this workspace.');
  return ws;
}

/** @returns {Config} */
function configAt(/** @type {Workspace} */ ws, /** @type {number} */ revision) {
  const config = readConfig(ws);
  if (config.revision !== revision) throw stale();
  return config;
}

const exclusiveNow = (/** @type {Config} */ config) => exclusiveUseAt(config, Date.now());

const locked = () => new Refusal('exclusive-use', 'This cannot change during exclusive use. End exclusive use or wait for it to expire, then repeat the change.');

// The distribution and the limits are read-only during exclusive use (#918)
function checkUnlocked(/** @type {Config} */ config) {
  if (exclusiveNow(config)) throw locked();
}

/** @returns {Refusal | null} why the account cannot start exclusive use, whatever the owner confirms (#918) */
function exclusiveBlock(/** @type {Workspace} */ ws, /** @type {Config} */ { policy }, /** @type {Account} */ { id, type }, /** @type {{ signedIn: boolean }} */ { signedIn }) {
  if (type === 'api' && policy === 'subscriptions-only') return new Refusal('policy-forbids-api', 'The Subscriptions only policy does not allow an API account in exclusive use.');
  const reasons = describeAccount(ws, { accountId: id }).reasons.filter((r) => BARS_EXCLUSIVE.has(r));
  if (!signedIn) reasons.push('sign-in-again');
  return reasons.length ? new Refusal('cannot-start-exclusive', `This account cannot start exclusive use: ${reasons.join(', ')}.`, { reasons }) : null;
}

/** @returns {Account} */
function accountIn(/** @type {Config} */ config, /** @type {string} */ accountId) {
  const account = config.accounts.find((a) => a.id === accountId);
  if (!account) throw new Refusal('unknown-account', 'This account is not in the list.');
  return account;
}

const withLimits = (/** @type {Config} */ { limits }, /** @type {string} */ id, /** @type {AccountLimits} */ given) => ({ limits: { ...limits, [id]: given } });

const withAccount = (/** @type {Config} */ { accounts }, /** @type {string} */ id, /** @type {Partial<Account>} */ fields) => (
  { accounts: accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)) });

// What an account used today (#919), an API account's by model too (#923); a damaged ledger line may hide some of it, as
// in limits.js readCaps
function usedToday(/** @type {Workspace} */ ws, /** @type {Account['type']} */ type, /** @type {{ accountId: string, now: number }} */ query) {
  const { usd, tokens, complete, estimated, byModel, unreadable, unreported } = readTotals(ws, { ...query, period: 'day' });
  const today = { usd, tokens, complete: complete && !unreadable, estimated };
  if (type !== 'api') return today;
  const models = byModel.map((m) => ({ model: m.model, usd: m.usd, tokens: m.tokens.total, share: m.share, complete: m.complete, estimated: m.estimated }));
  return { ...today, models: mostUsedFirst(models), tokensComplete: !unreported && !unreadable };
}

// A window with its models (#922). With no start no call can be told to be in it: only a damaged line counts then
function listedWindow(/** @type {Workspace} */ ws, /** @type {string} */ accountId, /** @type {import('../../domains/accounts/readings').WindowFigure} */ figure) {
  const { models, complete } = readModels(ws, { accountId, start: Date.parse(figure.start ?? ''), end: Date.parse(figure.end ?? '') });
  return { ...figure, leftPercent: percentLeft(figure.usedPercent), models: figure.start ? models : null, complete };
}

// What is known of an account, as the list shows it. One whose type is still to confirm shows its windows
function listedAccount(/** @type {Workspace} */ ws, /** @type {Config} */ config, /** @type {Account} */ account, /** @type {number} */ now) {
  const { id, name, provider, type, dir = null } = account;
  const query = { accountId: id, now };
  const limits = config.limits[id] ?? {};
  const position = config.accounts.indexOf(account);
  const base = { id, name, provider, type, dir, position, ...describeAccount(ws, query), limits, today: usedToday(ws, type, query) };
  if (type === 'api') {
    const saved = readState(ws).accounts[id]?.balance;
    const balance = { ...readBalance(ws, query, saved), ...(saved ? { initialUsd: initialCredit(ws, id, saved) } : {}), minUsd: limits.minBalanceUsd ?? null, complete: isBalanceComplete(ws, query) };
    // Claude's billing rejection gives no exact credit value.
    if (!!registry.byId(account.provider)?.consoleApi && balance.usd === 0) balance.source = 'estimate';
    const policy = costPolicy(ws, account);
    const models = registry.byId(provider)?.models ?? [];
    const unpricedModels = models.filter((/** @type {string} */ model) => policy(model) === 'ask');
    const approvedModels = models.filter((/** @type {string} */ model) => policy(model) === 'approved');
    return { ...base, balance, periods: readCaps(ws, query), unpricedModels, approvedModels };
  }
  const windows = Object.entries(readAccount(ws, query).windows).map(([window, figure]) => [window, listedWindow(ws, id, figure)]);
  return { ...base, windows: Object.fromEntries(windows) };
}

module.exports = (/** @type {any} */ ctx) => {
  const onDefaultFolder = (/** @type {Pick<Account, 'provider' | 'dir'>} */ { provider, dir }) => (
    dir == null || samePath(dir, /** @type {Record<string, string>} */ (cliConfigDirs(ctx.host.cliHome))[provider]));

  // Whether the account is signed in, checked now. Only the check of a default folder asks the macOS Keychain
  /** @returns {Promise<{ signedIn: boolean, account?: string }>} */
  const checkSignIn = async (/** @type {Pick<Account, 'provider' | 'dir' | 'type'>} */ { provider, dir, type }) => (
    !!registry.byId(provider)?.consoleApi && type === 'api' && !require('../../engine/simulation').simulationOnly()
      ? require('../claude-console').consoleStatus(dir ?? cliConfigDirs(ctx.host.cliHome).claude) :
    onDefaultFolder({ provider, dir }) ? { signedIn: await ctx.signedInOnDefault(provider) } : ctx.accountStatus({ provider, dir }));

  /**
   * @template T
   * @param {() => Promise<T>} work
   * @returns {Promise<T | Refused>}
   */
  async function answering(work) {
    try { return await work(); } catch (e) {
      if (e instanceof Refusal) return e.answer;
      throw e;
    }
  }

  const changed = () => ctx.events.emit('accounts:changed', {});

  // One write of config.json, told to every window
  /** @returns {Promise<Saved>} */
  async function commit(/** @type {() => Promise<Config>} */ write) {
    let saved;
    try { saved = await write(); } catch (e) {
      if (e.code === 'STALE_REVISION') throw stale();
      throw e;
    }
    changed();
    return { ok: true, revision: saved.revision };
  }

  const save = (/** @type {Workspace} */ ws, /** @type {Config} */ { revision }, /** @type {Partial<Omit<SavedConfig, 'revision'>>} */ patch) => (
    commit(() => writeConfig(ws, patch, { revision })));

  /**
   * A change of one account: `change` gives what to save, null when it is already so.
   * @param {OnAccount} request
   * @param {(account: Account, config: Config, ws: Workspace) => Partial<SavedConfig> | null} change
   * @returns {Promise<Saved | Refused>}
   */
  const changeAccount = ({ revision, accountId }, change) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const config = configAt(ws, revision);
    const patch = change(accountIn(config, accountId), config, ws);
    return patch ? save(ws, config, patch) : { ok: true, revision };
  });

  // a slot of a run still starting has no workflow yet
  const inProgress = () => [...ctx.active.values()].filter((r) => r.status === 'running' && r.wf);
  const titleOf = (/** @type {any} */ run) => ctx.liveTitle(run).title || run.wf.metadata.name;

  // The turns that wait for an account now (#919)
  const waitingRuns = () => inProgress().flatMap((r) => (
    [...r.creditWaits].map(({ agent, provider, reason, nextAttempt }) => ({ runId: r.runId, title: titleOf(r), agent, provider, reason, nextAttempt }))));

  const refreshCodex = require('../license-usage').codexRefresh();
  const refreshClaude = require('../license-usage').claudeRefresh();
  const listAccounts = () => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const config = readConfig(ws);
    readState(ws); // a damaged one is an error, also with no account to show
    const now = Date.now();
    const accounts = inOrder(config);
    if (!require('../../engine/simulation').simulationOnly()) {
      const defaults = cliConfigDirs(ctx.host.cliHome);
      void refreshCodex(ws, accounts, defaults.codex, changed);
      void refreshClaude(ws, accounts, defaults.claude, changed);
    }
    const { strategy, strategyInForce, threshold, reserve, policy } = config;
    const exclusiveUse = exclusiveUseAt(config, now);
    return {
      ok: true,
      revision: config.revision,
      distribution: { strategy, strategyInForce, threshold, reserve, policy, order: accounts.map((a) => a.id) },
      exclusiveUse: exclusiveUse && { ...exclusiveUse, until: exclusiveUse.until ?? null },
      accounts: accounts.map((a) => listedAccount(ws, config, a, now)),
      recordedSince: config.importedAt ?? null,
      waiting: waitingRuns(),
      connectionTypes: connectionTypes(config.accounts),
    };
  });

  // Whether the workflow of a queued run still loads: which of the two reasons a failed start gets
  function workflowLoads(/** @type {any} */ { run, file }) {
    try { return !!loadWorkflow(ctx.projectWorkflowFile(run.projectId, file)); } catch { return false; }
  }

  /** @returns {Promise<{ agent: string, choices: import('../../engine/run/first-agent').Choice[] } | { unavailable: keyof typeof UNAVAILABLE }>} */
  async function choicesOf(/** @type {any} */ queued) {
    if (queued.parent && !queued.parent.accountsV2) return { unavailable: 'parent-accounts-v2-off' };
    if (queued.resumed) return { unavailable: 'resumed-run' };
    try {
      return WorkflowRun.namedFirstAgent(await queued.start()) ?? { unavailable: 'no-agent' };
    } catch { return { unavailable: workflowLoads(queued) ? 'cannot-start' : 'workflow-not-loaded' }; }
  }

  const nextRunAccount = () => answering(async () => {
    const ws = enabledWorkspace(ctx);
    // a damaged one is an error, also with no run or no account to tell
    readConfig(ws);
    readState(ws);
    runsInProgress(ws, { simulated: true });
    const queued = ctx.nextQueuedRun();
    if (!queued) return { ok: true, next: null };
    const { run, simulated } = queued;
    const untold = (/** @type {keyof typeof UNAVAILABLE} */ reason) => ({ ok: true, next: { run, unavailable: { reason, message: UNAVAILABLE[reason] } } });
    const found = await choicesOf(queued);
    if ('unavailable' in found) return untold(found.unavailable);
    // as a start with no eligible account does: the agent's fallbacks, then the wait of the last one (run/accounts.js openAccount);
    // under exclusive use (#917) the first wait, as no fallback is taken
    let waiting = {};
    for (const { provider, model } of found.choices) {
      if (!provider) return untold('no-account-provider');
      const pick = forecastAccount(ws, { provider, model, simulated });
      if (!pick.wait) {
        const { account: { id, name }, reason, comparison } = pick;
        return { ok: true, next: { run, provider, model, account: { id, name }, reason, ...(comparison && { comparison }) } };
      }
      const { reason, nextAttempt, exclusiveUse } = pick.wait;
      waiting = { provider, model, wait: { reason, nextAttempt } };
      if (exclusiveUse) break;
    }
    return { ok: true, next: { run, ...waiting } };
  });

  // Why the account cannot join the list. With no folder given, a second one has nowhere of its own where the CLI takes one
  function addRefusal(/** @type {Account[]} */ accounts, /** @type {string} */ provider, /** @type {string | null | undefined} */ dir) {
    const one = dir === undefined && accounts.some((a) => a.provider === provider) ? oneAccountReason(provider) : null;
    if (one === 'one-account-on-macos') return new Refusal(one, 'On macOS this CLI has one account only, and it is already in the list.');
    // a folder of its own is new: it is nobody else's
    if (dir === undefined && !oneAccountReason(provider)) return null;
    const reason = duplicateReason(accounts, { provider, dir: dir ?? null }, cliConfigDirs(ctx.host.cliHome));
    if (reason === 'one-account-only') return new Refusal(reason, 'This CLI has one account only, and it is already in the list.');
    return reason && new Refusal(reason, 'Another account of this provider already uses this folder.');
  }

  const addAccount = (/** @type {{ revision: number, name: string, provider: string, type: Account['type'], dir?: string | null, limits?: AccountLimits }} */ { revision, name, provider, type, dir, limits }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const config = configAt(ws, revision);
    // by its exact id: resolve() also takes a model's name
    if (!registry.clis().some((/** @type {{ id: string }} */ a) => a.id === provider)) throw new Refusal('unknown-provider', 'This provider is not one of the app\'s CLIs.');
    const refusal = addRefusal(config.accounts, provider, dir);
    if (refusal) throw refusal;
    const given = limits && checkedLimits(type, limits);
    const account = newAccount({ name, provider, type, dir: dir ?? null });
    const { id } = account;
    if (dir === undefined) {
      if (!oneAccountReason(provider)) account.dir = path.join(ctx.host.cliHome || os.homedir(), '.craftorio', 'accounts', id);
      await recordNewAccount(ws, { accountId: id }); // before the list has it: there is no moment in which it is available
    }
    const saved = await save(ws, config, {
      accounts: [...config.accounts, account],
      order: [...inOrder(config).map((a) => a.id), id],
      ...(given ? withLimits(config, id, given) : {}),
    });
    return { ...saved, accountId: id };
  });

  const pauseAccount = (/** @type {OnAccount} */ request) => changeAccount(request, (account, config) => (
    account.paused ? null : withAccount(config, account.id, { paused: true })));

  const renameAccount = (/** @type {OnAccount & { name: string }} */ { name, ...request }) => changeAccount(request, (account, config) => withAccount(config, account.id, { name }));

  const confirmAccountType = (/** @type {OnAccount & { type: Account['type'], limits?: AccountLimits }} */ { type, limits, ...request }) => changeAccount(request, (account, config) => {
    // it would skip the confirmation of the charges (#918)
    if (type === 'api' && exclusiveNow(config)?.accountId === account.id) throw locked();
    if (limits) checkUnlocked(config);
    return { ...withAccount(config, account.id, { type }), ...(limits ? withLimits(config, account.id, checkedLimits(type, limits)) : {}) };
  });

  const resumeAccount = (/** @type {OnAccount} */ { revision, accountId }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const { provider, dir, paused, type } = accountIn(configAt(ws, revision), accountId);
    if (!paused) return { ok: true, revision };
    // nothing records a sign-in as it changes: the saved one may be old
    const status = await checkSignIn({ provider, dir, type });
    await recordSignIn(ws, { accountId, status });
    const config = configAt(ws, revision); // the probe takes a while
    const blockers = describeAccount(ws, { accountId }).reasons.filter((r) => !RESUMES_WITH.has(r));
    // recordSignIn keeps no signed-out answer of a default folder
    const reasons = [...new Set([...(status.signedIn ? [] : ['sign-in-again']), ...blockers])];
    if (reasons.length) throw new Refusal('cannot-resume', `The account stays paused: ${reasons.join(', ')}.`, { reasons });
    return save(ws, config, withAccount(config, accountId, { paused: false }));
  });

  // After a sign-in terminal: never rejects, nobody waits for it and the app may be closing
  async function signInClosed(/** @type {Workspace} */ ws, /** @type {Account} */ account) {
    try {
      const status = await checkSignIn(account);
      if (!readConfig(ws).accounts.some((a) => a.id === account.id)) return; // removed meanwhile
      await recordSignIn(ws, { accountId: account.id, status });
      changed();
    } catch (e) { console.error('account sign-in check:', e); }
  }

  /**
   * The account a sign-in terminal opens on (areas/terminals.js), or a client error that says why not. The connection
   * types refused are the ones the list does not offer (domains/accounts/connections.js).
   * @param {string} accountId
   * @returns {{ provider: string, type: Account['type'], dir: string | null, onClose: () => void }} onClose: to call once the terminal closed
   */
  function accountToSignIn(accountId) {
    const ws = enabledWorkspace(ctx); // kept: the owner may open another one before the terminal closes
    const account = accountIn(readConfig(ws), accountId);
    const { provider, type, dir = null } = account;
    if (!isProved(type, provider)) throw clientError('The app cannot sign in to an API account: this connection type is not proved yet.');
    if (oneAccountReason(provider) === 'one-account-on-macos' && !onDefaultFolder(account)) {
      throw clientError(`On macOS the app can sign in to one ${registry.byId(provider)?.label} account only, the one on the CLI's default folder: its sign-in is kept in the Keychain, not in the account's folder.`);
    }
    return { provider, type, dir, onClose: () => { signInClosed(ws, account); } };
  }

  const approveAccountCall = (/** @type {OnAccount & { model: string, confirmCharges: boolean }} */ { revision, accountId, model, confirmCharges }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const account = accountIn(configAt(ws, revision), accountId);
    if (account.type !== 'api') throw new Refusal('not-an-api-account', 'Only an API account can incur this charge.');
    if (confirmCharges !== true || !registry.byId(account.provider)?.models?.includes(model) || costPolicy(ws, account)(model) !== 'ask') {
      throw new Refusal('charges-not-confirmed', 'Confirm a single call for a listed model without a reliable cost.');
    }
    approveOnce(ws, account, model, revision);
    changed();
    return { ok: true, revision };
  });

  const updateAccountBalance = (/** @type {OnAccount & { usd: number }} */ { revision, accountId, usd }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const account = accountIn(configAt(ws, revision), accountId);
    if (account.type !== 'api') throw new Refusal('not-an-api-account', 'Only an API account has a balance.');
    if (!(Number.isFinite(usd) && usd >= 0)) throw new Refusal('invalid-limit', 'The balance must be an amount from US$ 0.');
    await updateBalance(ws, { accountId, usd });
    changed();
    // the one this change was checked on: a later one would hide from the window a change it has not read
    return { ok: true, revision };
  });

  const setAccountLimits = (/** @type {OnAccount & { limits: AccountLimits }} */ { limits, ...request }) => changeAccount(request, (account, config) => {
    checkUnlocked(config);
    return withLimits(config, account.id, checkedLimits(account.type, limits));
  });

  const saveDistribution = (/** @type {{ revision: number } & Partial<Pick<SavedConfig, 'strategy' | 'threshold' | 'reserve' | 'policy' | 'order'>>} */ { revision, strategy, threshold, reserve, policy, order }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const config = configAt(ws, revision);
    checkUnlocked(config);
    const flag = strategy && STRATEGY_FLAGS[strategy];
    if (flag && readSettings(ws)[flag] !== true) throw new Refusal('strategy-off', 'This strategy is off in this workspace.');
    checkThreshold(threshold);
    if (order) {
      const ids = inOrder(config).map((a) => a.id);
      if (order.length !== ids.length || !ids.every((id) => order.includes(id))) throw new Refusal('invalid-order', 'The order must have each account once.');
      const moved = ids.some((id, i) => order[i] !== id);
      if (moved && (strategy ?? config.strategy) !== 'priority') throw new Refusal('order-not-priority', 'The order can change only under the Priority strategy.');
    }
    return save(ws, config, { strategy, threshold, reserve, policy, order });
  });

  // Whether an open session of these runs is on the account
  function inUse(/** @type {Workspace} */ ws, /** @type {Account} */ account, /** @type {Session[]} */ sessions) {
    const inSettings = /** @type {Record<string, { name: string, dir: string }[]>} */ (turnAccountOptions(ws).accounts);
    /** @type {Record<string, string>} */
    const defaultDirs = cliConfigDirs(ctx.host.cliHome);
    const providerOf = (/** @type {string} */ name) => registry.resolve(name)?.id ?? name;
    const folder = account.dir ?? defaultDirs[account.provider];
    return sessions.some((s) => {
      // the orchestrator's is open for the whole run and starts no CLI
      if (s.closed_at || s.id === 'orchestrator') return false;
      if (s.account_id) return s.account_id === account.id;
      if (providerOf(s.provider) !== account.provider) return false;
      const dir = s.account ? inSettings[s.provider]?.find((a) => a.name === s.account)?.dir : defaultDirs[account.provider];
      return dir ? samePath(dir, folder) : s.account === account.name;
    });
  }

  const removeAccount = (/** @type {OnAccount} */ { revision, accountId }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const config = configAt(ws, revision);
    const account = accountIn(config, accountId);
    if (exclusiveNow(config)?.accountId === accountId) throw locked();
    const real = (/** @type {any[]} */ runs) => runs.filter((r) => !r.mock);
    const elsewhere = real(await ctx.runsElsewhere(ws)).flatMap((r) => r.sessions);
    // read after the wait, right before the write: a run of this process may have started meanwhile
    const here = real([...ctx.active.values()]).flatMap((r) => [...r.sessions.values()].map((s) => r.snapshot(s)));
    if (inUse(ws, account, [...elsewhere, ...here])) throw new Refusal('live-run', 'A run in progress is using this account. Remove it once the run ends.');
    const { [accountId]: _removed, ...limits } = config.limits;
    return save(ws, config, {
      accounts: config.accounts.filter((a) => a.id !== accountId),
      order: config.order.filter((id) => id !== accountId),
      limits,
      ...(config.exclusiveUse?.accountId === accountId ? { exclusiveUse: null } : {}),
    });
  });

  // ---- Exclusive use (#918) ----

  // The agents that will wait while all work goes to an account of `provider` (the header)
  /** @returns {Promise<Waiting[]>} */
  async function waitingFor(/** @type {string} */ provider) {
    const held = inProgress().flatMap((r) => (
      r.agentsToWait(provider).map((/** @type {{ agent: string, provider: string }} */ a) => ({ ...a, run: { id: r.runId, title: titleOf(r) } }))));
    const queued = ctx.nextQueuedRun();
    const first = queued && await choicesOf(queued);
    // no fallback is taken under exclusive use: the agent's own provider decides
    const needed = first && 'choices' in first ? first.choices[0].provider : null;
    const next = first && 'choices' in first && needed && needed !== provider ? [{ agent: first.agent, provider: needed, run: { title: queued.run.title } }] : [];
    const assistants = provider === ASSISTANTS_PROVIDER ? [] : ASSISTANTS.map((agent) => ({ agent, provider: ASSISTANTS_PROVIDER, run: null }));
    return [...held, ...next, ...assistants];
  }

  const exclusiveUseOptions = (/** @type {{ accountId: string }} */ { accountId }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const { provider, dir, type } = accountIn(readConfig(ws), accountId);
    const status = await checkSignIn({ provider, dir, type });
    const waiting = await waitingFor(provider);
    const config = readConfig(ws); // the probe takes a while
    const account = accountIn(config, accountId);
    const blocked = exclusiveBlock(ws, config, account, status);
    const { ok: _ok, ...why } = blocked?.answer ?? { ok: false };
    return { ok: true, durations: durationOptions(ws, { accountId }), blocked: blocked && why, needsConfirmation: account.type === 'api', waiting };
  });

  const startExclusiveUse = (/** @type {OnAccount & { duration?: DurationId, confirmCharges?: boolean }} */ { revision, accountId, duration = 'five-hours', confirmCharges }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    const { provider, dir, type } = accountIn(configAt(ws, revision), accountId);
    const status = await checkSignIn({ provider, dir, type });
    await recordSignIn(ws, { accountId, status });
    const waiting = await waitingFor(provider); // before the write: an error here must not hide a saved start
    // the probe takes a while: the flag and the configuration may have changed
    enabledWorkspace({ ws });
    const config = configAt(ws, revision);
    const account = accountIn(config, accountId);
    const blocked = exclusiveBlock(ws, config, account, status);
    if (blocked) throw blocked;
    if (account.type === 'api' && confirmCharges !== true) throw new Refusal('charges-not-confirmed', 'An API account is charged for each use. Confirm the charges to start exclusive use of it.');
    const now = Date.now();
    if (!durationOptions(ws, { accountId, now }).some((d) => d.id === duration && d.available)) {
      throw new Refusal('duration-not-available', 'When the 5-hour window of this account renews is not known. Choose another duration.');
    }
    return { ...await commit(() => saveExclusiveStart(ws, { accountId, duration, revision, now })), waiting };
  });

  // With none in force there is nothing to end
  const endExclusiveUse = (/** @type {{ revision: number }} */ { revision }) => answering(async () => {
    const ws = enabledWorkspace(ctx);
    return exclusiveNow(configAt(ws, revision)) ? commit(() => saveExclusiveEnd(ws, { revision })) : { ok: true, revision };
  });

  return {
    accountToSignIn,
    addAccount,
    approveAccountCall,
    confirmAccountType,
    endExclusiveUse,
    exclusiveUseOptions,
    listAccounts,
    nextRunAccount,
    pauseAccount,
    removeAccount,
    renameAccount,
    resumeAccount,
    saveDistribution,
    setAccountLimits,
    startExclusiveUse,
    updateAccountBalance,
  };
};
