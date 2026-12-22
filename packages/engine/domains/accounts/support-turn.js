// @ts-check
// A model call outside the steps of a run, on the owner's distributed accounts (#914): the Supervisor's run analysis,
// sessions report, chat and watch, Join both, the mockup designer and its review. supportTurn(request, call) does, with
// Accounts v2 on:
//   1. Budget: the general budget of the call's provider, read again for each call. Checked before the choice, so a
//      refused call takes no turn of Alternating.
//   2. Account, the first of these that applies:
//      - the live run's (`runId`, a run that started with Accounts v2 on): its entry in runs.json, also when the owner
//        paused it. With none yet the pick is recorded under the run's id, and the run uses it later. At its limit the
//        call is refused: it never moves to another account.
//      - the conversation's (`accountId`), while describeAccount says it is available (`keepPaused`: also when the owner
//        paused it) and no other account is in exclusive use (#917): then the conversation moves.
//      - a new pick, under an id of its own that is released at once: Alternating moves on, no entry stays.
//   3. Call: guardTurn (guarded-turn.js) checks the account's limits, makes it once and records it with `runId` null.
// - `call({ account, options })` makes the turn: `options` go to runTurn as they are, and `account` tells a caller that
//   resumes a session whether it is still in the right folder. Read providers.runTurn inside it.
// - Accounts v2 off, no service open (followSupport) or a provider that is no CLI of the app (the simulated one): `call`
//   gets `account` null and no options, and runTurn follows Settings' accounts (engine/turn-account.js).
// - Whatever keeps the call from starting is a refusal: { code: CALL_REFUSED, reason, nextAttempt (UTC ISO, null when not
//   known) }, with a one-line message that has the time in the owner's zone. Under exclusive use it names the account.
// - A usage limit the provider reports during the call ends it with the provider's message: it is not repeated here.
//   The Oracle, the Product Owner and the refactor ranking repeat it on another account: agent-turn.js (#913).
// accountsWorkspace(type): the workspace whose accounts the calls of a provider type follow now, null when they follow Settings'.
// handoffNote(messages, nameOf): the summary that opens a new session of a conversation, with no model call.

const crypto = require('crypto');
const registry = require('@craftorio/shared/providers');
const TimeZone = require('@craftorio/shared/time-zone');
const {
  accountEnv,
  CALL_REFUSED,
} = require('../../engine/provider-limits');
const { readSettings } = require('../workspace-files/settings');
const {
  describeAccount,
  nextAttemptOf,
} = require('./choice');
const { guardTurn } = require('./guarded-turn');
const {
  exclusiveAccount,
  findAccount,
  pickAccount,
  releaseRun,
  runsInProgress,
} = require('./run-choice');

/**
 * @typedef {import('./store').Workspace} Workspace
 * @typedef {import('./store').Account} Account
 * @typedef {import('./choice').SkipReason} SkipReason
 * @typedef {{ name: string, limitUsd?: number | null, limitTokens?: number | null, usedUsd: number, usedTokens: number,
 *   blockOnLimit: boolean }} Budget
 * @typedef {{ workspace: () => Workspace | null, liveRun: (runId: string) => any,
 *   changed?: () => void, budget: (ws: Workspace, provider: string) => Promise<Budget | null> }} Source
 * @typedef {{ type: string, model: string, runId?: string | null, accountId?: string | null, keepPaused?: boolean,
 *   signal?: AbortSignal | null }} Request
 *   type: the provider's type; runId: the run the call is about; accountId: the account the conversation is on
 * @typedef {{ provider: string, model: string, signal?: AbortSignal }} Choice
 * @typedef {{ account: Account | null, options: { accountEnv?: Record<string, string>, onSpawn?: () => void } }} Turn
 */

const HANDOFF_MESSAGES = 12;
const HANDOFF_CHARS = 400;

/** @type {Record<SkipReason, string>} */
const WHY = {
  paused: 'is paused',
  'sign-in-again': 'needs a new sign-in',
  unavailable: 'is unavailable at its provider',
  quota: 'is at its usage limit',
  'type-to-confirm': 'has no confirmed type',
  'min-balance': 'is at its minimum balance',
  'unknown-balance': 'has a minimum balance and its balance was never given',
  'no-limits': 'has neither a minimum balance nor a spending cap',
  'daily-cap': 'is at its daily cap',
  'weekly-cap': 'is at its weekly cap',
  'monthly-cap': 'is at its monthly cap',
  'model-not-supported': 'does not have this model',
  'unknown-price': 'needs a price or one-time approval for this model',
  policy: 'is left out by the policy',
  'exclusive-use': 'is left out while another account is in exclusive use',
};

