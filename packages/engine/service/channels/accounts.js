// @ts-check
// The accounts of Accounts v2 (#907, packages/engine/service/areas/accounts.js): the list, the owner's changes, the account
// the next queued run should use (#916) and exclusive use (#918): its options, its start and its end.
// - Unlike the other channels', these arguments refuse a field they do not know, also inside `limits`: a credential
//   sent by mistake goes nowhere, and the refusal names the field and never its value. For the same reason a closed
//   text value is a pattern (an enum's refusal repeats the value), and `params` is always a list (a single name lets a
//   call without an argument skip the schema).
// - A change takes `revision`, config.json's from accounts:list, and answers { ok: true, revision } or a refusal
//   { ok: false, reason, message }; the reasons are in the area's header.
// - None of them is in packages/engine/control/allowlist.js: an outside session cannot read or change the accounts.

const { DURATION } = require('../../domains/accounts/exclusive');
const {
  ACCOUNT_TYPE,
  POLICY,
  STRATEGY,
} = require('../../domains/accounts/store');
const {
  args,
  BOOL,
  described,
  INT,
  listOf,
  NUMBER,
  OBJECT,
  orNull,
  shape,
  STRING,
} = require('../schemas');

const ACCOUNT_ID = { type: 'string', minLength: 1, maxLength: 200, description: 'An account id, from accounts:list.' };
const NAME = { type: 'string', maxLength: 200, title: 'account name', pattern: '\\S', description: 'The name the owner gives the account.' };
const DIR = orNull({ type: 'string', maxLength: 4096, title: 'folder', pattern: '\\S', description: 'The CLI\'s config folder; null for its own default folder. Adding without it lets the service choose.' });
const REVISION = described(INT, 'The revision of the accounts this change is based on.');
// every one optional; the amounts and the threshold's steps are checked by the area, which says why
const LIMITS = {
  ...args({ threshold: NUMBER, minBalanceUsd: NUMBER, dailyUsd: NUMBER, weeklyUsd: NUMBER, monthlyUsd: NUMBER }),
  additionalProperties: false,
  description: 'The account\'s limits, replaced as a whole.',
};

