// Desktop notifications: what deserves one and whether to show it. No Electron here: the service
// emits `notify` events ({ kind, event, title, body, target }) and the desktop layer shows them.
//
// Two kinds, each with its own setting:
//   run      a workflow run changed status (started, waiting on a human gate, succeeded, failed,
//            cancelled, interrupted); target = { runId, workflow }; or a push met a merge conflict
//            (event `conflict`); target = { view: 'backlog', projectId }; or a live roadmap refilled
//            itself or stopped refilling (#164, events refilled | empty | budget | failed); or an agent's
//            provider fell back to the next one of its chain (#262, event `fallback`)
//   session  an AI CLI in a Sessions terminal stopped and waits for the user; target = { terminalId }
//   po       the Backlog's Product Owner answered a question (#149); target = { view: 'backlog', projectId, openPO: true }
//   oracle   the Oracle acted on its own under the owner's Night watch (#123); target = { openOracle: true };
//            or a Night watch ended (its morning summary, #172); target = { view: 'nightwatch' }
//   run      #741 event `answers`: the person left a document whose writer waits for the interview's answers
//            (docAnswersNotice); target = { view: 'docs', item, document, runId }: it opens the document
//   project  #600: the deep analysis after "Activate" ended (events analysis-ready | analysis-failed);
//            target = { view: 'projects', projectId, keepUntilSeen: true, ready, retry?, text } (deepAnalysisNotice); no
//            setting silences it, and the notification center keeps it until it is read (store.js pruneNotifications);
//            #776: target.text { title, body: { key, params } } lets the center say it in the language it is read in
//
// Nothing is shown while the window is focused on the notice's run, session or Product Owner drawer.
// Titles and bodies are in the interface language (#329, packages/shared/i18n.js, set by
// packages/engine/service/areas/interface-language.js); what they quote (titles, messages, commands) is not translated.
// #417: the notification center keeps one item per run (isRunLifecycle marks the notices that update it), and a
// finished roadmap's notice (roadmapFinishedNotice) is translated too and opens the Roadmap.
// #573: a run that merged into the local base says whether it was pushed or stayed on this computer (mergedNotice).
// A run whose secret scan did not happen says so too (secretsNotice).

const {
  coded,
  t,
} = require('@craftorio/shared/i18n');

const SETTING = { oracle: 'notifyOracle', po: 'notifyPO', run: 'notifyRuns', session: 'notifySessions' };
// the event names (English, never translated); their words come from notify.status.*
// #548 partial: a run that ended with tasks of its issue not done (its message names them)
const STATUS_LABEL = { success: 'succeeded', failed: 'failed', cancelled: 'cancelled', interrupted: 'interrupted', partial: 'partial' };

const clip = (s, n = 180) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// #417: the notices of a run's lifecycle (its start, a gate's wait, its end), which the notification center
// keeps as ONE item per run, updated in place (packages/engine/service/areas/notifications.js). Marked here,
// not by their event name: a chain's paused notice is a `failed` run notice too, but an item of its own.
const lifecycleNotices = new WeakSet();
const RUN_LIFECYCLE_TYPES = [
  'run.cancelled',
  'run.failed',
  'run.interrupted',
  'run.partial',
  'run.started',
  'run.succeeded',
  'run.waiting',
];
const lifecycle = (n) => { lifecycleNotices.add(n); return n; };
const isRunLifecycle = (n) => !!n && typeof n === 'object' && lifecycleNotices.has(n);

