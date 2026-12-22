// Service area: resuming a run from a step (Resume from step…, the supervisor's recommendations)
// and the work an ended run kept (#112): the commits of its kept worktree and the kept-work question
// (#170: its own commits, on its branch once the folder is gone (#202), how stale they are, Resume the old run / Start from scratch), and whether
// the owner may confirm a human gate's earlier approval. Never goes past a human gate on its own.

const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('../../engine/workflow');
const { inputsRead } = require('../../engine/run/templates');
const { isAnyQuotaError } = require('../../engine/providers');
const { displayName } = require('@craftorio/shared/display-name');
const I18n = require('@craftorio/shared/i18n');
const runs = require('../../domains/run/runs');
const { projectBaseBranchNow, readProject } = require('../../domains/project');
const { startStep } = require('@craftorio/shared/run-progress-model');
const sessionCache = require('@craftorio/shared/session-cache');
const { issueKeyOf } = require('@craftorio/shared/roadmap-model');
const { sameWork } = require('../../engine/work-item');
const supervisor = require('../../domains/supervisor/supervisor');
const {
  normalizeAdvice,
  simulatedBannerAdvice,
} = require('../../domains/oracle/oracle-advice');
const { gitOut } = require('../common');

// #799: the inputs a resume may change, when the workflow declares them. No other: an input like
// `validation` decides whether a run meets a human gate, and a resume never goes past one.
const RESUME_INPUTS = [
  'developer_effort',
  'developer_model',
];
// #368 a run that ended paused; #789 `resumed`: a paused run a later run continued
const PAUSED_ENDS = new Set(['paused', 'resumed']);
const offeredInputs = (wf) => Object.keys(wf.inputs || {}).filter((k) => RESUME_INPUTS.includes(k));

// #799: whether a workflow's agent setting (its model, its effort) reads one of these inputs
const readsInput = (value, names) => inputsRead(value).some((x) => names.includes(x));

// #799: the agent's setting (its model, its effort) that reads an input, or undefined
const settingReading = (wf, agent, key) => ['model', 'effort'].find((s) => readsInput(wf.agents?.[agent]?.[s], [key]));

// #799: the value an input stood for in the run: an agent override (the run's choice, or a fallback
// it took) is applied over the inputs, so the agent ran on the override's value, not the input's.
// RESUME_INPUTS are the developer's: another agent reading one (the mapper) may have fallen back
// alone, and that says nothing of what the developer ran on. Without a developer reading it, the
// first reader stands for the input. A blank override (effort: '') is the provider's default, which
// the inputs call `default`.
function inputInEffect(spec, wf, key) {
  const readers = Object.keys(wf.agents || {}).filter((agent) => settingReading(wf, agent, key));
  const agent = readers.includes('developer') ? 'developer' : readers[0];
  const override = spec.agentOverrides?.[agent]?.[settingReading(wf, agent, key)];
  return override == null ? spec.inputs[key] ?? wf.inputs?.[key]?.default : override || 'default';
}

// #29: a resume with no step recorded starts where a new run with these inputs starts (code_first → warm_up)
const firstStep = (wf, values) => startStep({ steps: wf.steps, inputs: wf.inputs, values });

// #799: the line of a run's error that says a provider's limit stopped it, or null. A CLI's message
// may end in |<epoch>, when the limit resets.
const quotaLine = (text) => String(text || '').split('\n').map((l) => l.replace(/\|\d+\s*$/, '').trim()).find((l) => isAnyQuotaError(l)) || null;

// #799: what changing `inputs` on a resume does to what the failed run recorded. An agent override
// (the run's choice, or a fallback it took) is applied over the inputs, so the part of it that an
// input now decides goes. A fallback's provider goes with its model, and the agent's conversation
// with it: that one lives on the fallback's provider, so the agent starts from its handoff note.
function withChangedInputs(spec, wf, inputs) {
  const names = Object.keys(inputs || {});
  if (!names.length) return { agentOverrides: spec.agentOverrides, sessions: spec.sessions, notices: [] };
  const decided = (value) => readsInput(value, names);
  const sessions = { ...spec.sessions };
  const left = Object.entries(spec.agentOverrides || {}).map(([agent, override]) => {
    const def = wf.agents?.[agent];
    const kept = { ...override };
    if (decided(def?.effort)) delete kept.effort;
    if (decided(def?.model)) {
      delete kept.model;
      if (kept.provider) { delete kept.provider; delete sessions[agent]; }
    }
    return [agent, kept];
  }).filter(([, kept]) => Object.keys(kept).length);
  const changes = names.map((k) => [k, inputInEffect(spec, wf, k)]).filter(([k, was]) => inputs[k] !== was).map(([k, was]) => `${k}: ${was ?? '(none)'} → ${inputs[k]}`);
  return {
    agentOverrides: left.length ? Object.fromEntries(left) : null,
    sessions,
    notices: changes.length ? [{ level: 'info', message: `Inputs changed on this resume: ${changes.join(', ')}.` }] : [],
  };
}

