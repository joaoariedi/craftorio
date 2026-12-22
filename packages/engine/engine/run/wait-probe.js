// @ts-check
// What a `wait:` step's probe result means (split from transitions.js, #397, which keeps `pollStep`): the state
// compared with what the agent last saw (`comparedWithLastTurn`: pr_changes news, pr_checks' failure already
// handed over), the action it takes (`probeAction`: poll, re-run, finish with wait.output / infra_output /
// no_trigger_output, or call the agent), the engine's own re-run of jobs a runner lost (`rerunFailedJobs`) and #447's
// wait after the developer's CI fix push (`afterFixPush`: no agent while the new head's checks run). #646: what a
// `pr_checks` wait waits for and since when, and a platform that stopped answering (`noteChecksWait`: checks queued with
// nothing moving; `checksNeverStarted`: no check at all), told apart from a red and from checks that only take long.
// transitions.js spreads `waitProbeMethods` into its methods.

'use strict';

const { render } = require('./templates');
const { validateSchema } = require('./outputs');
const { loopConfig, parseDuration } = require('./load');
const { WAIT_ADVICE_KEYS } = require('../pr-watcher');
const { waitAdvice } = require('@craftorio/shared/oracle-advice-contract');

// #729: what a person can do at a waiting state (keep waiting, or stop the run)
const WAIT_OPTIONS = [
  { id: 'wait', label: 'Keep waiting' },
  { id: 'stop', label: 'Stop the run' },
];

// #397: the pr_checks states that hand a failure over to the agent (after them, only a change of the PR/MR calls it again)
const CHECK_FAILURES = ['failed', 'runner_failed'];
// A PR/MR with no check yet is polled this long after the agent's last turn, then the agent is called (`wait.grace`; #184: only with a PR trigger, ciRunsOnPrs).
const DEFAULT_WAIT_GRACE = '10m';
// #447: polls after a delegation with the PR/MR's head unchanged before the agent is called (the fix never reached it)
const FIX_PUSH_POLLS = 3;
// #646: checks only queued, with nothing moving on the platform for this long, are said as that (the wait goes on)
const QUEUE_STUCK_MS = 60 * 60e3;

// #646: the clocks of a `pr_checks` wait that starts now (an agent just pushed): the grace of "no check yet" and loopWait's
const waitFromNow = () => ({ lastAgentAt: Date.now(), blindSince: Date.now() });