// The notice for a run event, or null. `run`: { workflow, project (name or null), mock, title? }:
// the run's display title (#84) is shown with its workflow, "Title (workflow)".
// `gateLink(runId, approvalId)` (#226, packages/engine/domains/workspace/mobile-gates.js, set while phone gates are on): a gate's
// notice carries `url`, the signed link to that gate's phone page.
function runNotice(ev, run = {}, { gateLink } = {}) {
  const workflow = run.workflow || ev.workflow || t('notify.workflow');
  const name = () => (run.title ? `${run.title} (${workflow})` : workflow);
  const project = t('notify.project', { name: run.project || t('notify.none') }) + (run.mock ? t('notify.simulation') : '');
  const lines = (detail) => [project, detail && clip(detail)].filter(Boolean).join('\n');
  const notice = (event, title, detail) => ({
    kind: 'run', event, title, body: lines(detail), target: { runId: ev.run_id, workflow },
  });
  switch (ev.type) {
    case 'workflow.started':
      return lifecycle(notice('started', t('notify.run_started', { name: name() }), ev.resumed_from ? t('notify.resumed_from', { run: ev.resumed_from.run_id, step: ev.resumed_from.step }) : ''));
    case 'approval.requested': {
      // the gate's "What happened" line (#213), else its message
      const n = notice('waiting', t('notify.waiting', { name: name() }), ev.shape?.what || ev.brief?.headline || ev.message || t('notify.approval_needed', { step: ev.step_id }));
      if (gateLink && ev.approval_id) n.url = gateLink(ev.run_id, ev.approval_id);
      return lifecycle(n);
    }
    case 'workflow.finished': {
      const label = STATUS_LABEL[ev.status] || ev.status;
      const ok = ev.status === 'success' ? [mergedNotice(ev.summary), secretsNotice(ev.summary)].filter(Boolean).join(' ') : ev.error;
      const status = STATUS_LABEL[ev.status] ? t(`notify.status.${label}`) : label;
      return lifecycle(notice(ev.status === 'success' ? 'succeeded' : label, t('notify.run_finished', { status, name: name() }), ok));
    }
    // #276: the memory guard stopped the same command a second time in a step (the engine sets notify once)
    case 'process.killed':
      return ev.notify ? notice('memory', t('notify.memory_title', { name: name() }), t('notify.memory_body', {
        step: ev.step_id || t('notify.a_step'), command: ev.command_line, used: (ev.bytes / 1024 ** 3).toFixed(1), limit: (ev.limit_bytes / 1024 ** 3).toFixed(1),
      })) : null;
    // #262: an agent's provider ran out of credits or hit its usage limit; the turn moved on to the next one
    case 'agent.fallback':
      return notice('fallback', t('notify.fallback_title', { name: name() }), t('notify.fallback_body', {
        agent: ev.agent, step: ev.step_id || t('notify.a_turn'), from: ev.from, to: ev.to, reason: clip(ev.reason, 120),
      }));
    default:
      return accountNotice(ev, notice, name);
  }
}

// #573: a Local run's end says where its change is: pushed (push_main's output `pushed`), or kept on this
// computer with the Push action to send it; a project with no remote (`no_remote`): merged, nowhere to send it;
// origin already had it (`on_remote`): as pushed; a workflow with no push_main step: merged locally, not pushed yet
function mergedNotice(summary) {
  const merge = summary?.local_merge;
  if (!merge) return '';
  const out = summary.steps?.push_main?.output;
  if (out?.no_remote) return t('notify.merged_no_remote', { base: merge.base });
  if (out?.pushed === true || out?.on_remote) return t('notify.merged_pushed', { base: merge.base });
  if (out?.pushed === false) return t('notify.kept_local', { base: merge.base });
  return t('notify.merged_locally', { base: merge.base });
}

// A secret scan that did not happen (not installed, failed, timed out...; never one turned off or with nothing to
// scan): said at the end of a successful run, as its chat says it (run/secret-scan-step.js sayUncheckedSecrets)
function secretsNotice(summary) {
  const quiet = ['off', 'no_commits'];
  const scan = Object.values(summary?.steps || {}).map((s) => s?.output)
    .find((o) => o?.kind === 'secret_scan' && o.result === 'not_checked' && !quiet.includes(o.not_checked));
  if (!scan) return '';
  return t(scan.decision === 'send' ? 'notify.secrets_not_checked_sent' : 'notify.secrets_not_checked', { reason: t(`engine.secret_scan_reason_${scan.not_checked}`) });
}

// #926: the Run screen's words for a reason code (run.account_reason.*, run.account_wait.*); an unknown code: .other
const reasonWords = (group, code) => coded(`run.${group}`, code);

