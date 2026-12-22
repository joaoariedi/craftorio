// @ts-check
// The provider accounts of a run, by one of two paths. The flag accountsV2 of Settings decides when the run starts
// (`accountsV2`, recorded as workflow.started `accounts_v2`), for the whole run: a recovered run reads its own log
// (none recorded: off) and a child run takes its parent's (childAccountOptions).
//
// Accounts v2 on (#908): the owner's distribution picks the account, through the registry's runAccounts()
// (domains/accounts/run-choice.js), which also records it in <workspace>/accounts/runs.json until the run ends.
// - One account per provider (`accountPicks`): agents that start together share the pending pick, and every later
//   session stays on it, also when the order changes or the owner pauses it. A removed account is picked again.
// - #912: a call stopped by the provider's limit, out of credits or the API account's own limits (the refusal's
//   `accountLimit`, #909) moves the run (recoverOnAccounts): the same turn again in a fresh session, from the agent's
//   handoff note, on the next eligible account (`agent.account_switch`); else on the agent's #262 fallback, whose provider
//   gets its own pick; else after a wait. An agent stopped on an account the run left already joins the current pick.
//   A session that cannot open takes the same way (openAccount), and so does an open one whose account is out by its
//   agent's next turn (leaveOutSession).
// - The wait (`run.waiting_credits`, with `reason` and `next_attempt`) ends at the earliest known return, else after the
//   cooldown, the owner's interval. Then the run chooses again, never from the account it remembers (`accountsLeft`). It is
//   no work for max_total_duration, and a recovered run goes on with it (`accountWaits`, resume.js accountsFromEvents).
// - #917: a wait that comes from exclusive use (`wait.exclusiveUse`, the chosen account's id; domains/accounts/exclusive.js)
//   takes no fallback. It also ends within a minute after exclusive use ends or changes account, and the run chooses again
//   with the rules in force then. A recovered one that is over by then is not waited at all. Its next attempt can be the end
//   of exclusive use, so after a provider's limit the event also has `limited_until`, the limited account's own return.
// - #918: agentsToWait lists the agents exclusive use of an account would hold back, for the owner's dialog
//   (service/areas/accounts.js).
// - The provider's limits are kept in the run too (`accountOut`, by account id): a simulated one is not in state.json.
// - The general budget, the ledger, a damaged file and any other error still fail the step: no switch, fallback or wait.
// - Neither Settings' list of accounts nor accounts-out.json is read or written.
// - A provider that is no CLI of the app (the simulated one, a custom type) has no account.
//
// Accounts v2 off: the rest of this comment.
// Several accounts per provider (#312): Settings' `providers.<provider>.accounts` ([{ name, dir,
// enabled }], the constructor's `accounts`) are the provider's config folders, in order. A new
// session of an agent runs on the first enabled account that is not out (`turnAccount`), given to
// the CLI process through its config-folder variable (`sessionAccountEnv`, providers.accountEnv),
// never through the prompt. A turn that hits the account's usage limit marks it out until the reset
// time its message gives (the adapter's quotaReset) or for Settings' cooldown, and is repeated at
// once in a fresh session on the next account of the SAME provider (`agent.account_switch`); only
// after the provider's last account does the agent's #262 fallback chain apply (`nextFallback`),
// and with no chain the step waits for credits (`run.waiting_credits`) until an account is back.
// A provider without accounts (#584: the usual set-up, the one account the computer is signed in
// with) counts as one unnamed account: a usage limit marks it out the same way, and with no chain the
// turn waits until it is back (other agents still try it: a limit may be one model's only). Out of
// credits with no reset time (isCreditsOut) never waits: it fails the turn, as waiting would not
// bring the provider back.
// #651: which accounts are out, and until when, is kept in the workspace (`accountsOutFile`,
// <workspace>/accounts-out.json: { "<provider>|<account>": "<ISO time it is back>" }): every run reads it before
// choosing an account, so a run started or recovered after a restart, or another run, skips an account already out.
// #896: the rules a turn outside a run shares (the usable accounts, the file above) are in ../turn-account.js.