const only = (/** @type {Record<string, any>} */ properties, /** @type {string[]} */ required = []) => ({ ...args(properties, required), additionalProperties: false });
const REFUSAL = { reason: STRING, message: STRING, reasons: listOf(STRING) };
const EXCLUSIVE_USE = shape({ accountId: STRING, since: STRING, until: orNull(STRING) }, ['accountId', 'until']);
const WAITING_RUNS = listOf(shape({ runId: STRING, title: STRING, agent: STRING, provider: STRING, reason: orNull(STRING), nextAttempt: orNull(STRING) }, ['runId', 'title', 'agent', 'provider', 'reason', 'nextAttempt']));
const CONNECTION_TYPES = listOf(shape({ provider: STRING, type: STRING, offered: BOOL, reason: orNull(STRING) }, ['provider', 'type', 'offered', 'reason']));
const LISTED = described(shape({ ok: BOOL, revision: INT, distribution: OBJECT, exclusiveUse: orNull(EXCLUSIVE_USE), accounts: listOf(OBJECT), recordedSince: orNull(STRING), waiting: WAITING_RUNS, connectionTypes: CONNECTION_TYPES, ...REFUSAL }, ['ok']), 'The distribution { strategy, strategyInForce, threshold, reserve, policy, order }, the exclusive use in force { accountId, since, until (null until turned off) } or null, the accounts in the owner\'s order { id, name, provider, type, dir, position (its index in the order of registration), state, available, reasons, limits, today (its use of the day { usd, tokens, complete, estimated }) } with windows (a subscription) or balance and periods (an API account): balance { usd (null when never given), initialUsd (optional progress reference), minUsd, source, complete }, each period { period (day, week or month), usd, capUsd, leftUsd, resetsAt, source, complete } (one per cap set; complete is false when a call they count has no known cost or the ledger has a damaged line), unpricedModels lists models needing explicit approval or pricing, approvedModels lists one-time approvals valid for up to ten minutes, and today also has models (most used first, { model, usd, tokens, share from 0 to 1 of the tokens, complete, estimated }) and tokensComplete (false when a call reported no tokens or the ledger has a damaged line); each window { usedPercent, leftPercent, source, tokens, readAt, start, end, noLimit, outdated (its percentage expired; readAt says when it was read), models (what used its tokens, most used first, { model, tokens, share from 0 to 1 }; null when its start is not known), complete (false when a call reported no tokens or the ledger has a damaged line) }, recordedSince, since when use is recorded (null when not known), waiting, the turns of the runs in progress that wait for an account { runId, title, agent, provider, reason, nextAttempt } (the last two null when not known), and connectionTypes, whether each provider can add an account of each type { provider, type (subscription or api), offered, reason (null when offered, else type-not-proved, one-account-only or one-account-on-macos) }, or a refusal { ok: false, reason, message }.');
// why Smart picked the account (#925): domains/accounts/smart.js Comparison
const COMPARISON = shape({
  subscriptions: listOf(shape({ accountId: STRING, window: STRING, pointsLeft: NUMBER, hoursLeft: NUMBER, perHour: NUMBER }, ['accountId', 'window', 'pointsLeft', 'hoursLeft', 'perHour'])),
  runs: listOf(shape({ accountId: STRING, runs: INT }, ['accountId', 'runs'])),
  missing: listOf(STRING),
}, ['subscriptions']);
const NEXT = described(shape({
  ok: BOOL,
  next: orNull(shape({
    run: shape({ title: STRING, issue: orNull(INT), projectId: orNull(STRING), itemId: orNull(STRING), parentRunId: orNull(STRING) }, ['title']),
    provider: STRING,
    model: STRING,
    account: shape({ id: STRING, name: STRING }, ['id', 'name']),
    reason: STRING,
    comparison: COMPARISON,
    wait: shape({ reason: STRING, nextAttempt: orNull(STRING) }, ['reason', 'nextAttempt']),
    unavailable: shape({ reason: STRING, message: STRING }, ['reason', 'message']),
  }, ['run'])),
  ...REFUSAL,
}, ['ok']), 'A forecast, which the start does not follow: it chooses again. next is null when no new run is in the queue, else the run { title, issue, projectId, itemId (a roadmap item), parentRunId (a child run) } with one of: provider, model, account { id, name } and reason (an account can take it), under Smart also comparison { subscriptions, the scores { accountId, window, pointsLeft, hoursLeft, perHour }, runs, of each competitor { accountId, runs } when prepaid accounts took part, missing, the ids of the subscriptions that lack data when Priority decided because of them }; provider, model and wait { reason, nextAttempt } (none can, the fallbacks included; nextAttempt is null when no return is known); unavailable { reason, message } (no forecast is possible). Or a refusal { ok: false, reason, message }.');
const CHANGED = described(shape({ ok: BOOL, revision: INT, ...REFUSAL }, ['ok']), 'The revision in force { ok: true, revision }, or a refusal { ok: false, reason, message } (cannot-resume: also the account\'s own reasons).');
const ADDED = described(shape({ ok: BOOL, revision: INT, accountId: STRING, ...REFUSAL }, ['ok']), 'The revision in force and the new account { ok: true, revision, accountId }, or a refusal { ok: false, reason, message }.');
const WAITING = listOf(shape({ agent: STRING, provider: STRING, run: orNull(shape({ id: STRING, title: STRING }, ['title'])) }, ['agent', 'provider', 'run']));
const WAITING_TEXT = 'waiting, the agents of other providers that will wait: { agent, provider, run }, with run { id, title } of a run in progress, { title } of the next queued one, null for an assistant';
const STARTED = described(shape({ ok: BOOL, revision: INT, waiting: WAITING, ...REFUSAL }, ['ok']), `The revision in force and the agents held back { ok: true, revision, waiting }, or a refusal { ok: false, reason, message } (cannot-start-exclusive: also the account's own reasons). ${WAITING_TEXT}.`);
const EXCLUSIVE_OPTIONS = described(shape({
  ok: BOOL,
  durations: listOf(shape({ id: STRING, available: BOOL, until: orNull(STRING) }, ['id', 'available', 'until'])),
  blocked: orNull(shape(REFUSAL, ['reason', 'message'])),
  needsConfirmation: BOOL,
  waiting: WAITING,
  ...REFUSAL,
}, ['ok']), `What a start would do now, with nothing written: durations, each with the end it would have (null: until turned off, or not available); blocked, null when the account can start, else the refusal a start would get; needsConfirmation, whether the start needs confirmCharges; ${WAITING_TEXT}. Or a refusal { ok: false, reason, message }.`);