// #312: an account hit its usage limit and the turn moved to the provider's next account; or none is left.
// #926: with Accounts v2 the switch says why the new account was chosen (choice_reason) and the wait why it waits
// (reason, a code); never the provider's own message (the switch's `reason`, the wait's `message`) nor the next attempt's
// time, which the Run screen gives in the workspace's time zone.
function accountNotice(ev, notice, name) {
  if (ev.type === 'agent.account_switch') {
    const params = { agent: ev.agent, step: ev.step_id || t('notify.a_turn'), from: ev.from, to: ev.to };
    return notice('fallback', t('notify.account_switch_title', { name: name() }), ev.choice_reason
      ? t('notify.account_switch_why', { ...params, reason: reasonWords('account_reason', ev.choice_reason) })
      : t('notify.account_switch_body', params));
  }
  if (ev.type === 'run.waiting_credits' && ev.reason) {
    return notice('fallback', t('notify.account_wait_title', { name: name() }), t('notify.account_wait_body', {
      provider: ev.provider, reason: reasonWords('account_wait', ev.reason),
    }));
  }
  if (ev.type === 'run.waiting_credits') {
    return notice('fallback', t('notify.waiting_credits_title', { name: name() }), t('notify.waiting_credits_body', {
      provider: ev.provider,
    }));
  }
  return null;
}

// The notice for a run that died with the app (found at the next start).
function interruptedNotice({ runId, workflow, project, mock, title }) {
  return runNotice({ type: 'workflow.finished', run_id: runId, status: 'interrupted', error: t('notify.interrupted_body') }, { workflow, project, mock, title });
}

// The notice for a process of a finished run that keeps using CPU (#390, packages/engine/engine/memory-guard.js
// strayProcesses): it names the run and the command; memory:stopStray stops it. Opens the run.
function strayNotice({ pid, runId, commandLine, cpuShare } = {}) {
  return {
    kind: 'run', event: 'stray',
    title: t('notify.stray_title', { run: clip(runId || 'run', 60) }),
    body: clip(t('notify.stray_body', { pid, share: Math.round((Number(cpuShare) || 0) * 100), command: commandLine || t('notify.unknown_command') }), 240),
    target: { runId: runId || null },
  };
}

// The notice for a CLI waiting in a Sessions terminal.
function sessionNotice(terminalId, { title } = {}, message = '') {
  return {
    kind: 'session', event: 'waiting',
    title: t('notify.waiting', { name: clip(title || t('notify.cli_session'), 80) }),
    body: clip(message) || t('notify.session_body'),
    target: { terminalId },
  };
}

// The notice for a merge conflict met by Push / Update and push (#69): a `run` notice (same setting)
// whose target opens the project's Backlog, where "Resolve in a run" hands it to a workflow.
function pushConflictNotice({ project = {}, base, files = [], error } = {}) {
  const list = (files || []).map(String);
  return {
    kind: 'run', event: 'conflict',
    title: t('notify.conflict_title', { project: clip(project.name || project.id || 'project', 80) }),
    body: clip([list.length ? t('notify.conflict_files', { base: base || 'base', files: list.join(', ') }) : '', error].filter(Boolean).join(' ')) || t('notify.conflict_body'),
    target: { view: 'backlog', projectId: project.id || null },
  };
}

// The notice for a Product Owner's answer (#149): `message` is the answer recorded by
// packages/engine/domains/po/product-owner.js ask() ({ text, error, mode, issue }); `project`: { id, name }.
function productOwnerNotice({ project = {}, message = {} } = {}) {
  const name = clip(project.name || project.id || 'project', 80);
  const draft = message.mode === 'issue' && message.issue?.draft?.title;
  return {
    kind: 'po', event: message.error ? 'failed' : 'answered',
    title: t(message.error ? 'notify.po_failed' : 'notify.po_answered', { project: name }),
    body: clip(draft ? t('notify.po_draft', { title: draft }) : message.text) || t('notify.po_body'),
    target: { view: 'backlog', projectId: project.id || null, openPO: true },
  };
}

// The notice for an action the Oracle took without asking, under the Night watch (#123):
// { title, body, ok } from packages/engine/domains/oracle/oracle.js.
function oracleNotice({ title, body, ok = true } = {}) {
  return {
    kind: 'oracle', event: ok ? 'acted' : 'failed',
    title: clip(title || 'Oracle', 120),
    body: clip(body) || t('notify.oracle_body'),
    target: { openOracle: true },
  };
}