/** @type {Source | null} */
let source = null;

/** What the calls outside a run follow, read at each call. → stop following. @param {Source} from */
function followSupport(from) {
  source = from;
  return () => { if (source === from) source = null; };
}

const whyOf = (/** @type {string} */ name, /** @type {SkipReason[]} */ reasons) => `"${name}" ${reasons.map((r) => WHY[r]).join(' and ')}`;

/** @returns {Error} */
function refusal(/** @type {Workspace} */ ws, /** @type {string} */ why, /** @type {string | null} */ nextAttempt, /** @type {unknown} */ cause = undefined) {
  const reason = why.replace(/\s+/g, ' ').trim();
  let when = 'The next attempt is not known.';
  if (nextAttempt) {
    const zone = readSettings(ws).timeZone;
    when = `Next attempt: ${TimeZone.formatDateTime(nextAttempt, zone)} ${zone}.`;
  }
  return Object.assign(new Error(`${reason}${/[.!?]$/.test(reason) ? '' : '.'} ${when}`, { cause }), { code: CALL_REFUSED, reason, nextAttempt });
}

// The rule and the words of a run's own check (engine/run/costs.js checkBudget)
function checkBudget(/** @type {Workspace} */ ws, /** @type {Budget | null} */ budget) {
  if (!budget?.blockOnLimit) return;
  const { name, limitUsd, limitTokens, usedUsd, usedTokens } = budget;
  if (!(limitUsd && usedUsd >= limitUsd) && !(limitTokens && usedTokens >= limitTokens)) return;
  const detail = [limitUsd && `$${usedUsd.toFixed(2)} of $${limitUsd}`, limitTokens && `${usedTokens} of ${limitTokens} tokens`].filter(Boolean).join(', ');
  const nextMonth = new Date(TimeZone.nextMonth(Date.now(), readSettings(ws).timeZone)).toISOString();
  throw refusal(ws, `Monthly budget for ${name} reached (${detail}). Raise it in Usage or wait for next month.`, nextMonth);
}

// Throws when the account cannot take a call, whatever the `ignored` reasons
function checkAvailable(/** @type {Workspace} */ ws, /** @type {Account} */ { id, name }, /** @type {SkipReason[]} */ ignored = []) {
  const now = Date.now();
  const reasons = describeAccount(ws, { accountId: id, now }).reasons.filter((r) => !ignored.includes(r));
  if (reasons.length) throw refusal(ws, `The account ${whyOf(name, reasons)}.`, nextAttemptOf(ws, { accountId: id, reasons, now }));
}

// The entry left behind never costs the call its answer: one of a dead process stops counting by itself
async function release(/** @type {Workspace} */ ws, /** @type {string} */ runId) {
  try { await releaseRun(ws, runId); } catch (e) { console.error(`accounts: could not remove ${runId} from the runs in progress:`, e.message); }
}

// Why a choice under exclusive use (#917) is a wait: what holds its account back, or the provider it is not of
function whyExclusive(/** @type {Workspace} */ ws, /** @type {import('./choice').Wait} */ { wait, skipped }, /** @type {string} */ provider, /** @type {string} */ label) {
  const id = wait.exclusiveUse ?? '';
  const account = findAccount(ws, id);
  const name = account?.name ?? id;
  const reasons = skipped.find((s) => s.accountId === id)?.reasons ?? [];
  const why = account?.provider === provider && reasons.length ? whyOf(name, reasons) : `this call needs a ${label} account`;
  return `Exclusive use of "${name}" is on, so no other account can take this call, and ${why}.`;
}

/** @returns {Promise<Account>} */
async function pick(/** @type {Workspace} */ ws, /** @type {string} */ runId, /** @type {Choice} */ choice, /** @type {import('./run-choice').Keep | null} */ keep = null) {
  const picked = await pickAccount(ws, { ...choice, runId, simulated: false, keep });
  if (!picked.wait) return picked.account;
  const label = registry.byId(choice.provider)?.label ?? choice.provider;
  if (picked.wait.exclusiveUse) throw refusal(ws, whyExclusive(ws, picked, choice.provider, label), picked.wait.nextAttempt);
  const accounts = picked.skipped.map(({ accountId, reasons }) => whyOf(findAccount(ws, accountId)?.name ?? accountId, reasons));
  const why = accounts.length ? `No ${label} account can take this call: ${accounts.join('; ')}.` : `No ${label} account is registered.`;
  throw refusal(ws, why, picked.wait.nextAttempt);
}