module.exports = (/** @type {any} */ ctx) => {
  // a change: every field is required unless `required` names fewer
  const change = (/** @type {string} */ channel, /** @type {string} */ method, /** @type {Record<string, any>} */ fields, /** @type {(data: any) => Promise<any>} */ fn, { required = Object.keys(fields), result = CHANGED } = {}) => {
    const params = ['revision', ...Object.keys(fields)];
    return { channel, method, params, schema: { params: only({ revision: REVISION, ...fields }, ['revision', ...required]), result }, fn };
  };
  return [
    { channel: 'accounts:list', method: 'listAccounts', params: [], schema: { params: only({}), result: LISTED }, fn: async () => ctx.listAccounts() },
    { channel: 'accounts:nextRun', method: 'nextRunAccount', params: [], schema: { params: only({}), result: NEXT }, fn: async () => ctx.nextRunAccount() },
    change('accounts:add', 'addAccount', { name: NAME, provider: described(STRING, 'claude, codex or grok.'), type: ACCOUNT_TYPE, dir: DIR, limits: LIMITS }, async (data) => ctx.addAccount(data), { required: ['name', 'provider', 'type'], result: ADDED }),
    change('accounts:approveCall', 'approveAccountCall', { accountId: ACCOUNT_ID, model: described(STRING, 'Model for one call without reliable cost.'), confirmCharges: BOOL }, async (data) => ctx.approveAccountCall(data)),
    change('accounts:pause', 'pauseAccount', { accountId: ACCOUNT_ID }, async (data) => ctx.pauseAccount(data)),
    // checks the sign-in, the quota and the balance first
    change('accounts:resume', 'resumeAccount', { accountId: ACCOUNT_ID }, async (data) => ctx.resumeAccount(data)),
    change('accounts:rename', 'renameAccount', { accountId: ACCOUNT_ID, name: NAME }, async (data) => ctx.renameAccount(data)),
    // keeps the profile folder; refused while a run is on the account
    change('accounts:remove', 'removeAccount', { accountId: ACCOUNT_ID }, async (data) => ctx.removeAccount(data)),
    change('accounts:confirmType', 'confirmAccountType', { accountId: ACCOUNT_ID, type: ACCOUNT_TYPE, limits: LIMITS }, async (data) => ctx.confirmAccountType(data), { required: ['accountId', 'type'] }),
    change('accounts:updateBalance', 'updateAccountBalance', { accountId: ACCOUNT_ID, usd: NUMBER }, async (data) => ctx.updateAccountBalance(data)),
    change('accounts:setLimits', 'setAccountLimits', { accountId: ACCOUNT_ID, limits: LIMITS }, async (data) => ctx.setAccountLimits(data)),
    // only the keys given are saved
    change('accounts:saveDistribution', 'saveAccountDistribution', { strategy: STRATEGY, threshold: NUMBER, reserve: BOOL, policy: POLICY, order: listOf(STRING) }, async (data) => ctx.saveDistribution(data), { required: [] }),
    // writes nothing; it checks the sign-in, as the start does
    { channel: 'accounts:exclusiveOptions', method: 'exclusiveUseOptions', params: ['accountId'], schema: { params: only({ accountId: ACCOUNT_ID }, ['accountId']), result: EXCLUSIVE_OPTIONS }, fn: async (/** @type {any} */ data) => ctx.exclusiveUseOptions(data) },
    change('accounts:startExclusiveUse', 'startExclusiveUse', {
      accountId: ACCOUNT_ID,
      duration: described(DURATION, 'window-renewal, five-hours (the default), midnight or until-turned-off.'),
      confirmCharges: described(BOOL, 'true: the owner accepts the charges of an API account.'),
    }, async (data) => ctx.startExclusiveUse(data), { required: ['accountId'], result: STARTED }),
    change('accounts:endExclusiveUse', 'endExclusiveUse', {}, async (data) => ctx.endExclusiveUse(data)),
    // a saved change, a finished import or the check after a sign-in terminal closed (#910); no data: list again
    { event: 'accounts:changed', method: 'onAccountsChanged' },
  ];
};