// The morning summary when a Night watch ends (#172): { ran, did, waits, safety, alarm } from
// packages/engine/domains/night/night-watch.js morningSummary; opens the Night watch screen.
function nightWatchNotice({ ran, did, waits, safety, alarm = false } = {}) {
  return {
    kind: 'oracle', event: alarm ? 'night-alarm' : 'night-summary',
    title: t(alarm ? 'notify.night_alarm' : 'notify.night_ended'),
    body: clip([did, waits, alarm ? safety : ran].filter(Boolean).join(' '), 240) || t('notify.night_body'),
    target: { view: 'nightwatch' },
  };
}

// #278: Self-healing findings the Oracle cannot answer while a budget pauses it (sent once per pause).
// `text`: the refusal's text (what paused it and when it resumes).
function findingsWaitingNotice({ text = '' } = {}) {
  return {
    kind: 'oracle', event: 'findings-waiting',
    title: t('notify.findings_title'),
    body: clip(t('notify.findings_body', { text }), 240),
    target: { view: 'nightwatch' },
  };
}

// #975: the served engine answered nothing for `length` from `at` on (a screen's words for both); `ended`: it was ended
// meanwhile and this is its next start. `work`: the names of what was in progress, '' when not known.
/** @param {{ at: string, length: string, work?: string, ended?: boolean }} stall */
function engineStallNotice({ at, length, work = '', ended = false }) {
  return {
    kind: 'oracle', event: 'engine-stalled',
    title: t('notify.stall_title', { length }),
    body: clip(`${t(ended ? 'notify.stall_ended' : 'notify.stall_body', { at, length })}${work ? ` ${t('notify.stall_work', { work })}` : ''}`, 400),
    target: { openOracle: true },
  };
}

// The notice for a run's chain (#134, packages/engine/service/areas/chain.js): `state` started | paused | done,
// `message` what happened; opens the run (paused: to resume or drop the chain), or the next run.
const CHAIN_TITLE = { done: () => t('notify.chain_done'), paused: () => t('notify.chain_paused'), started: () => t('notify.chain_started') };
function chainNotice({ runId, workflow, state, message, nextRunId = null } = {}) {
  return {
    kind: 'run', event: state === 'paused' ? 'failed' : 'finished',
    title: `${CHAIN_TITLE[state]?.() || t('notify.chain')}: ${clip(workflow || runId || 'run', 60)}`,
    body: clip(message) || t('notify.chain_body'),
    target: { runId: nextRunId || runId, workflow: workflow || null },
  };
}

// The notice for a live roadmap's refill (#164): `refill` is the roadmap's liveRefill ({ status,
// added, message }, packages/engine/domains/roadmap/live-roadmap.js); opens the project's Backlog.
const LIVE_TITLE = {
  added: (r) => t('notify.live_added', { count: r.added }),
  budget: () => t('notify.live_budget'),
  empty: () => t('notify.live_empty'),
  failed: () => t('notify.live_failed'),
};
function liveRoadmapNotice({ project = {}, refill = {} } = {}) {
  const title = (LIVE_TITLE[refill.status] || (() => t('notify.live')))(refill);
  return {
    kind: 'run', event: refill.status === 'added' ? 'refilled' : refill.status || 'refilled',
    title: `${title}: ${clip(project.name || project.id || 'project', 60)}`,
    body: clip(refill.message) || t('notify.live_body'),
    target: { view: 'roadmap', projectId: project.id || null },
  };
}

// The notice of a finished roadmap (#417, in the interface language): `project` { id, name }, `off` the
// disabled stages with work left (#284, left out, not done); opens the project's Roadmap.
function roadmapFinishedNotice({ project = {}, off = 0 } = {}) {
  const name = clip(project.name || project.id || 'project', 60);
  return {
    kind: 'run', event: 'succeeded',
    title: t('notify.roadmap_finished', { project: name }),
    body: off ? t('notify.roadmap_finished_left_out', { project: name, count: off }) : t('notify.roadmap_finished_body', { project: name }),
    target: { view: 'roadmap', projectId: project.id || null },
  };
}

// #600: the analyses of the deep analysis after "Activate", in the order they run and are shown
const DEEP_ANALYSES = ['security', 'quality', 'map'];