'use strict';

const registry = require('@craftorio/shared/providers');
const {
  accountEnv,
  isCreditsOut,
  isQuotaError,
  quotaResetAt,
  sleep,
} = require('../providers');
const { CALL_REFUSED } = require('../provider-limits');
const {
  DEFAULT_COOLDOWN_MS,
  enabledAccounts,
  outUntil,
  readOutFile,
  SIMULATION_KEY,
  writeOutFile,
} = require('../turn-account');
const { runAccounts } = require('./step-registry');

// setTimeout's longest delay: a longer wait for credits is waited in several parts
const MAX_SLEEP_MS = 2 ** 31 - 1;
// #917: how often a wait that comes from exclusive use looks whether it is still in force
const EXCLUSIVE_CHECK_MS = 60e3;
// #908: the choice's next attempt came while it answered: ask again after this long
const RETRY_MS = 1000;

// #908: whether the run of these events started with Accounts v2 on
const startedAccountsV2 = (/** @type {any[]} */ events) => (events || []).find((e) => e?.type === 'workflow.started')?.accounts_v2 === true;

const methods = {
  // the constructor's options (kept out of it: its complexity is at its limit)
  setupAccounts(accounts, cooldownMs, outFile = null, /** @type {{ accountsV2?: boolean, accountsWorkspace?: any, recover?: any }} */ { accountsV2, accountsWorkspace, recover } = {}) {
    this.providerAccounts = accounts && typeof accounts === 'object' ? accounts : {};
    this.accountCooldownMs = Number(cooldownMs) > 0 ? Number(cooldownMs) : DEFAULT_COOLDOWN_MS;
    this.accountOut = new Map(); // `${provider}|${name}` (the account's id with Accounts v2 on) -> epoch ms the account is back
    this.accountsOutFile = outFile || null; // #651
    this.creditWaits = new Set(); // #821, #919: { since (epoch ms), agent, provider, reason, nextAttempt (ISO) } of each turn that waits for credits now; the last two null when not known
    // #908
    this.accountsV2 = recover ? startedAccountsV2(recover.events) : accountsV2 === true;
    this.accountsWorkspace = accountsWorkspace || null;
    if (this.accountsV2 && !this.accountsWorkspace) throw new Error('A run with Accounts v2 on needs the workspace of its accounts (accountsWorkspace).');
    this.accountPicks = new Map(); // provider id -> Promise<{ id, reason }>
    this.accountsBefore = new Map(); // provider id -> { id, reason } of a recovered run's log (seedAccounts)
    // #912
    this.accountsLeft = new Set(); // provider ids whose next choice must not go back to the run's entry by itself
    this.accountStops = new Map(); // agent -> what stopped its last session, until the next one opens (noteSwitch)
    this.accountWaits = new Map(); // agent -> the wait a recovered run goes on with (resume.js noteAccountWait)
  },

  // ---- Accounts v2 on (#908) ----

  // what workflow.started records of it
  accountsStartedFields() {
    return this.accountsV2 ? { accounts_v2: true } : {};
  },

  // what a child run takes from this one, whatever Settings says by then
  childAccountOptions() {
    return { accountsV2: this.accountsV2, accountsWorkspace: this.accountsWorkspace };
  },

  // the provider's id in the registry (a workflow may name its provider freely), null when it is no CLI of the app
  accountProvider(name) {
    const type = this.wf.providers?.[name]?.type;
    const adapter = type ? registry.byType(type) : registry.resolve(name);
    return adapter?.cli ? adapter.id : null;
  },

  // #918: the agents that wait while all work goes to an account of `provider`: those of another provider the run has no
  // account of yet (one it has is kept). The supervisor is among them, though it is only called when a step fails
  /** @returns {{ agent: string, provider: string }[]} */
  agentsToWait(/** @type {string} */ provider) {
    if (!this.accountsV2) return [];
    return Object.entries(this.wf.agents)
      .map(([agent, def]) => ({ agent, provider: this.accountProvider({ ...this.wf.defaults, ...def }.provider) }))
      .filter(({ provider: own }) => own && own !== provider && !this.accountPicks.has(own) && !this.accountsBefore.has(own));
  },

  // The account a new session of the agent runs on, null when its provider has none. None can take the work: the agent's
  // fallback ({ fellBack: true }: the turn starts again there; `def`: its entry in the workflow), else a wait (#912).
  async openAccount(agentName, agent, stepId, def) {
    await this.goOnWaiting(agentName, stepId);
    const provider = this.accountProvider(agent.provider);
    if (!provider) return null;
    for (;;) {
      const kept = await this.keptAccount(provider, agent.model);
      if (!kept.wait) {
        this.noteSwitch(agentName, agent, stepId, kept);
        return kept;
      }
      const why = { message: `No ${agent.provider} account can take the work now (${kept.wait.reason}).` };
      if (def && !kept.wait.exclusiveUse && !this.retrospectiveTrigger && this.takeFallback(agentName, agent, def, stepId, why)) return { fellBack: true };
      await this.waitForAccount(agentName, agent.provider, stepId, kept.wait);
    }
  },

  // the run's account of the provider, as config.json has it now, or { wait } when none can take the work
  async keptAccount(provider, model) {
    for (;;) {
      const pending = this.accountPicks.get(provider) ?? this.chooseOnce(provider, model);
      this.accountPicks.set(provider, pending);
      const drop = () => { if (this.accountPicks.get(provider) === pending) this.accountPicks.delete(provider); };
      let pick;
      try { pick = await pending; } catch (e) { drop(); throw e; }
      const account = pick.wait ? null : runAccounts().findAccount(this.accountsWorkspace, pick.id);
      if (account) return { id: account.id, name: account.name, dir: account.dir ?? null, reason: pick.reason };
      drop(); // a wait is each agent's own, and an account removed since is picked again
      if (pick.wait) return pick;
    }
  },

  accountRequest(provider) {
    return { runId: this.runId, provider, simulated: !!this.machine.simulated, keep: this.accountsBefore.get(provider) ?? null, signal: this.abort.signal, out: this.accountOut };
  },

  // one choice: { id, reason } or { wait }
  async chooseOnce(provider, model) {
    const { moveAccount, pickAccount } = runAccounts();
    const choose = this.accountsLeft.has(provider) ? moveAccount : pickAccount;
    const pick = await choose(this.accountsWorkspace, { ...this.accountRequest(provider), model });
    if (pick.wait) {
      this.forgetAccount(provider);
      return { wait: pick.wait };
    }
    this.accountsLeft.delete(provider);
    return { id: pick.account.id, reason: pick.reason };
  },

  // #912: the run is on no account of the provider: the next one is a new choice
  forgetAccount(provider) {
    this.accountPicks.delete(provider);
    this.accountsBefore.delete(provider);
    this.accountsLeft.add(provider);
  },

  // #912: the run's account after the one it was stopped on (`id`), or { wait }. One choice for every agent stopped on it:
  // nothing is awaited between the check of the current pick and the new one
  async accountAfter(provider, id, model) {
    for (;;) {
      const current = this.accountPicks.get(provider);
      const pick = await current?.catch(() => null); // a failed pick is asked again
      if (this.accountPicks.get(provider) !== current) continue;
      const now = pick?.id ?? this.accountsBefore.get(provider)?.id ?? id;
      if (now === id) this.forgetAccount(provider);
      return this.keptAccount(provider, model);
    }
  },

  // #912: why the call stopped, when another account, the fallback or a wait helps: the wait's reason. Else null.
  // A refusal goes by its field, never by its message: the account's name is free text
  stopReason(providerType, err) {
    if (this.abort.signal.aborted) return null;
    if (err.code === CALL_REFUSED) return err.accountLimit ? 'account-limit' : null;
    if (!isQuotaError(providerType, err.message)) return null;
    return isCreditsOut(err.message) ? 'out-of-credits' : 'usage-limit';
  },

  // #912: the session's account reached its limit: the run leaves it → the next account, or { wait }
  async leaveAccount(agentName, agent, session, providerType, err) {
    const now = Date.now();
    const until = outUntil(providerType, err.message, this.accountCooldownMs, now);
    const provider = this.accountProvider(agent.provider);
    const id = session.accountId;
    if (!provider || !id) return { wait: { nextAttempt: new Date(until).toISOString() } };
    const known = quotaResetAt(providerType, err.message, now) === until ? new Date(until).toISOString() : null;
    this.accountStops.set(agentName, { provider, id, name: session.account, reason: err.message, until: err.accountLimit ? err.accountLimit.nextAttempt : known });
    if (!err.accountLimit) this.accountOut.set(id, Math.max(this.accountOut.get(id) || 0, until));
    const next = await this.accountAfter(provider, id, agent.model);
    if (!err.accountLimit) {
      await runAccounts().recordLimit(this.accountsWorkspace, { accountId: id, type: providerType, message: err.message, now, simulated: !!this.machine.simulated });
      if (next.wait?.exclusiveUse) return { wait: { ...next.wait, limitedUntil: new Date(until).toISOString() } };
    }
    return next;
  },

  // #912: the agent's open conversation is on an account the run knows is out (another agent reached its limit, maybe
  // before a restart): no call on it. It is left behind, and the turn opens a session as after a limit of its own
  leaveOutSession(agentName, agent) {
    const session = this.accountsV2 ? this.sessions.get(this.agentSessions.get(agentName)) : null;
    const until = this.accountOut.get(session?.accountId) || 0;
    if (until <= Date.now()) return;
    const back = new Date(until).toISOString();
    this.accountStops.set(agentName, {
      provider: this.accountProvider(agent.provider), id: session.accountId, name: session.account, reason: `The account is out until ${back}.`, until: back,
    });
    this.closeSession(session, 'success');
    this.agentSessions.delete(agentName);
  },

  // #912: the agent's new session is on another account than the one it was stopped on
  noteSwitch(agentName, agent, stepId, account) {
    const stop = this.accountStops.get(agentName);
    this.accountStops.delete(agentName);
    if (!stop || stop.id === account.id || stop.provider !== this.accountProvider(agent.provider)) return;
    this.emitEvent('agent.account_switch', {
      agent: agentName, step_id: stepId || null, provider: agent.provider, from: stop.name, to: account.name, from_id: stop.id, to_id: account.id,
      reason: stop.reason, choice_reason: account.reason, until: stop.until,
    });
  },

  // #912: waits for an account until the choice's next attempt, else for the owner's interval
  async waitForAccount(agentName, provider, stepId, { nextAttempt, reason, exclusiveUse, limitedUntil }) {
    const next = Date.parse(nextAttempt ?? '');
    const now = Date.now();
    await this.waitForCredits(agentName, provider, stepId, next > now ? next : now + (Number.isNaN(next) ? this.accountCooldownMs : RETRY_MS), reason, { exclusiveUse, limitedUntil });
  },

  // #917: whether the exclusive use a wait comes from is still in force; true for any other wait. With a config.json that
  // cannot be read the wait ends: the next choice reads it again and fails with its name
  stillExclusive(/** @type {string | undefined} */ exclusiveUse) {
    if (!exclusiveUse) return true;
    try { return runAccounts().exclusiveAccount(this.accountsWorkspace) === exclusiveUse; } catch { return false; }
  },

  // #912: the wait the agent was in when the app closed, whatever provider it starts on now; nothing once its time passed
  async goOnWaiting(agentName, stepId) {
    const wait = this.accountWaits.get(agentName);
    this.accountWaits.delete(agentName);
    if (!(wait?.until > Date.now()) || !this.stillExclusive(wait.exclusiveUse)) return;
    await this.waitForCredits(agentName, wait.provider, stepId, wait.until, wait.reason, wait);
  },

  // #912: recoverTurn with Accounts v2 on
  async recoverOnAccounts(err, t) {
    const { session, persistent, agentName, agent, def, providerType, stepId } = t;
    const reason = this.stopReason(providerType, err);
    if (!reason) return this.failTurn(err, t);
    let next;
    try { next = await this.leaveAccount(agentName, agent, session, providerType, err); } catch (e) { return this.failTurn(e, t); } // a damaged file
    if (this.abort.signal.aborted) return this.failTurn(err, t);
    this.closeSession(session, 'failed');
    if (persistent) this.agentSessions.delete(agentName);
    if (next.wait && (next.wait.exclusiveUse || !this.takeFallback(agentName, agent, def, stepId, err))) {
      await this.waitForAccount(agentName, agent.provider, stepId, { ...next.wait, reason });
    }
    return this.agentTurn(agentName, t.prompt, t.turnOpts);
  },

  // a recovered run's accounts, from its sessions' snapshots (the last one of each provider) and what its log says of
  // them (resume.js accountsFromEvents, #912): one it left is not its account any more
  seedAccounts(snapshots, { left, out, waits } = { left: new Set(), out: new Map(), waits: new Map() }) {
    if (!this.accountsV2) return;
    this.accountOut = out;
    this.accountWaits = waits;
    for (const snap of snapshots) {
      // a simulated session's provider is `mock`
      const provider = snap.account_id && snap.choice_reason ? this.accountProvider(snap.simulates || snap.provider) : null;
      if (provider) this.accountsBefore.set(provider, { id: snap.account_id, reason: snap.choice_reason });
    }
    for (const [provider, { id }] of [...this.accountsBefore]) if (left.has(id)) this.forgetAccount(provider);
  },

  // Gives a recovered session the folder of the account that opened it → whether its conversation can go on (no account:
  // it can). #908: found by its id with Accounts v2 on, where a null folder is the CLI's default one.
  restoreSessionAccount(session) {
    if (!session.account && !session.accountId) return true;
    const account = this.sessionAccount(session);
    session.accountDir = account?.dir || null;
    return !!account;
  },

  // The account a recovered session was opened on: { dir }, or null when it is gone. With a damaged config.json the
  // conversation is left behind too: the agent's next session reads the file again and fails with its name.
  sessionAccount(session) {
    if (!session.accountId) return this.enabledAccounts(session.provider).find((a) => a.name === session.account) || null;
    try { return runAccounts().findAccount(this.accountsWorkspace, session.accountId); } catch { return null; }
  },

  // a recovered run counts as in progress again from its start: a conversation it goes on with asks for no account
  async renewAccounts() {
    for (const provider of this.recovered ? this.accountsBefore.keys() : []) {
      try { await runAccounts().renewRun(this.accountsWorkspace, this.accountRequest(provider)); } catch (e) {
        if (this.abort.signal.aborted) return;
        this.emitEvent('log', { level: 'warn', message: `accounts: could not record the ${provider} account of the recovered run (${e.message})` });
      }
    }
  },

  // the end of the run, whatever its status: its turns are over, so no pick is pending
  async releaseAccounts() {
    if (!this.accountsV2) return;
    try { await runAccounts().releaseRun(this.accountsWorkspace, this.runId); } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `accounts: could not remove the run from the runs in progress (${e.message})` });
    }
  },

  // ---- Accounts v2 off, and what both share ----

  // #651: the accounts the workspace knows are out (accounts-out.json) into accountOut, the later time winning
  // (a simulation's own entries, `simulation:` keys: a simulated limit never marks a real account out)
  readAccountsOut() {
    const prefix = this.outKeyPrefix();
    for (const [key, until] of Object.entries(readOutFile(this.accountsOutFile))) {
      if (key.startsWith(SIMULATION_KEY) !== !!prefix) continue;
      const own = key.slice(prefix.length);
      if (until > (this.accountOut.get(own) || 0)) this.accountOut.set(own, until);
    }
  },

  outKeyPrefix() {
    return this.machine?.simulated ? SIMULATION_KEY : '';
  },

  // #651: an account out, kept in the workspace's file
  keepAccountOut(key, until) {
    if (!this.accountsOutFile) return;
    try {
      writeOutFile(this.accountsOutFile, this.outKeyPrefix() + key, until);
    } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `accounts: could not keep ${key} out until ${new Date(until).toISOString()} (${e.message})` });
    }
  },

  enabledAccounts(provider) {
    return enabledAccounts(this.providerAccounts, provider);
  },

  accountBackAt(provider, name) {
    return this.accountOut.get(`${provider}|${name}`) || 0;
  },

  // the first enabled account of the provider that is not out, or null
  firstAccount(provider) {
    this.readAccountsOut();
    return this.enabledAccounts(provider).find((a) => this.accountBackAt(provider, a.name) <= Date.now()) || null;
  },

  // The account a new session of the agent runs on: null when its provider has no accounts; when
  // every account is out, the step waits for credits first. def: only used with Accounts v2 on (openAccount).
  async turnAccount(agentName, agent, stepId, def = null) {
    if (this.accountsV2) return this.openAccount(agentName, agent, stepId, def); // #908
    if (!this.enabledAccounts(agent.provider).length) return null;
    for (;;) {
      const account = this.firstAccount(agent.provider);
      if (account) return account;
      await this.waitForCredits(agentName, agent.provider, stepId);
    }
  },

  // #470 (SEC-5): the variables the workflow passes to its agents and commands beyond the allowlist
  // (`env: { passthrough: [NAME, ...] }`, packages/engine/engine/child-env.js)
  envPassthrough() {
    return (this.wf?.env?.passthrough || []).map(String);
  },

  // the CLI process's variables for the session's account ({} without one)
  sessionAccountEnv(session, providerType) {
    return accountEnv(providerType, session.account || session.accountId ? { dir: session.accountDir } : null);
  },

  // Marks the session's account out (until its reset time when the message gives one in the future,
  // else for the cooldown: a simulated reset in the past counts as none; #584: the provider's unnamed
  // account when it has none) and returns the next account of the provider, recording the switch;
  // null when none is left (or no account).
  nextAccount(agentName, agent, session, providerType, err) {
    const until = outUntil(providerType, err.message, this.accountCooldownMs);
    const key = `${agent.provider}|${session.account || ''}`;
    this.accountOut.set(key, until);
    this.keepAccountOut(key, until);
    if (!session.account) return null;
    const next = this.firstAccount(agent.provider);
    if (!next) return null;
    this.emitEvent('agent.account_switch', {
      agent: agentName, step_id: session.stepId || null, provider: agent.provider, from: session.account, to: next.name,
      reason: err.message, until: new Date(until).toISOString(),
    });
    return next;
  },

  // No account of the provider left: the run waits (the orchestrator `waiting`) until the first one
  // is back; stop() ends the wait (Cancelled). Gates are not involved: a gate still waits for its answer.
  // until (#908) and reason (#912): the time to wait for and why, with Accounts v2 on, where the wait is no work (asWait).
  // exclusiveUse (#917): the chosen account's id when the wait comes from exclusive use, which it never outlasts.
  // limitedUntil: when the account that reached its provider's limit returns, only with it.
  async waitForCredits(agentName, provider, stepId, /** @type {number | null} */ until = null, /** @type {string | null} */ reason = null, /** @type {{ exclusiveUse?: string, limitedUntil?: string }} */ { exclusiveUse, limitedUntil } = {}) {
    const back = until ?? this.firstBackAt(provider);
    const at = Number.isFinite(back) && back > 0 ? new Date(back).toISOString() : null;
    this.emitEvent('run.waiting_credits', {
      agent: agentName, step_id: stepId || null, provider, until: at, ...(reason ? { reason, next_attempt: at } : {}), ...(exclusiveUse ? { exclusive_use: exclusiveUse } : {}),
      ...(limitedUntil ? { limited_until: limitedUntil } : {}),
    });
    this.setStatus(this.orchestrator, 'waiting');
    const wait = { since: Date.now(), agent: agentName, provider, reason, nextAttempt: at };
    this.creditWaits.add(wait);
    try {
      const longest = exclusiveUse ? EXCLUSIVE_CHECK_MS : MAX_SLEEP_MS;
      const nap = () => sleep(Math.min(longest, Math.max(0, back - Date.now())), this.abort.signal);
      if (!reason) await nap();
      // the wait itself is the key: two agents can wait at once. A timer may end a moment early
      else do await this.asWait(wait, nap()); while (Date.now() < back && this.stillExclusive(exclusiveUse));
    } finally {
      this.creditWaits.delete(wait);
    }
    this.setStatus(this.orchestrator, 'active');
  },

  // when the first account of the provider is back (epoch ms)
  firstBackAt(provider) {
    const enabled = this.enabledAccounts(provider);
    return enabled.length ? Math.min(...enabled.map((a) => this.accountBackAt(provider, a.name))) : this.accountBackAt(provider, '');
  },

  // #262: the next entry of the agent's fallback chain, taken: the agent stays there for the run and
  // its next session records what it fell back from. false when the chain has none left.
  takeFallback(agentName, agent, def, stepId, err) {
    const next = this.nextFallback(agentName, agent);
    if (!next) return false;
    const from = `${agent.provider}:${agent.model}`;
    Object.assign(def, { provider: next.provider, model: next.model });
    this.ctx.agents[agentName] = { provider: next.provider, model: next.model };
    this.fallbackAt.get(agentName).pending = { from, reason: err.message };
    this.emitEvent('agent.fallback', { agent: agentName, step_id: stepId, from, to: `${next.provider}:${next.model}`, reason: err.message });
    return true;
  },

  // A failed turn of agentTurn. Out of credits / past its usage limit: the next account of the same
  // provider, else the next entry of the fallback chain (#262), else a wait for credits (#584: with
  // or without accounts), unless out of credits with no reset time in the future; each repeats the
  // turn in a fresh session (from the agent's handoff note). Anything else fails the turn as before.
  async recoverTurn(err, t) {
    if (this.retrospectiveTrigger) throw err;
    if (this.accountsV2) return this.recoverOnAccounts(err, t); // #912
    const { session, persistent, agentName, agent, def, providerType, stepId } = t;
    const quota = !this.abort.signal.aborted && isQuotaError(providerType, err.message);
    const moved = quota && (!!this.nextAccount(agentName, agent, session, providerType, err) || this.takeFallback(agentName, agent, def, stepId, err));
    const resets = (quotaResetAt(providerType, err.message) || 0) > Date.now();
    const wait = quota && !moved && (resets || !isCreditsOut(err.message));
    if (!moved && !wait) return this.failTurn(err, t);
    this.closeSession(session, 'failed');
    if (persistent) this.agentSessions.delete(agentName);
    if (wait) await this.waitForCredits(agentName, agent.provider, stepId);
    return this.agentTurn(agentName, t.prompt, t.turnOpts);
  },

  // a turn no other account, fallback or wait helps
  failTurn(err, { session, persistent }) {
    if (persistent) this.setStatus(session, 'error');
    else this.closeSession(session, 'failed');
    throw err;
  },
};

module.exports = {
  DEFAULT_COOLDOWN_MS,
  methods,
};