const waitProbeMethods = {
  // What pollStep does with the probe's (compared) state → { action: poll | rerun | output | agent, output, finishKey }.
  // `output`: the agent's last output with wait.output / infra_output / no_trigger_output over it, validated.
  // #402: a result with a snapshot goes to the PR watcher (../pr-watcher.js watchPr), which keeps its own memory.
  async probeAction(step, st, r, state, { target = '' } = {}) {
    const w = step.wait;
    const grace = w.grace ?? DEFAULT_WAIT_GRACE;
    let action = 'agent';
    let output = null;
    // the agent's last output with the given fields over it (templates see `probe`: { state, detail })
    let finishKey = null; // #402: the wait.* key the output came from, for the decision log
    const finishWith = (key) => {
      finishKey = key;
      const scope = { ...this.ctx, output: st.output, probe: { state, detail: r.detail || state } };
      const { checks_not_started: _old, ...last } = st.output || {}; // #646: said of this read only
      const out = { ...last, ...Object.fromEntries(Object.entries(w[key]).map(([k, v]) => [k, typeof v === 'string' ? render(v, scope) : v])) };
      const errs = validateSchema(out, step.output_schema);
      if (!errs.length) return out;
      this.emitEvent('log', { level: 'warn', message: `${step.id}: wait.${key} does not match the output schema (${errs.join('; ')}); calling the agent` });
      return null;
    };
    if (r.snapshot) ({ action, output } = await this.watchPr(step, st, r, { target, grace, finishWith }));
    // #397: a check failed while others run (failing): its log is not served yet, wait for the whole CI run
    else if (state === 'pending' || state === 'unchanged' || state === 'failing') action = 'poll';
    else if (state === 'runner_failed') action = await this.rerunFailedJobs(step, st, r);
    else if (state === 'none') ({ action, output } = this.noCheckYet(w, st, grace, finishWith)); // #184
    else if (state === 'passed' && w.output) output = finishWith('output');
    // CI cannot run at all (the Actions quota ran out): no agent turn or fix round helps
    else if (state === 'quota_exhausted' && w.infra_output) output = finishWith('infra_output');
    // the grace is over with no check at all: said as that (#621 a draft: the project's CI seems to skip drafts; #646)
    if (state === 'none' && action === 'agent' && !output) output = this.checksNeverStarted(step, st, r, { grace, finishWith });
    if (output) action = 'output';
    action = this.afterRestack(st, this.holdForStackParent(step, st, action, r), r, state);
    action = this.afterFixPush(step, st, r, action);
    if (state === 'none' && action === 'agent' && !r.said) r.detail = `${r.detail}, ${grace} after your last turn`;
    // #397: the failure handed over (or re-run: GitHub may still show it failed on the next poll) is the baseline;
    // the agent is called again only when the PR/MR changes
    if (!r.snapshot && ['agent', 'rerun'].includes(action) && w.probe === 'pr_checks' && CHECK_FAILURES.includes(state)) st.probeBaseline = r.fingerprint ?? null;
    return { action, output, finishKey };
  },

  // #646: a pr_checks wait whose grace is over with no check on the head commit. A draft: draftNoChecks (#621). Else the
  // agent looks once per head (a push that never arrived, a CI turned off); still none after it → wait.infra_output with
  // `checks_not_started`, so the gate says that no check started, never that the CI did not pass. null: the agent's turn.
  checksNeverStarted(step, st, r, { grace, finishWith }) {
    if (step.wait.probe !== 'pr_checks') return null;
    let out = this.draftNoChecks(step, r, finishWith);
    const head = r.snapshot?.head ?? r.head ?? 'head';
    if (!out && step.wait.infra_output && st.noChecksSeen === head) {
      Object.assign(r, { detail: `no check started on the pull request in ${grace} after its last push`, said: true });
      Object.assign(r, { reason: r.detail, reason_key: null });
      out = finishWith('infra_output');
    }
    st.noChecksSeen = head;
    return out && { ...out, checks_not_started: true };
  },

  // #646: one read of a pr_checks wait → { since } (ISO): when the run began to wait for this head's checks; {} when the
  // wait ends here (an agent, an output). A read that finds them queued or running stops loopWait's clock (blindSince): the wait
  // has no end while they work. Checks only queued, with nothing moving for QUEUE_STUCK_MS: the reason (the screen's)
  // and one warning say it with the link, and the run goes on waiting.
  noteChecksWait(step, st, r, { action, state, target }) {
    if (step.wait.probe !== 'pr_checks') return {};
    st.lastRead = r.reason || r.detail || state; // what the gate says when no read could be acted on
    if (!['poll', 'rerun'].includes(action)) { st.checksWait = null; return {}; }
    const head = r.snapshot?.head ?? r.head ?? null;
    const now = Date.now();
    // a run recovered in this wait knows since when, not the head (resume.js seedRecovery)
    if (!st.checksWait || (st.checksWait.head !== undefined && st.checksWait.head !== head)) st.checksWait = { since: now };
    const wait = Object.assign(st.checksWait, { head });
    const handed = state === 'unchanged' || r.reason_key === 'run.watcher_handed';
    if (!handed && state !== 'none') st.blindSince = null;
    this.noteStuckQueue(step, wait, r, target, now);
    return { since: new Date(wait.since).toISOString() };
  },

  // #729: the Oracle's advice on a waiting state (pr-watcher.js WAIT_ADVICE_KEYS) → { oracleAdvice } for the step.probe
  // event, {} otherwise. No model call: "nothing to decide yet" until the step's loop max_duration passes, then a real
  // option (stop). One `oracle.advice` (key 'wait') is emitted when the advice's state changes, not on every poll;
  // the wait ending emits one with `cleared` (no advice), so the screens drop it.
  noteWaitAdvice(step, st, r) {
    if (!r.reason_key || !WAIT_ADVICE_KEYS.includes(r.reason_key)) {
      if (st.waitAdviceState) this.emitEvent('oracle.advice', { key: 'wait', step_id: step.id, cleared: true, oracleAdvice: null });
      st.waitAdviceState = null;
      return {};
    }
    const limitMs = parseDuration(loopConfig(step).max_duration, null);
    const since = st.checksWait?.since ?? Date.now();
    const oracleAdvice = waitAdvice({ reason_key: r.reason_key, reason: r.reason || r.detail, waitedMs: Date.now() - since, limitMs: limitMs ?? undefined, options: WAIT_OPTIONS });
    const mark = `${r.reason_key}:${oracleAdvice.state}`;
    if (st.waitAdviceState !== mark) {
      st.waitAdviceState = mark;
      this.emitEvent('oracle.advice', { key: 'wait', step_id: step.id, reason_key: r.reason_key, oracleAdvice });
    }
    return { oracleAdvice };
  },

  noteStuckQueue(step, wait, r, target, now) {
    const jobs = r.snapshot?.jobs || [];
    const left = jobs.filter((j) => j.status !== 'completed');
    const mark = JSON.stringify(jobs.map((j) => [j.name, j.status, j.conclusion]));
    if (wait.mark !== mark || !left.length || left.some((j) => j.status !== 'queued')) {
      Object.assign(wait, { mark, movedAt: now, stuckSaid: false });
      return;
    }
    if (now - wait.movedAt < QUEUE_STUCK_MS) return;
    const link = left.find((j) => j.url)?.url || target;
    r.reason = `${left.length} of ${jobs.length} checks queued and nothing moved on the platform for ${Math.round((now - wait.movedAt) / 60e3)} min: ${link}`;
    r.reason_key = 'run.watcher_queue_stuck';
    if (wait.stuckSaid) return;
    wait.stuckSaid = true;
    this.emitEvent('log', { level: 'warn', kind: 'checks_stuck', step_id: step.id, message: `${step.id}: ${r.reason}. Nothing is red; the run goes on waiting.` });
  },

  // #447: the polls of a pr_checks wait after a delegation (the developer's CI fix, st.delegate_result kept for the
  // agent's prompt): the watcher's action stands (a poll while the new head's checks run, the re-run of an
  // infrastructure failure, the agent for a failure with its log). A head that did not move for FIX_PUSH_POLLS polls
  // (nothing pushed, or the platform never showed it) calls the agent; finished by the check, the result is dropped.
  afterFixPush(step, st, r, action) {
    const head = r.snapshot?.head ?? r.head ?? null;
    const before = st.probeHead ?? null;
    if (head) st.probeHead = head;
    if (!st.delegate_result || step.wait.probe !== 'pr_checks') return action;
    const fix = (st.fixPush ??= { head: before, polls: 0, moved: false });
    if (head && head !== fix.head) fix.moved = true;
    if (action === 'output') {
      st.delegate_result = null;
      st.fixPush = null;
      return action;
    }
    if (action !== 'poll' || fix.moved || !head || !fix.head) return action;
    if (++fix.polls < FIX_PUSH_POLLS) return action;
    r.detail = `the developer's fix did not reach the PR/MR: its head is still ${head} after ${fix.polls} checks (${r.detail || r.state})`;
    Object.assign(r, { reason: r.detail, reason_key: null });
    return 'agent';
  },

  // pr_changes: news = the PR/MR differs from what the agent saw at the end of its last turn
  // #397 pr_checks: news = a failure other than the one last handed over (st.probeBaseline, set by probeAction); any
  // other fingerprint drops the baseline (a re-run or a new commit started), so the next failure is news again
  comparedWithLastTurn(w, st, r) {
    if (w.probe === 'pr_checks' && st.probeBaseline && r.fingerprint !== undefined) {
      if (r.fingerprint !== st.probeBaseline) st.probeBaseline = null;
      else if (CHECK_FAILURES.includes(r.state)) {
        r.detail = `the same failure as the one already handed over, nothing changed since (${r.detail})`;
        return 'unchanged';
      }
      return r.state;
    }
    if (w.probe !== 'pr_changes' || r.fingerprint === undefined || ['merged', 'closed', 'error'].includes(r.state)) return r.state;
    if (st.probeBaseline && r.fingerprint === st.probeBaseline) return 'unchanged';
    r.detail = st.probeBaseline ? `the PR/MR changed since your last turn (${r.detail})` : `the PR/MR could not be compared with your last turn (${r.detail})`;
    return 'changed';
  },

  // #397 pr_checks `runner_failed`: the engine re-runs the failed jobs itself (r.reruns, gh run rerun --failed), once
  // per head commit and step visit → 'rerun' (keep waiting); a second runner failure, or a re-run that cannot start,
  // → 'agent'. A simulated run's machine runs nothing.
  async rerunFailedJobs(step, st, r) {
    const key = r.head || 'head';
    if (st.runnerRerun === key || !r.reruns?.length) {
      r.detail = `${r.detail}; the engine already re-ran the failed jobs once`;
      return 'agent';
    }
    st.runnerRerun = key;
    for (const c of r.reruns) {
      const shown = [c.cli, ...c.args].join(' ');
      const res = await this.machine.prCommand(c);
      this.emitEvent('log', { level: res.exit_code ? 'warn' : 'info', step_id: step.id, message: `${step.id}: ${shown} (runner failure, not the code)${res.exit_code ? `: failed (${String(res.output || '').split('\n')[0]})` : ''}` });
      if (res.exit_code) {
        r.detail = `${r.detail}; the engine could not re-run the failed jobs (${shown}: ${String(res.output || '').split('\n')[0]})`;
        return 'agent';
      }
    }
    r.detail = `${r.detail}; the engine re-ran the failed jobs and keeps waiting`;
    return 'rerun';
  },
};

module.exports = {
  DEFAULT_WAIT_GRACE,
  QUEUE_STUCK_MS,
  waitFromNow,
  waitProbeMethods,
};