// #600: the notice that the deep analysis ended (in the interface language): `project` { id, name }, `analyses`
// { security, quality, map: { status: ready | failed, attention? } }. The body counts what the ready ones found (#721:
// with nothing found, a plain "nothing needs you", no invitation);
// target.ready lists them (in DEEP_ANALYSES order), target.retry is set when one failed; kept until seen.
function deepAnalysisNotice({ project = {}, analyses = {} } = {}) {
  const name = clip(project.name || project.id || 'project', 60);
  const ready = DEEP_ANALYSES.filter((id) => analyses[id]?.status === 'ready');
  const failed = DEEP_ANALYSES.some((id) => analyses[id]?.status === 'failed');
  const count = ready.reduce((n, id) => n + (Number(analyses[id].attention) || 0), 0);
  const projectId = project.id || null;
  // #721: nothing found is said plainly, never "0 things deserve attention: open the project to see them"
  const body = failed ? (count ? 'notify.deep_failed_body' : 'notify.deep_failed_body_none') : (count ? 'notify.deep_ready_body' : 'notify.deep_ready_body_none');
  const title = failed ? 'notify.deep_failed' : 'notify.deep_ready';
  return {
    kind: 'project', event: failed ? 'analysis-failed' : 'analysis-ready',
    title: t(title, { project: name }),
    body: t(body, { count }),
    // #776: the keys too: the notification center says it in the interface language of when it is read
    target: { view: 'projects', projectId, keepUntilSeen: true, ready, ...(failed ? { retry: { projectId } } : {}), text: { title: { key: title, params: { project: name } }, body: { key: body, params: { count } } } },
  };
}

// What the window shows, as reported by the UI: { focused, runId, terminalId, poProjectId, docRunId } (poProjectId:
// the project whose Product Owner drawer is open on the Backlog; #741 docRunId: the write-doc run whose document the
// Documents screen shows).
function normalizeContext(ctx) {
  const id = (v) => (typeof v === 'string' && v ? v : null);
  return {
    focused: !!ctx?.focused,
    runId: id(ctx?.runId),
    terminalId: id(ctx?.terminalId),
    poProjectId: id(ctx?.poProjectId),
    docRunId: id(ctx?.docRunId),
  };
}

function shouldNotify(notice, { settings = {}, context } = {}) {
  if (!notice) return false;
  if (settings[SETTING[notice.kind]] === false) return false;
  const ctx = normalizeContext(context);
  if (!ctx.focused) return true;
  const t = notice.target || {};
  if (t.openPO) return !(t.projectId && t.projectId === ctx.poProjectId);
  return !((t.runId && (t.runId === ctx.runId || t.runId === ctx.docRunId)) || (t.terminalId && t.terminalId === ctx.terminalId));
}

// #741 the person left a document whose writer waits for the interview's answers: one nudge that opens the
// document on the Documents screen (never the run), in its own project. `doc`: { runId, projectId, item, document, title }
function docAnswersNotice({ runId, projectId, item, document, title } = {}) {
  return {
    kind: 'run', event: 'answers',
    title: t('notify.doc_answers_title'),
    body: t('notify.doc_answers_body', { title: clip(title || item || '', 120) }),
    target: { view: 'docs', item: item || null, document: document || null, runId: runId || null, projectId: projectId || null },
  };
}

// ---- CLIs waiting in a terminal ---------------------------------------------------------------
// Explicit signals a CLI may write to ask for attention: OSC 9 (iTerm2/Windows Terminal style;
// `9;4;…` is a progress bar, not a message), OSC 777 notify, or a bell. Other OSC sequences (window
// title, colors…) also end with a BEL character, which is not a bell.
const OSC = /\x1b\](\d+);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
function attentionSignal(data) {
  let message = null;
  let found = false;
  const rest = String(data).replace(OSC, (_m, code, payload) => {
    if (code === '9' && !/^\d+(;|$)/.test(payload)) { found = true; message ??= payload; }
    if (code === '777' && payload.startsWith('notify;')) {
      found = true;
      const [, title, body] = payload.split(';');
      message ??= [title, body].filter(Boolean).join(': ');
    }
    return '';
  });
  if (!found && !rest.includes('\x07')) return null;
  return { message: message || '' };
}

// The text lines a terminal output leaves on screen, roughly: escape sequences removed, cursor moves
// to another line (TUIs redraw that way) and carriage returns taken as line breaks.
function screenLines(raw) {
  return String(raw)
    .replace(OSC, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*([@-~])/g, (_m, final) => ('HfBEd'.includes(final) ? '\n' : ''))
    .replace(/\x1b[@-_]/g, '')
    .replace(/\r/g, '\n')
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '')
    .split('\n').map((l) => l.trim()).filter(Boolean);
}