/** @returns {Promise<Account>} the live run's account, which a call about it never changes */
async function accountOfRun(/** @type {Workspace} */ ws, /** @type {any} */ run, /** @type {Choice} */ choice) {
  const entry = runsInProgress(ws, { simulated: false }).find((e) => e.runId === run.runId && e.provider === choice.provider);
  const account = (entry && findAccount(ws, entry.accountId))
    // a recovered run's account is in its log until it records it again
    ?? await pick(ws, run.runId, choice, run.accountsBefore?.get(choice.provider) ?? null);
  checkAvailable(ws, account, ['paused']);
  return account;
}

/** @returns {Promise<Account>} */
async function accountOfConversation(/** @type {Workspace} */ ws, /** @type {string | null | undefined} */ accountId, /** @type {boolean} */ keepPaused, /** @type {Choice} */ choice) {
  const own = accountId ? findAccount(ws, accountId) : null;
  const exclusive = exclusiveAccount(ws);
  const stays = own?.provider === choice.provider && (exclusive === null || exclusive === own.id);
  if (own && stays && describeAccount(ws, { accountId: own.id }).reasons.every((r) => keepPaused && r === 'paused')) return own;
  const id = `support-${crypto.randomUUID()}`;
  try { return await pick(ws, id, choice); } finally { await release(ws, id); }
}

// guardTurn's refusal, in this module's words: the account reached a limit since it was chosen, or the ledger fails
function refusedByGuard(/** @type {Workspace} */ ws, /** @type {Account} */ account, /** @type {any} */ error) {
  try { checkAvailable(ws, account, ['paused']); } catch (e) { if (e.code === CALL_REFUSED) return e; }
  return refusal(ws, error.message, null, error);
}

/** @returns {Workspace | null} */
function accountsWorkspace(/** @type {string} */ type) {
  const ws = source?.workspace();
  return ws && registry.byType(type)?.cli && readSettings(ws).accountsV2 === true ? ws : null;
}

/**
 * Makes one model call outside a run → what `call` returned.
 * @template T
 * @param {Request} request
 * @param {(turn: Turn) => Promise<T>} call
 * @returns {Promise<T>}
 */
async function supportTurn({ type, model, runId = null, accountId = null, keepPaused = false, signal = null }, call) {
  const from = source;
  const ws = accountsWorkspace(type);
  const adapter = registry.byType(type);
  if (!from || !ws || !adapter) return call({ account: null, options: {} });

  const live = runId ? from.liveRun(runId) : null;
  const run = live?.accountsV2 ? live : null;
  /** @type {Choice} */
  const choice = { provider: adapter.id, model, signal: signal ?? undefined };
  try {
    /** @type {Account} */
    let account;
    /** @type {Budget | null} */
    let budget;
    try {
      budget = await from.budget(ws, adapter.id);
      checkBudget(ws, budget);
      account = run ? await accountOfRun(ws, run, choice) : await accountOfConversation(ws, accountId, keepPaused, choice);
    } catch (e) {
      // a file that cannot be read starts no call either
      throw signal?.aborted || e.code === CALL_REFUSED ? e : refusal(ws, e.message, null, e);
    }
    signal?.throwIfAborted();

    let called = false;
    let started = false;
    const options = { accountEnv: accountEnv(type, account), onSpawn: () => { started = true; } };
    try {
      return await guardTurn(ws, {
        accountId: account.id,
        model,
        providerType: type,
        runId: null,
        simulated: false,
        checkBudget: () => checkBudget(ws, budget),
        call: () => { called = true; return call({ account, options }); },
        started: () => started,
        warn: (message) => console.error(`accounts: ${message}`),
      });
    } catch (e) {
      throw called ? e : refusedByGuard(ws, account, e);
    }
  } finally {
    // the run may have ended, and released its entries, before the pick above was recorded
    if (run && !from.liveRun(run.runId)) await release(ws, run.runId);
  }
}

/**
 * The last messages of a conversation in one block, oldest first; '' without any. The caller leaves out the question
 * it is about to ask.
 * @template {{ text?: string }} M
 * @param {M[]} messages
 * @param {(message: M) => string} nameOf who wrote it
 */
function handoffNote(messages, nameOf) {
  const lines = messages.slice(-HANDOFF_MESSAGES).map((m) => `- ${nameOf(m)}: ${String(m.text || '').replace(/\s+/g, ' ').slice(0, HANDOFF_CHARS)}`);
  return lines.length ? `## Handoff note (the conversation so far)\n${lines.join('\n')}` : '';
}

module.exports = {
  accountsChanged: () => source?.changed?.(),
  accountsWorkspace,
  followSupport,
  handoffNote,
  supportTurn,
};
