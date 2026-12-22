// #319 Documents screen redesign: a work item's state in words, from what the engine knows only (docs:list's row,
// packages/engine/fronts/plan/channels/docs.js): its documents' status, its write-doc run (runId, runDoc, runStatus,
// runStep, gate, review, mockups), its plan's issues and Roadmap place (issues, roadmap), its build run (build), its PR
// (pr) and its release (release, nextRelease). Read by the Documents cards (fronts/plan/views/docs/docs-list.js).
// - itemState(item) → { state, stages, waitsForOwner, filter, actions }:
//   state: interview | intent-writing | spec-writing | plan-writing | draft-ready | in-review | draft-reviewed (#366: the edit gate
//   after the review, gate.signoff; draft-ready / sent-back there are a run started before #366) | awaiting-accept | sent-back |
//   spec-signoff | intent-accepted | spec-signed-off | plan-ready | plan-accepted | plan-on-roadmap | building | run-gate | pr-waiting |
//   failed | on-main | shipped | stopped | paused (#859) | built (in test) | done; null when the data cannot tell (never guessed: a build or a run
//   whose status is not given, an item on the Roadmap with no build yet);
//   stages: { intent, spec, plan, build, shipped }, each { status: done | running | waiting | failed | skipped |
//   pending, key?: the sub-line's word (docs.sub_<key>), sub?: its data (an issue count, `2/4` steps, `#12`, a version) };
//   waitsForOwner: the next step is the owner's (filter `you`); filter: you | running | done | stopped | paused | null;
//   actions: the state's action ids, the primary first (the renderer names them, docs.action_<id>); #369 a card whose
//   next step is a document's (a draft at its edit gate, a signed-off spec, an accepted plan) only opens it.
// - gateStop(stepId) → interview | review | sign | issues | gate: where a write-doc run stopped, by its gate (#741).
// - filterCounts(items) → { all, you, running, done, stopped, paused } (an item of unknown state counts in `all` only).
// - isAcceptedStatus(doc, status), epicClosed(item), isDone(item): the one rule of "past its gate" and "done" (#12,
//   #263), read by the cards' Done badge and order and the editor's primary action (docs-list.js, docs-primary.js).
// Merged into DocModel (doc-model.js), which hands itself in with withModel(DocModel); ACCEPTED and issueRef are read
// from it when called. Browser: window.DocItemState; Node: module.exports.
(function (root) {
  'use strict';

  const STAGES = ['intent', 'spec', 'plan', 'build', 'shipped'];
  const DOCS = ['intent', 'spec', 'plan'];
  const FILTERS = ['you', 'running', 'done', 'stopped', 'paused'];
  let bound = null; // DocModel, handed in by withModel
  const model = () => bound || root.DocModel;

  // #263 a status past `doc`'s SDLC gate (DocModel.ACCEPTED; a spec's `signed-off` spelling too)
  const isAcceptedStatus = (doc, status) => String(status || '').replace(/-/g, ' ') === model().ACCEPTED[doc];
  // a document past its SDLC gate, a built plan too
  const accepted = (doc) => isAcceptedStatus(doc?.doc, doc?.status) || (doc?.doc === 'plan' && doc?.status === 'built');
  const stage = (status, key, sub) => ({ status, ...(key ? { key } : {}), ...(sub !== undefined && sub !== null && sub !== '' ? { sub: String(sub) } : {}) });

  // the five stages: before `at` done (a document never written: skipped), `at` itself `current`, after it pending;
  // `subs` adds a sub-line to an earlier stage ({ plan: stage('done', 'issues', 3) })
  function track(it, at, current, subs = {}) {
    const out = {};
    STAGES.forEach((k, i) => {
      if (i === at) out[k] = current;
      else if (i > at) out[k] = stage('pending');
      else if (subs[k]) out[k] = subs[k];
      else if (DOCS.includes(k) && !docOf(it, k)) out[k] = stage('skipped', 'skipped');
      else out[k] = stage('done');
    });
    return out;
  }
  // an item whose state is unknown: each document's own status, nothing else
  function docsTrack(it) {
    const out = {};
    for (const k of STAGES) out[k] = stage(DOCS.includes(k) && accepted(docOf(it, k)) ? 'done' : 'pending');
    if (docOf(it, 'plan')?.status === 'built') out.build = stage('done');
    return out;
  }
  const docOf = (it, d) => (Array.isArray(it?.docs) ? it.docs : []).find((x) => x.doc === d) || null;
  const result = (state, stages, filter, actions) => ({ state, stages, waitsForOwner: filter === 'you', filter, actions });

  // #12 the item's epic closed (docs:list's issueState, epicState from the synced Backlog): the epic it names, else
  // its issue (an item's own issue is its epic, "#625")
  const refOf = (it) => (it?.issue ? model().issueRef?.(it.issue) || null : null);
  const closed = (s) => s === 'closed';
  const epicClosed = (it) => { const ref = refOf(it); return !!ref && closed(ref.epic ? it.epicState : it.issueState); };
  // #12 done: the epic closed, or the plan built and its test passed (the Documents card's Done badge and order too)
  const isDone = (it) => epicClosed(it) || (docOf(it, 'plan')?.status === 'built' && docOf(it, 'test')?.status === 'passed');

  // released, then its PR, then its build run
  function fromDelivery(it) {
    if (it.release?.version) return result('shipped', track(it, 4, stage('done', 'release', it.release.version)), 'done', ['view-docs', 'open-site']);
    const pr = it.pr;
    if (pr?.state === 'merged') return result('on-main', track(it, 4, stage('waiting', 'next_release', it.nextRelease), { build: stage('done', 'on_main') }), 'you', ['create-release']);
    if (pr?.state === 'open') return result('pr-waiting', track(it, 3, stage('waiting', 'pr', `#${pr.number}`)), 'you', ['merge', 'view-pr']);
    const b = it.build;
    if (!b) return undefined;
    const steps = b.steps && Number.isFinite(b.steps.done) && Number.isFinite(b.steps.total) ? `${b.steps.done}/${b.steps.total}` : null;
    if (b.status === 'running') return result('building', track(it, 3, stage('running', steps ? 'steps' : 'building', steps)), 'running', ['open-run']);
    if (b.status === 'waiting') return result('run-gate', track(it, 3, stage('waiting', 'decision')), 'you', ['answer', 'open-run']);
    if (b.status === 'failed') return result('failed', track(it, 3, stage('failed', 'failed')), 'you', ['retry', 'view-error']);
    return null; // a finished build without its PR, or a status not given: not guessed
  }

  // the write-doc run in progress on a document (its status and its gate)
  function fromRun(it) {
    const at = DOCS.indexOf(it.runDoc);
    if (!it.runId || at < 0 || !it.runStatus) return undefined;
    const doc = it.runDoc;
    if (it.runStatus === 'stopped') return result('stopped', track(it, at, stage('waiting', 'stopped')), 'stopped', ['resume', 'archive']);
    // #859 paused by the owner (#368): its own state and filter, Resume first (the run screen continues it)
    if (it.runStatus === 'paused') return result('paused', track(it, at, stage('waiting', 'paused')), 'paused', ['resume']);
    if (it.runStatus === 'running') {
      if (['review', 'automatic_review', 'automatic_apply'].includes(it.runStep)) return result('in-review', track(it, at, stage('running', 'in_review')), 'running', ['view-progress']);
      return result(`${doc}-writing`, track(it, at, stage('running', 'writing')), 'running', ['view-progress']);
    }
    if (it.runStatus !== 'waiting') return undefined;
    const gate = it.gate?.step || it.runStep;
    if (gate === 'interview_answers') return result('interview', track(it, at, stage('waiting', 'interview')), 'you', ['open-intent']);
    if (gate === 'edit') {
      // #366 the edit gate opens after the review: the person reads and edits, then signs off inside the
      // document; #369 the card only opens it
      if (it.gate?.signoff) return result('draft-reviewed', track(it, at, stage('waiting', 'draft_reviewed')), 'you', ['edit', ...(doc === 'spec' && it.mockups > 0 ? ['view-mockup'] : [])]);
      if (it.review) return result('sent-back', track(it, at, stage('waiting', 'sent_back')), 'you', ['edit']);
      // #369 the card opens the draft; Send for review runs inside the document
      return result('draft-ready', track(it, at, stage('waiting', 'draft_ready')), 'you', ['edit']);
    }
    if (gate !== 'approval') return undefined;
    if (doc === 'spec') return result('spec-signoff', track(it, at, stage('waiting', 'awaiting_signoff')), 'you', ['signoff', 'back', ...(it.mockups > 0 ? ['view-mockup'] : [])]);
    return result('awaiting-accept', track(it, at, stage('waiting', 'awaiting_accept')), 'you', ['accept', 'back-to-edit']);
  }

  // #741 where a write-doc run stopped, by the gate it waits at (the gates fromRun reads, plus the plan's issues):
  // interview | review | sign | issues, else 'gate'. Read by the sidebar's run queue (engine/service/run-queue.js).
  const GATE_STOPS = Object.freeze({ interview_answers: 'interview', edit: 'review', approval: 'sign', issues_blocked: 'issues' });
  const gateStop = (stepId) => (Object.prototype.hasOwnProperty.call(GATE_STOPS, stepId) ? GATE_STOPS[stepId] : 'gate');

  // documents only (no run, or a run whose status is not given): what the front matter says
  function fromDocs(it) {
    const [intent, spec, plan] = DOCS.map((d) => docOf(it, d));
    // #12 done (isDone); built only: in test, not done yet
    if (isDone(it)) return result('done', track(it, 4, stage('pending'), { build: stage('done') }), 'done', ['view-docs']);
    if (plan?.status === 'built') return result('built', track(it, 4, stage('pending', 'in_test'), { build: stage('done') }), 'running', ['view-docs']);
    if (plan && accepted(plan)) {
      const issues = Array.isArray(it.issues) ? it.issues : [];
      const planned = stage('done', 'issues', issues.length);
      if (issues.length && it.roadmap === false) return result('plan-accepted', track(it, 3, stage('waiting', 'off_roadmap'), { plan: planned }), 'you', ['roadmap', 'view-issues']);
      // #331 its issues on the Roadmap, no build known: said as it is (the Roadmap runs them), no filter guessed
      if (onRoadmap(it)) return result('plan-on-roadmap', track(it, 3, stage('waiting', 'on_roadmap'), { plan: planned }), null, ['open-roadmap', 'view-issues']);
      if (issues.length) return null; // the Roadmap place not said, no build: not guessed
      // #369 the card opens the plan; its sign-off (#331) creates the issues inside the document
      return result('plan-ready', track(it, 3, stage('waiting', 'no_issues')), 'you', ['open-plan']);
    }
    const draft = (at) => result('draft-ready', track(it, at, stage('waiting', 'draft_ready')), 'you', ['edit']);
    if (plan) return draft(2);
    if (spec && accepted(spec)) {
      // #369 the card opens the spec; writing the plan (or the issues) runs inside it
      return result('spec-signed-off', track(it, 2, stage('waiting', 'to_write')), 'you', ['open-spec']);
    }
    if (spec) return draft(1);
    // #369 the card opens the intent; writing the spec runs inside it
    if (intent && accepted(intent)) return result('intent-accepted', track(it, 1, stage('waiting', 'to_write')), 'you', ['open-intent']);
    if (intent) return draft(0);
    return null;
  }

  // Placement survives later build, PR and release states. The source issue is not a Plan deliverable.
  function onRoadmap(it) {
    return Array.isArray(it?.issues) && it.issues.length > 0 && it.roadmap === true;
  }

  function itemState(item) {
    const it = item || {};
    const found = [fromDelivery, fromRun, fromDocs].reduce((s, fn) => (s === undefined ? fn(it) : s), undefined);
    return found || { state: null, stages: docsTrack(it), waitsForOwner: false, filter: null, actions: [] };
  }

  function filterCounts(items) {
    const list = Array.isArray(items) ? items : [];
    const counts = { all: list.length, you: 0, running: 0, done: 0, stopped: 0, paused: 0 };
    for (const it of list) {
      const f = itemState(it).filter;
      if (FILTERS.includes(f)) counts[f] += 1;
    }
    return counts;
  }

  // DocModel hands itself in (no require back to doc-model.js: no cycle) and gets the functions to merge
  function withModel(m) {
    bound = m;
    return {
      epicClosed,
      filterCounts,
      gateStop,
      isAcceptedStatus,
      isDone,
      itemState,
      onRoadmap,
    };
  }

  const api = { withModel };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DocItemState = api;
})(typeof window !== 'undefined' ? window : globalThis);