// While working, Claude Code and Codex show "esc to interrupt" next to their spinner.
const WORKING = /\besc to interrupt\b|\bctrl\+c to (interrupt|cancel)\b/i;
// A line that asks the user for something: a question, a yes/no, a numbered choice, an empty input
// box (Claude's "│ >", Codex's "›"), Claude's idle footer ("? for shortcuts"), "press enter".
const PROMPTS = [
  /\?\s*[)\]│|]?\s*$/,
  /[([]\s*y(es)?\s*\/\s*n(o)?\s*[)\]]/i,
  /^[│|]?\s*(do you want|would you like|allow|approve)\b/i,
  /^[│|]?\s*[❯›>]\s*\d+[.)]\s/,
  /^[│|]?\s*[❯›>]\s*[│|]?$/,
  /^\?\s+for shortcuts/i,
  /\bpress enter\b/i,
  /^[│|]?\s*(enter|type)\b.*:\s*$/i,
];

// The prompt-like line at the end of a terminal's output (its last lines), or null: none, or the
// CLI still says it is working.
function promptLine(raw, last = 12) {
  const lines = screenLines(raw).slice(-last);
  if (lines.some((l) => WORKING.test(l))) return null;
  for (let i = lines.length - 1; i >= 0; i--) if (PROMPTS.some((re) => re.test(lines[i]))) return lines[i];
  return null;
}

// Watches terminals for a CLI that stopped and waits for the user. After the user types in a
// terminal, the CLI works (output keeps coming: text, spinners, timers). It is waiting when an
// attention signal arrives, or when the output goes quiet for `idleMs` with a prompt-like line at
// its end (a quiet tool call without one is still work). onWaiting(id, info, message) is called
// once, and again only after the user types again.
const TAIL = 8000;
class WaitDetector {
  constructor({ idleMs = 8000, onWaiting, timers = { setTimeout, clearTimeout } }) {
    this.idleMs = idleMs;
    this.onWaiting = onWaiting;
    this.timers = timers;
    this.terms = new Map();
  }

  watch(id, info = {}) { this.terms.set(id, { info, armed: false, timer: null, tail: '' }); }

  input(id) {
    const t = this.terms.get(id);
    if (!t) return;
    t.armed = true;
    t.tail = '';
    this.stopTimer(t);
  }

  output(id, data) {
    const t = this.terms.get(id);
    if (!t?.armed) return;
    const signal = attentionSignal(data);
    if (signal) return this.fire(id, t, signal.message);
    t.tail = (t.tail + data).slice(-TAIL);
    this.stopTimer(t);
    t.timer = this.timers.setTimeout(() => {
      t.timer = null;
      const line = promptLine(t.tail);
      // an empty input box says nothing: the default message is better
      if (line != null) this.fire(id, t, /^[│|]?\s*[❯›>]\s*[│|]?$|^\?\s+for shortcuts/i.test(line) ? '' : line);
    }, this.idleMs);
  }

  close(id) {
    const t = this.terms.get(id);
    if (t) this.stopTimer(t);
    this.terms.delete(id);
  }

  closeAll() { for (const id of [...this.terms.keys()]) this.close(id); }

  stopTimer(t) {
    if (t.timer) this.timers.clearTimeout(t.timer);
    t.timer = null;
  }

  fire(id, t, message) {
    this.stopTimer(t);
    t.armed = false;
    this.onWaiting(id, t.info, message);
  }
}

module.exports = {
  attentionSignal,
  chainNotice,
  DEEP_ANALYSES,
  deepAnalysisNotice,
  docAnswersNotice,
  engineStallNotice,
  findingsWaitingNotice,
  interruptedNotice,
  isRunLifecycle,
  liveRoadmapNotice,
  nightWatchNotice,
  normalizeContext,
  oracleNotice,
  productOwnerNotice,
  promptLine,
  pushConflictNotice,
  roadmapFinishedNotice,
  RUN_LIFECYCLE_TYPES,
  runNotice,
  sessionNotice,
  shouldNotify,
  strayNotice,
  WaitDetector,
};