module.exports = (ctx) => {
  // The work a run's worktree holds (#170), or null when neither its folder nor its branch is left
  // (#202: an ended run keeps its branch, not its folder; the branch is then read in the repository):
  // commits: the run's own commits, i.e. not reachable from the local base branch, its remote one or
  // the commit the worktree started from (merged or unpushed commits of the base are not the run's);
  // behind: how many commits the local base has gained since the run's fork point;
  // changed: the files the run changed since its fork point;
  // conflicts: the files the run changed that the base changed too since then.
  // #579: the branch the run's project works on (its saved Base branch, else `repo`'s default branch), or null
  function baseOfRun(runId, repo) {
    const r = runs.findRun(ctx.ws.runs, runId);
    let project = null;
    try { project = r?.projectId ? readProject(ctx.ws.projects, r.projectId) : null; } catch { /* a project removed since */ }
    return projectBaseBranchNow(project, gitOut, repo);
  }

  function runWorktreeWork(runId) {
    const events = supervisor.readEvents(ctx.runFolder(runId));
    const ready = events.find((e) => e.type === 'worktree.ready');
    if (!ready?.dir) return null;
    let dir = ready.dir;
    let head = 'HEAD';
    const exists = (ref) => gitOut(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null;
    if (!fs.existsSync(dir)) {
      const branch = events.filter((e) => e.type === 'worktree.removed' || e.type === 'worktree.kept').pop()?.branch;
      if (!branch || !ready.repo || !fs.existsSync(ready.repo)) return null;
      dir = ready.repo;
      head = `refs/heads/${branch}`;
      if (!exists(head)) return null;
    }
    // #579: a worktree that recorded no base: the branch the run's project works on (projectBaseBranchNow), never `main`
    const name = String(ready.base || '').replace(/^origin\//, '') || baseOfRun(runId, ready.repo || dir) || '';
    const local = name && exists(`refs/heads/${name}`) ? `refs/heads/${name}` : null;
    const exclude = [local, name && `refs/remotes/origin/${name}`, !ready.reused && ready.commit].filter((ref) => ref && exists(ref));
    if (!exclude.length) return null;
    const commits = Number(gitOut(dir, ['rev-list', '--count', head, '--not', ...exclude])) || 0;
    const fork = local ? gitOut(dir, ['merge-base', head, local]) : null;
    if (!fork) return { commits, base: name || null, behind: 0, changed: [], conflicts: [] };
    const files = (args) => (gitOut(dir, ['diff', '--name-only', ...args]) || '').split('\n').filter(Boolean);
    const behind = Number(gitOut(dir, ['rev-list', '--count', `${fork}..${local}`])) || 0;
    const onBase = behind ? new Set(files([fork, local])) : new Set();
    const changed = files([fork, head]);
    return { commits, base: name, behind, changed, conflicts: changed.filter((f) => onBase.has(f)) };
  }

  // #691: the runs of one piece of work, oldest first: the runs it resumed (workflow.started resumed_from), itself,
  // then the runs that resumed it (runs.findRun's resumedBy, #384), at most 30
  // a run's events, none for a run folder that is gone (a run removed since)
  const eventsOf = (id) => {
    try { return supervisor.readEvents(ctx.runFolder(id)); } catch { return []; }
  };
  function resumeChain(runId) {
    const back = [];
    let id = String(runId);
    while (id && back.length < 30 && !back.includes(id)) {
      back.unshift(id);
      id = eventsOf(id).find((e) => e.type === 'workflow.started')?.resumed_from?.run_id || null;
    }
    const chain = [...back];
    let next = runs.findRun(ctx.ws.runs, runId)?.resumedBy?.runId;
    while (next && chain.length < 30 && !chain.includes(next)) {
      chain.push(next);
      next = runs.findRun(ctx.ws.runs, next)?.resumedBy?.runId;
    }
    return chain;
  }

  // #691: the last local merge of the work (worktree.merged) a run of its chain recorded: { runId, commit, base } or null
  function landedMerge(chain) {
    for (const id of [...chain].reverse()) {
      const merged = eventsOf(id).findLast((e) => e.type === 'worktree.merged' && e.commit);
      if (merged) return { runId: id, commit: merged.commit, base: merged.base || null };
    }
    return null;
  }

  // #691: what resuming this run would redo: another run resumed it already (`by`, the newest of the runs that did), or
  // its change already landed on the base (a merge by another run of its chain, or by itself in a run that ended
  // well; a run that merged and failed after, its push, resumes to finish). { runId, by, status, commit, base } or null
  function landedWork(runId) {
    const r = runs.findRun(ctx.ws.runs, runId);
    if (!r) return null;
    const chain = resumeChain(runId);
    const later = chain.slice(chain.indexOf(String(runId)) + 1);
    const merge = landedMerge(chain);
    const mergedElsewhere = merge && (merge.runId !== r.runId || r.status === 'success');
    if (!later.length && !mergedElsewhere) return null;
    const by = later.at(-1) || null;
    return { runId: r.runId, by, status: by ? runs.findRun(ctx.ws.runs, by)?.status || null : r.status, ...(mergedElsewhere ? { commit: merge.commit, base: merge.base, mergedBy: merge.runId } : {}) };
  }

  // #691: the question a resume of such a run answers, like run:start's kept-work question: { title, text } in the
  // interface language, and `error` the same text in English (an automated resume cannot ask: it is refused with it)
  function landedQuestion(w) {
    const words = (lang) => {
      const say = (key) => I18n.t(`kept_work_dialog.${key}`,{ run: w.runId, by: w.by, status: w.status, commit: String(w.commit || '').slice(0, 7), base: w.base || '', merged_by: w.mergedBy }, lang);
      const what = w.by ? say(w.commit ? 'landed_resumed_merged' : 'landed_resumed') : say('landed_merged');
      return { title: say(w.by ? 'landed_title_resumed' : 'landed_title_merged'), text: `${what} ${say('landed_again')}` };
    };
    const shown = words(I18n.getLanguage());
    return { ...shown, error: words('en').text };
  }

  // A run still active here, or in another process (#7), is never resumed
  function refuseRunning(id) {
    if (ctx.runIsLive(id)) throw new Error('The run is still active: wait for it to end (or stop it) before resuming it.');
    if (ctx.runAlive(id)) throw new Error(`Run ${id} is still running in another process (an app window or a terminal, #7): resume it once it has stopped, or stop it first.`);
  }

  // #691: a resume of `runId` → { answer } when it is not confirmed and landedWork names something (the owner's
  // channel, `ask`, gets the question { confirm, title, landed, runId }; automation is refused with it), else
  // { seed }: the resume's `landed`, the merge its chain recorded (run/resume.js landedAlready), or nothing
  function landedGate(runId, confirmed, ask) {
    const landed = ctx.ws ? landedWork(runId) : null;
    if (landed && !confirmed) {
      const q = landedQuestion(landed);
      if (!ask) throw Object.assign(new Error(q.error), { runId: landed.by || landed.runId });
      return { answer: { confirm: q.text, title: q.title, landed, runId: landed.by || landed.runId } };
    }
    return { seed: landed?.commit ? { landed: { runId: landed.mergedBy, commit: landed.commit } } : {} };
  }

  // The commits a run made itself in its kept worktree (0: none, or no worktree left).
  function runWorktreeCommits(runId) {
    return runWorktreeWork(runId)?.commits || 0;
  }

  // When a run started, from its id (YYYYMMDD-HHMMSS-…): "10:38" today, "2026-09-30 10:38" before.
  function runTime(runId) {
    const m = String(runId).match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/);
    if (!m) return null;
    const now = new Date();
    const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    return `${m[1] + m[2] + m[3] === today ? '' : `${m[1]}-${m[2]}-${m[3]} `}${m[4]}:${m[5]}`;
  }

  // Where and why an ended run stopped, from its events (#288): the step it stopped at, the steps it
  // finished, a human gate left waiting, a limit that stopped it: one of the run's own (limit.exceeded)
  // or a provider's (#799, providerLimit: no event says so, only the message the run failed with).
  function runStop(runId) {
    let stoppedAt = null;
    let gate = null;
    let limit = null;
    let failure = null;
    let end = null;
    const done = new Set();
    const events = supervisor.readEvents(ctx.runFolder(runId));
    const ts = events.map((e) => Date.parse(e.ts)).filter(Number.isFinite);
    let next = null; // #691: the step a finished one routed to, not started yet (a limit stops the run in between)
    for (const ev of events) {
      if (ev.type === 'step.started') { stoppedAt = ev.step_id; gate = null; next = null; }
      else if (ev.type === 'step.transition' && done.has(ev.from) && !failure) next = ['end', 'fail'].includes(ev.to) || ev.to === ev.from ? null : ev.to;
      else if (ev.type === 'step.finished' && !ev.error) { done.add(ev.step_id); limit = null; failure = null; next = null; }
      else if (ev.type === 'step.finished') failure = ev.output?.error || null;
      else if (ev.type === 'approval.requested') gate = { id: ev.approval_id, step: ev.step_id || stoppedAt };
      else if (ev.type === 'approval.resolved') { gate = null; limit = null; }
      else if (ev.type === 'limit.exceeded') limit = ev.limit || 'a limit';
      else if (ev.type === 'workflow.finished') end = ev;
    }
    const provider = !limit && end?.status !== 'success' ? quotaLine(end?.error) || quotaLine(failure) : null;
    // an interrupted run has no summary: its time is its events' span, not the time since it started
    return { stoppedAt: gate?.step || next || stoppedAt, gate, limit: limit || provider, providerLimit: !!provider, done, spanMs: ts.length ? Math.max(...ts) - Math.min(...ts) : 0 };
  }

  const money = (n) => `US$${(Number(n) || 0).toFixed(2)}`;
  const spentTime = (ms) => {
    const min = Math.floor((Number(ms) || 0) / 60000);
    return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
  };

  // The kept-work question for a run (#170, redone in #288), the same wherever a start would redo its
  // work (roadmap Retry and pause, the queue, Start on an issue): why and where the old run stopped,
  // what it did, what is left and what it cost; the commit counts and file names in `details`.
  // Resume (at `stoppedAt`, at once) is the primary choice when the old run has commits of its own,
  // Start over (with what it spends again) only when it has none.
  // { runId, stoppedAt, commits, issues, title, message, details, choices: [{ id, label, line, title, primary }], recommended, text,
  //   error: { title, text } (the English of title and text, for errors) }
  function keptWorkQuestion(r, asked, work) {
    const numbers = asked.map((i) => Number(i?.number ?? i)).filter(Boolean);
    const own = new Set((r.issues || []).map((i) => Number(i.number)));
    const names = (list) => list.map((n) => `#${n}`).join(' + ');
    const covered = numbers.filter((n) => own.has(n));
    const missing = numbers.filter((n) => !own.has(n));
    const when = runTime(r.runId);
    const { commits, base, behind, changed = [], conflicts } = work;
    const stop = runStop(r.runId);
    let wfSteps = [];
    try { if (r.file) wfSteps = loadWorkflow(ctx.projectWorkflowFile(r.projectId, r.file)).steps; } catch { /* the workflow is gone: the facts without its steps */ }
    const firstLine = String(r.error || '').split('\n')[0].trim().replace(/\.$/, '');
    const stoppedIdx = wfSteps.findIndex((s) => s.id === stop.stoppedAt);
    const recommended = commits > 0 ? 'resume' : 'scratch';
    // #511, #519: the question's words in one language (packages/shared/i18n kept_work_dialog.*): the dialog
    // and its one-line `text` (a confirm without the dialog) in the interface language; `error` is the same
    // question in English, for the engine's errors and logs (a refused start, a roadmap item's error), which
    // stay English (decisions.md). The failure's line, the limit and the paths are never translated.
    // A step's own name is its `display` (engine/run/setup.js displayNames): kept as written unless it is still
    // a bundled workflow's catalog English (workflow_texts.<file>_step_<id>, I18n.keyed); a step without one is
    // its bundled agent's name in the interface language (#41)
    const wfName = String(r.file || '').replace(/\.ya?ml$/, '').replace(/[^a-z0-9]+/gi, '_').toLowerCase();
    const ownName = (id) => { const s = wfSteps.find((x) => x.id === id); return String(s?.display || s?.name || '').trim(); };
    function words(lang) {
      const say = (key, params) => I18n.t(`kept_work_dialog.${key}`, params, lang);
      const cost = (n, plain) => (lang === 'en' ? (plain ? `$${(Number(n) || 0).toFixed(2)}` : money(n)) : I18n.formatCost(n, lang));
      const stepName = (id) => {
        const own = ownName(id);
        const en = own || displayName(id, null, 'en');
        if (lang === 'en' || !en) return en;
        const shipped = wfName ? I18n.keyed(`workflow_texts.${wfName}_step_${id}`, en) : en;
        return shipped !== en ? shipped : own || displayName(id, null, lang);
      };
      const at = stepName(stop.stoppedAt) || say('its_first_step');
      const reason = stop.limit ? say(r.status === 'interrupted' ? 'reason_limit_app_closed' : 'reason_limit', { limit: stop.limit, step: at })
        : r.status === 'interrupted' ? (stop.gate ? say('reason_gate', { step: stepName(stop.gate.step) }) : say('reason_app_closed', { step: at }))
          : r.status === 'cancelled' ? say('reason_cancelled', { step: at })
            : r.status === 'failed' ? (firstLine ? say('reason_failed_with', { step: at, error: firstLine }) : say('reason_failed', { step: at }))
              : say('reason_ended', { status: r.status, step: at });
      const doneSteps = wfSteps.filter((s) => stop.done.has(s.id) && s.id !== stop.stoppedAt).map((s) => stepName(s.id));
      const left = stoppedIdx >= 0 ? wfSteps.slice(stoppedIdx).map((s) => stepName(s.id)) : [];
      const message = [
        reason,
        doneSteps.length ? say('done_steps', { steps: doneSteps.join(', ') }) : say('done_nothing'),
        left.length ? say('left_steps', { steps: left.join(', ') }) : '',
        say('spent', { cost: cost(r.costUsd), time: spentTime(stop.spanMs) }),
        behind ? say('base_moved', { base, count: behind }) : '',
        missing.length && covered.length ? say('covers_only', { covered: names(covered), missing: names(missing) }) : '',
      ].filter(Boolean).join(' ');
      const list = (files) => (files.length > 5 ? say('files_more', { files: files.slice(0, 5).join(', '), count: files.length - 5 }) : files.join(', '));
      const details = [
        say(when ? 'own_commits_when' : 'own_commits', { count: commits, run: r.runId, when }),
        behind ? say(when ? 'based_on_behind_when' : 'based_on_behind', { base, when, count: behind }) : say('based_on_today', { base }),
        changed.length ? say('files_changed', { files: list(changed) }) : '',
        conflicts.length ? say('conflicts', { count: conflicts.length, base, files: list(conflicts) }) : '',
      ].filter(Boolean);
      const choices = [
        { id: 'scratch', label: say('start_over'), line: say('start_over_line', { base, cost: cost(r.costUsd, true) }), title: say('start_over_title') },
        { id: 'resume', label: say('resume'), line: say('resume_line', { step: at }) },
      ].map((c) => ({ ...c, primary: c.id === recommended }));
      const title = say('title', { issues: names(numbers), step: at });
      // the one-line form (a confirm without the dialog, an error): with the commit count
      return { title, message, details, choices, text: [message, `${details[0]}.`, ...choices.map((c) => c.line)].join(' ') };
    }
    const shown = words(I18n.getLanguage());
    const inEnglish = I18n.getLanguage() === 'en' ? shown : words('en');
    return {
      runId: r.runId, stoppedAt: stop.stoppedAt, commits, issues: r.issues, recommended, ...shown,
      error: { title: inEnglish.title, text: inEnglish.text },
    };
  }

  // The kept-work question for this run when its worktree still holds commits of its own, else null.
  function keptWorkOfRun(runId, issues) {
    const r = ctx.ws && runs.listRuns(ctx.ws.runs).find((x) => x.runId === runId);
    const work = r && runWorktreeWork(runId);
    return work?.commits ? keptWorkQuestion(r, issues || r.issues || [], work) : null;
  }

  // The newest ended run of one of these issues whose kept worktree still has commits of its own, as
  // its kept-work question (keptWorkQuestion), or null (#112: starting the same issues again would
  // redo that work; resuming that run keeps it).
  function keptWorkForIssues(issues) {
    // #207: by issue key: a run of the local L-17 kept no work for the platform's #17; #699: and by
    // repository (sameWork): a run of another repository's #17 kept no work for this one
    const wanted = (issues || []).filter((i) => i != null && i !== '' && issueKeyOf(i));
    if (!wanted.length || !ctx.ws) return null;
    // a run recorded before #207 names its local issue { number, url: '' }: marked first (run-lists.js withLocalIssues)
    const refsOf = (r) => (ctx.withLocalRunIssues ? ctx.withLocalRunIssues(r, r.projectId) : r).issues || [];
    const ended = runs.listRuns(ctx.ws.runs)
      .filter((r) => r.status !== 'running' && !ctx.runAlive(r.runId) && refsOf(r).some((i) => wanted.some((w) => sameWork(w, i))))
      .sort((a, b) => String(b.runId).localeCompare(String(a.runId)));
    for (const r of ended) {
      const work = runWorktreeWork(r.runId);
      if (work?.commits) return keptWorkQuestion(r, issues, work);
    }
    return null;
  }

  // Whether the owner may confirm, at resume, the decision a run took at a human gate (#112): only
  // an approval (approved: true, or the gate's first choice, its forward one by the workflows'
  // convention, e.g. `approve`; never `changes` or `stop`), and only while the branch is still at
  // the commit approved there (a simulation has no branch: nothing can have changed).
  // { ok, approvedCommit, currentCommit, reason }
  function gateConfirmation(runDir, gate, spec, wf) {
    const evs = supervisor.readEvents(runDir);
    const requested = new Map(evs.filter((e) => e.type === 'approval.requested').map((e) => [e.approval_id, e]));
    const decided = evs.filter((e) => e.type === 'approval.resolved' && !e.withdrawn && (e.step_id || requested.get(e.approval_id)?.step_id) === gate).pop();
    const out = spec.steps[gate]?.output || {};
    if (!decided && !spec.steps[gate]) return { ok: false, reason: `the previous run has no decision at ${gate}` };
    const choices = (decided && requested.get(decided.approval_id)?.choices) || wf?.steps.find((s) => s.id === gate)?.choices || null;
    const choice = decided ? decided.choice : out.choice;
    const approval = choice !== undefined && choice !== null
      ? !!choices?.length && String(choices[0].id) === String(choice) && !choices[0].feedback_required
      : (decided ? decided.approved === true : out.approved !== false);
    if (!approval) return { ok: false, reason: `the decision at ${gate} was ${choice ?? 'a rejection'}, not an approval` };
    const approvedCommit = decided?.commit || null;
    const wt = spec.worktree;
    // the folder of an ended run is gone (#202): its branch tip, read in the repository (a WIP
    // commit there is work made after the approval, so it counts as a change)
    const repo = evs.find((e) => e.type === 'worktree.ready')?.repo;
    const currentCommit = wt?.dir && fs.existsSync(wt.dir) ? gitOut(wt.dir, ['rev-parse', 'HEAD'])
      : wt?.branch && repo && fs.existsSync(repo) ? gitOut(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${wt.branch}`]) : null;
    if (!wt) return { ok: true, approvedCommit, currentCommit };
    if (!approvedCommit) return { ok: false, approvedCommit, currentCommit, reason: `the run did not record the commit approved at ${gate}` };
    if (!currentCommit) return { ok: false, approvedCommit, currentCommit, reason: 'the run\'s worktree is gone' };
    if (currentCommit !== approvedCommit) return { ok: false, approvedCommit, currentCommit, reason: `the branch changed after the approval at ${gate}` };
    return { ok: true, approvedCommit, currentCommit };
  }

  // Continues a run from a step: a new run with the previous outputs, agent conversations and an
  // instruction. Called by the owner directly (Resume from step…) and by the supervisor's
  // recommendations; no LLM call. It never goes past a human gate on an earlier decision: a step
  // after a gate the previous run decided is refused, and every gate reached again asks again.
  // Only the owner, in the dialog, may confirm that decision (`confirmGate`, the gate's id, #112)
  // while the branch is still at the approved commit; it is recorded as their approval.
  // mock: true resumes as a simulation (a simulated run always resumes as one).
  // images: pictures pasted into the instruction (#130), for the first resumed agent step
  // child: { parent, onFinished, notices, signal, onSlotWait } when a resumed parent resumes its child
  // run (#175, startChildRun); never from a channel. The run's own child runs go with `childRuns`.
  // A paused run (#368) without a step continues where it paused: the step after its last finished
  // turn (the gate it waited at asks again), every step it finished seeded as the run had it (its
  // summary, the steps a resumed run carried included), the gates the owner answered before the pause
  // and its vars (#1078) kept: it is the same work going on, not a run sent back to a step.
  // Any other run without a step (#799) resumes at the step it stopped at (resumeSpec's stoppedAt, a
  // decided gate before it refuses as for a chosen step); only a run that ended well, with nowhere it
  // stopped, starts at the first step. Starting over stays the owner's choice of the first step.
  // The workflow is found as a new run finds it (#799, projectWorkflowFile); startWorkflowRun refuses
  // a repository workflow not accepted at HEAD, naming it.
  // inputs (#799): the inputs that change, over the ones the run recorded, only RESUME_INPUTS the
  // workflow declares. They apply to the new run and its workflow.started records them; the run
  // resumed from is only read.
  // #691 confirmed: the owner confirmed resuming a run already resumed by another, or whose change already landed
  // (landedWork); without it the owner's channel (ask: true) answers { confirm, title, landed, runId } and starts
  // nothing, and any other caller (automation) is refused with the same words. The resumed run gets `landed` (the
  // merge its chain recorded), and ends well at its start when that commit is on the base (run/resume.js landedAlready).
  function resumeRun({ runId, step, instruction, mock, confirmGate = null, images = [], inputs = null, confirmed, ask }, child = null) {
    const runDir = ctx.runFolder(runId);
    refuseRunning(path.basename(runDir));
    const landed = landedGate(path.basename(runDir), confirmed, ask);
    if (landed.answer) return landed.answer;
    const spec = supervisor.resumeSpec(runDir, step);
    if (!spec.file) throw new Error('The run does not record its workflow file.');
    const wf = loadWorkflow(ctx.projectWorkflowFile(spec.projectId, spec.file));
    const refused = Object.keys(inputs || {}).filter((k) => !offeredInputs(wf).includes(k));
    if (refused.length) throw new Error(`Cannot change ${refused.join(', ')} on a resume: a resume only changes ${offeredInputs(wf).join(', ') || 'no input of this workflow'}.`);
    const pausedAt = step ? null : pausedStep(runDir);
    const fromStep = step || pausedAt?.step || spec.stoppedAt || firstStep(wf, { ...spec.inputs, ...inputs });
    if (!wf.steps.some((s) => s.id === fromStep)) throw new Error(`Cannot resume: step "${fromStep}" does not exist in the current version of the workflow.`);
    const gate = pausedAt ? null : supervisor.skippedGate(wf, fromStep, spec.steps);
    let confirmedGate = null;
    if (gate) {
      if (confirmGate !== gate) throw new Error(`Cannot resume from "${fromStep}": it would go past the human gate "${gate}" on the previous run's decision. Resume from "${gate}" instead: it asks again.`);
      const check = gateConfirmation(runDir, gate, spec, wf);
      if (!check.ok) throw new Error(`Cannot confirm ${gate} again: ${check.reason}. Resume from "${gate}" instead: it asks again.`);
      confirmedGate = { step: gate, commit: check.currentCommit };
    }
    const steps = pausedAt ? pausedAt.steps : supervisor.withoutGateDecisions(wf, spec.steps);
    if (confirmedGate) steps[gate] = spec.steps[gate];
    const { agentOverrides, sessions, notices } = withChangedInputs(spec, wf, inputs);
    return Promise.resolve(ctx.startWorkflowRun({
      file: spec.file, inputs: { ...spec.inputs, ...(inputs || {}) }, attachments: spec.attachments, mock: spec.mock || mock === true, projectId: spec.projectId, issues: spec.issues, agentOverrides,
      issueTasks: spec.issueTasks,
      // orchestrator (#97): the resumed run stays on the orchestrator AI the run recorded
      resume: { runId: spec.runId, orchestrator: spec.orchestrator, fromStep, steps, sessions, sessionAccounts: spec.sessionAccounts, sessionAccountIds: spec.sessionAccountIds, cliTotals: spec.cliTotals, handoffs: spec.handoffs, instruction: instruction || null, images: Array.isArray(images) ? images : [], worktree: spec.worktree, confirmedGate, childRuns: spec.childRuns, lightPath: spec.lightPath, issueContract: spec.issueContract, ...(pausedAt ? { paused: true, vars: spec.vars } : {}), ...landed.seed },
      ...(notices.length ? { notices } : {}),
      ...(child ? { parent: child.parent, onFinished: child.onFinished, notices: child.notices, signal: child.signal, onSlotWait: child.onSlotWait } : {}),
    })).then((started) => {
      markContinued(path.basename(runDir), started?.runId);
      return started;
    });
  }

  // #789: a paused run just resumed says so (runs.markResumed: its event, its summary `resumed`; any
  // other run is only read), and the windows hear it as one of its events: the queue no longer lists it.
  // A failure to write it never stops the run that started.
  function markContinued(runId, byRunId) {
    if (!byRunId) return;
    try {
      const ev = runs.markResumed(ctx.ws.runs, runId, byRunId);
      if (ev) ctx.events.emit('run:event', ev);
    } catch (e) { console.error(`resume: run ${runId} not marked as resumed by ${byRunId}:`, e.message); }
  }

  const readSummary = (runDir) => {
    try { return JSON.parse(fs.readFileSync(path.join(runDir, 'summary.json'), 'utf8')); } catch { return null; }
  };
  // what each agent's next turn re-reads (#320), its sessions taken as open again: a resume reopens
  // them. next_turn goes too (#799): a closed session recorded null there, which would end the reading.
  const nextTurns = (summary) => sessionCache.agentNextTurns((summary?.sessions || []).map((s) => ({ ...s, closed_at: null, next_turn: undefined })));

  // A paused run's resume point (#368): { step, next, at, steps, turns } from its summary.json (steps:
  // the ones it visited, { output, visits }; turns: what each agent's next turn re-reads, #320, its
  // sessions taken as open again: a cold cache shows its cold_resume_usd), or null when the run did
  // not end paused. The summary, not the step.finished events resumeSpec reads: it carries the
  // engine's visit counters after endOfError uncounted the visit the pause left unfinished, and each
  // step's last output, an on_error one included, exactly as the paused run would have routed it.
  // #789: a paused run another run already resumed (`resumed`) keeps its resume point: the owner may
  // confirm resuming it again (#691).
  function pausedStep(runDir) {
    const summary = readSummary(runDir);
    if (!PAUSED_ENDS.has(summary?.status) || !summary.paused?.step) return null;
    const steps = Object.fromEntries(Object.entries(summary.steps || {}).filter(([, v]) => v?.visits > 0).map(([id, v]) => [id, { output: v.output ?? null, visits: v.visits }]));
    return { ...summary.paused, steps, turns: nextTurns(summary) };
  }

  // Whether automation may resume this run (#368): never a paused one, only the owner resumes it
  // (the Oracle, the supervisor and the Night watch are refused).
  function refusePausedResume(runId) {
    if (pausedStep(ctx.runFolder(runId))) throw new Error(`Run ${path.basename(String(runId))} is paused: only the owner resumes a paused run.`);
  }

  // The run's events as the selector reads them: visits per step, the last step started and the last that
  // failed, and (#729) the Oracle's latest advice about where to resume (the failure banner's).
  function resumeEvents(runDir) {
    const out = { visits: {}, stoppedAt: null, failedStep: null, bannerAdvice: null, failure: '' };
    for (const ev of supervisor.readEvents(runDir)) {
      if (ev.type === 'step.started') { out.visits[ev.step_id] = (out.visits[ev.step_id] || 0) + 1; out.stoppedAt = ev.step_id; }
      if (ev.type === 'step.finished' && ev.error) { out.failedStep = ev.step_id; out.failure = String(ev.error); }
      if (ev.type === 'oracle.advice' && ev.key === 'banner' && ev.oracleAdvice) out.bannerAdvice = ev.oracleAdvice;
    }
    return out;
  }

  // #729: the banner's advice, re-checked against the steps the selector allows now (a step a gate blocks
  // is no option); a simulated run with no advice yet gets the simulated Oracle's (no model call)
  function bannerOracleAdvice({ status, mock, bannerAdvice, failedStep, stoppedAt, suggested, failure, options }) {
    if (status === 'running') return null;
    if (bannerAdvice) return normalizeAdvice(bannerAdvice, { options, level: bannerAdvice.level });
    if (!mock || status !== 'failed' || !(failedStep || stoppedAt)) return null;
    return simulatedBannerAdvice({ failedStep, stoppedAt, suggested, error: failure, options });
  }

  // What the Resume from step… dialog shows: the workflow's steps in order (reached, where the run
  // stopped, the steps a decided gate keeps out of reach), the suggested step and what is kept.
  // #799: limit also names a provider's limit (providerLimit: true), turns says what each agent's next
  // turn re-reads, and inputs / inputDefs are the RESUME_INPUTS the workflow declares, in its order:
  // the values the run's agents ran on (inputInEffect: an override's, which may be outside the input's
  // enum) and the definitions as the workflow has them.
  function resumeOptions({ runId }) {
    const runDir = ctx.runFolder(runId);
    const id = path.basename(runDir);
    const spec = supervisor.resumeSpec(runDir, null);
    if (!spec.file) throw new Error('The run does not record its workflow file.');
    let wf;
    try { wf = loadWorkflow(ctx.projectWorkflowFile(spec.projectId, spec.file)); } catch (e) { throw new Error(`The run's workflow (${spec.file}) cannot be loaded: ${e.message}`); }
    const { visits, stoppedAt, failedStep, bannerAdvice, failure } = resumeEvents(runDir);
    const status = ctx.runIsLive(id) ? 'running' : runs.readRun(ctx.ws.runs, id)?.status || 'interrupted';
    // a limit that stopped it (#288): the dialog says the resumed run counts it from zero, or (#799,
    // a provider's) that it has to have reset
    const { limit, providerLimit } = runStop(id);
    // a step after a decided gate: allowed when the owner confirms that gate again (#112), see gateConfirmation
    const confirmations = new Map();
    const confirmationOf = (gate) => {
      if (!confirmations.has(gate)) confirmations.set(gate, gateConfirmation(runDir, gate, spec, wf));
      return confirmations.get(gate);
    };
    const steps = wf.steps.map((s) => {
      const blockedBy = supervisor.skippedGate(wf, s.id, spec.steps);
      return {
        id: s.id, type: s.type || 'agent', gate: s.type === 'human_approval', visits: visits[s.id] || 0,
        blockedBy, confirm: blockedBy ? confirmationOf(blockedBy) : null,
      };
    });
    const allowed = (x) => steps.some((s) => s.id === x && (!s.blockedBy || s.confirm?.ok));
    // where the run stopped, else the nearest allowed step before it; never the first step by default
    const stoppedIdx = steps.findIndex((s) => s.id === stoppedAt);
    const before = stoppedIdx > 0 ? steps.slice(0, stoppedIdx).reverse().find((s) => allowed(s.id))?.id : null;
    const paused = PAUSED_ENDS.has(status) ? pausedStep(runDir) : null;
    const suggested = [paused?.step, spec.stoppedAt, stoppedAt, failedStep, before].find(allowed) || steps.find((s) => !s.blockedBy)?.id || null;
    const wt = spec.worktree;
    const offered = offeredInputs(wf);
    // #729: the steps the selector lets the owner resume from, the failure banner's options for the Oracle too
    const allowedSteps = steps.filter((s) => allowed(s.id));
    const oracleAdvice = bannerOracleAdvice({
      status, mock: spec.mock, bannerAdvice, failedStep, stoppedAt, suggested, failure, options: allowedSteps,
    });
    return {
      runId: id, workflow: wf.metadata?.name || spec.file, file: spec.file, status, active: status === 'running', mock: spec.mock,
      steps, allowedSteps: allowedSteps.map((s) => s.id), stoppedAt, failedStep, suggested, oracleAdvice, limit: status === 'running' ? null : limit, providerLimit: status !== 'running' && providerLimit,
      worktree: wt ? { dir: wt.dir, branch: wt.branch, exists: fs.existsSync(wt.dir) } : null,
      sessions: Object.keys(spec.sessions), handoffs: Object.keys(spec.handoffs),
      inputs: Object.fromEntries(offered.map((k) => [k, inputInEffect(spec, wf, k)])),
      inputDefs: Object.fromEntries(offered.map((k) => [k, wf.inputs[k]])),
      turns: status === 'running' ? [] : nextTurns(readSummary(runDir)),
      // #368: a paused run's { step, next, at, turns } (Resume without a step continues there)
      paused: paused ? { step: paused.step, next: paused.next || null, at: paused.at || null, turns: paused.turns } : null,
    };
  }

  return {
    keptWorkForIssues,
    keptWorkOfRun,
    refusePausedResume,
    resumeOptions,
    resumeRun,
    runWorktreeCommits,
  };
};
