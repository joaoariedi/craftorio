// #328 (closes #320) while a write-doc run works, the Documents editor shows WHICH moment the run is in (Plan & Design ›
// Documents, fronts/plan/views/docs/): first draft, requests being applied, reviewer reading, accept/merge and issue
// creation, each with its elapsed time and the usual duration of that moment from past runs (left out when no past
// run has it). Only real data: the moment comes from the run's recorded events, never guessed. Frozen frames C4a-C4f
// of craftorio-docs/assets/issues/editor-redesign. Acceptance tests written before the code, for the pure seams of
// fronts/plan/views/docs/docs-run.js (NEW) and the i18n catalogs.
//
// The contract (the developer implements exactly this):
// Export: like docs-changes.js / docs-decisions.js, an IIFE over `typeof window !== 'undefined' ? window : globalThis`;
//   module.exports = { STEP_MOMENTS, current, stretches, usual, duration } under Node, and window.DocsRun = { the same,
//   momentHtml } in the page (momentHtml uses the page's globals t and esc).
//
// Events: a run's events as recorded in events.jsonl (each with `ts`, an ISO date, and `type`), in order.
// Moment ids: 'first-draft' | 'applying' | 'reviewing' | 'merging' | 'filing-issues'.
// STEP_MOMENTS: { [write-doc step id]: moment id } for the agent steps of workflows/write-doc.yaml:
//   scope, evidence, compete, draft → 'first-draft'; review → 'reviewing'; file_issues → 'filing-issues'.
// The moments, read from the events only:
//   - 'first-draft': from the `step.started` of a first-draft step; consecutive first-draft steps (a step.finished
//     followed by the step.started of another first-draft step) are ONE stretch, ended by the draft's step.finished;
//   - 'applying': a writer turn of the edit gate, from `session.message_sent` with step_id 'edit' to its
//     `session.message_received` (step_id 'edit');
//   - 'reviewing': from the review step's step.started to its step.finished (the reviewer's own session events
//     change nothing);
//   - 'merging': from the `approval.resolved` of step 'approval' with choice 'accept' (or of step 'merge_blocked'
//     with approved: true) to the `action.executed` whose command is 'merge: local' (or an approval.requested of
//     merge_blocked);
//   - 'filing-issues': from file_issues' step.started to its step.finished;
//   - otherwise (a gate waits for the person, the run ended: workflow.finished / run.finished / run.failed /
//     run.cancelled, no event yet, unknown events only) there is NO moment: null.
// current(events, now) → null or { id, startedAt, elapsedMs }: the moment the run is in after the last event;
//   startedAt the ms (Date.parse) of the event that began it, elapsedMs = now - startedAt (now in ms).
// stretches(events) → [{ id, ms }] each FINISHED stretch of a moment, in order (a stretch still running is left out).
// usual(runs, id) → the median ms of every finished stretch of `id` in the past runs (`runs`: an array of event
//   arrays); with an even count the mean of the two middle values; null when no run has a finished one.
// duration(ms) → the text of a duration: whole seconds (floored) '12 s'; from a minute 'M min S s', 'M min' when
//   S is 0 (as the frames: "1 min 12 s · costuma levar ~2 min").
// momentHtml({ moment, usualMs }) → HTML (page only): '' without a moment; else one element
//   data-testid="docs-run-moment" data-moment="<id>" holding the label t('docs.run_moment_<id with _>'),
//   a data-testid="docs-run-elapsed" element with duration(elapsedMs), and, ONLY when usualMs is a number, a
//   data-testid="docs-run-usual" element with t('docs.run_usual', { duration: duration(usualMs) }).
// i18n (packages/shared/i18n/en.json and pt-BR.json, flat keys): docs.run_moment_first_draft,
//   docs.run_moment_applying ("Aplicando pedidos"), docs.run_moment_reviewing, docs.run_moment_merging,
//   docs.run_moment_filing_issues, docs.run_usual ("… {duration}", pt-BR "costuma levar ~{duration}").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.join(__dirname, '..', '..', 'views', 'docs');
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const I18N = path.join(ROOT, 'packages', 'shared', 'i18n');
const load = () => require(path.join(DIR, 'docs-run.js'));

const T0 = Date.parse('2026-12-06T10:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const S = (s) => T0 + s * 1000;
const plain = (v) => JSON.parse(JSON.stringify(v ?? null));

// a whole write-doc run of a plan: the first draft 150 s (scope, evidence, draft), one request applied in 60 s,
// the review 30 s, the merge 15 s, the issues 20 s
const RUN = [
  { ts: at(0), type: 'workflow.started', workflow: 'Write doc', file: 'write-doc.yaml' }, //            0
  { ts: at(0), type: 'step.started', step_id: 'scope', visit: 1, step_type: 'agent', agent: 'writer' }, // 1
  { ts: at(5), type: 'session.message_sent', session_id: 'w', turn: 1, step_id: 'scope' }, //          2
  { ts: at(20), type: 'session.message_received', session_id: 'w', turn: 1, step_id: 'scope' }, //     3
  { ts: at(20), type: 'step.finished', step_id: 'scope', visit: 1 }, //                                4
  { ts: at(20), type: 'step.started', step_id: 'evidence', visit: 1, step_type: 'screenshots' }, //    5
  { ts: at(30), type: 'step.finished', step_id: 'evidence', visit: 1 }, //                             6
  { ts: at(30), type: 'step.started', step_id: 'draft', visit: 1, step_type: 'agent', agent: 'writer' }, // 7
  { ts: at(31), type: 'session.message_sent', session_id: 'w', turn: 2, step_id: 'draft' }, //         8
  { ts: at(149), type: 'session.message_received', session_id: 'w', turn: 2, step_id: 'draft' }, //    9
  { ts: at(150), type: 'step.finished', step_id: 'draft', visit: 1, output: { reply: 'Here it is.' } }, // 10
  { ts: at(150), type: 'step.started', step_id: 'edit', visit: 1, step_type: 'human_edit' }, //        11
  { ts: at(151), type: 'approval.requested', approval_id: 'g1', step_id: 'edit', edit: { agent: 'writer' } }, // 12
  { ts: at(200), type: 'session.message_sent', session_id: 'w', turn: 3, step_id: 'edit' }, //         13
  { ts: at(260), type: 'session.message_received', session_id: 'w', turn: 3, step_id: 'edit' }, //     14
  { ts: at(300), type: 'approval.resolved', approval_id: 'g1', step_id: 'edit', choice: 'send_to_review', by: 'user' }, // 15
  { ts: at(300), type: 'step.finished', step_id: 'edit', visit: 1 }, //                                16
  { ts: at(301), type: 'step.started', step_id: 'review', visit: 1, step_type: 'agent', agent: 'reviewer' }, // 17
  { ts: at(302), type: 'session.message_sent', session_id: 'r', turn: 1, step_id: 'review' }, //       18
  { ts: at(330), type: 'session.message_received', session_id: 'r', turn: 1, step_id: 'review' }, //   19
  { ts: at(331), type: 'step.finished', step_id: 'review', visit: 1, output: { score: 9, summary: 'ok', notes: [] } }, // 20
  { ts: at(331), type: 'step.started', step_id: 'approval', visit: 1, step_type: 'human_approval' }, // 21
  { ts: at(331), type: 'approval.requested', approval_id: 'g2', step_id: 'approval' }, //              22
  { ts: at(400), type: 'approval.resolved', approval_id: 'g2', step_id: 'approval', choice: 'accept', by: 'user' }, // 23
  { ts: at(415), type: 'action.executed', command: 'merge: local', exit_code: 0, output: 'merged' }, // 24
  { ts: at(415), type: 'step.finished', step_id: 'approval', visit: 1 }, //                            25
  { ts: at(415), type: 'step.started', step_id: 'file_issues', visit: 1, step_type: 'agent', agent: 'issue_filer' }, // 26
  { ts: at(435), type: 'step.finished', step_id: 'file_issues', visit: 1 }, //                         27
  { ts: at(436), type: 'workflow.finished', status: 'success' }, //                                    28
];
const upTo = (i) => RUN.slice(0, i + 1);
const now = (events, s) => plain(load().current(events, S(s)));

test('#829 automatic review and application are preparation until the edit gate', () => {
  const draft = { ts: at(150), type: 'step.finished', step_id: 'draft' };
  const automaticReview = { ts: at(151), type: 'step.started', step_id: 'automatic_review' };
  const automaticApply = { ts: at(180), type: 'step.started', step_id: 'automatic_apply' };
  const edit = { ts: at(190), type: 'approval.requested', step_id: 'edit' };
  assert.equal(now([draft, automaticReview], 156).id, 'reviewing');
  assert.equal(now([draft, automaticReview, automaticApply], 184).id, 'reviewing');
  assert.equal(now([draft, automaticReview, automaticApply, edit], 192), null);
});

// ---- current ------------------------------------------------------------------------------------------
test('#328 current: the first draft from the run\'s first step, one stretch across scope, evidence and draft', () => {
  assert.deepEqual(now(upTo(1), 12), { id: 'reading', startedAt: S(0), elapsedMs: 12000 }); // #566: scope is the 'reading' moment
  assert.deepEqual(now(upTo(5), 25), { id: 'reading', startedAt: S(0), elapsedMs: 25000 }, 'evidence continues the stretch'); // #566: evidence still reading
  assert.deepEqual(now(upTo(9), 112), { id: 'first-draft', startedAt: S(30), elapsedMs: 82000 }, 'the writer\'s turn of the draft is still the first draft'); // #566: the first draft starts at the draft step
});

test('#328 current: the edit gate waiting for the person is no moment; a request being applied is', () => {
  assert.equal(now(upTo(10), 150), null, 'the draft finished');
  assert.equal(now(upTo(12), 160), null, 'the edit gate waits for the person');
  assert.deepEqual(now(upTo(13), 212), { id: 'applying', startedAt: S(200), elapsedMs: 12000 });
  assert.equal(now(upTo(14), 270), null, 'the writer answered: the gate waits again');
});

test('#328 current: the reviewer reading, its own turns change nothing; the approval gate is no moment', () => {
  assert.deepEqual(now(upTo(17), 313), { id: 'reviewing', startedAt: S(301), elapsedMs: 12000 });
  assert.deepEqual(now(upTo(19), 330), { id: 'reviewing', startedAt: S(301), elapsedMs: 29000 }, 'the reviewer\'s session events are not "applying"');
  assert.equal(now(upTo(22), 340), null, 'the sign-off waits for the person');
});

test('#328 current: the accept merges, then the issues are filed, then the run ended has no moment', () => {
  assert.deepEqual(now(upTo(23), 405), { id: 'merging', startedAt: S(400), elapsedMs: 5000 });
  assert.deepEqual(now(upTo(26), 425), { id: 'filing-issues', startedAt: S(415), elapsedMs: 10000 });
  assert.equal(now(upTo(27), 435), null);
  assert.equal(now(RUN, 500), null, 'the run ended');
});

test('#328 current: "Back to the edit" and a blocked merge are no moment; an approved retry merges again', () => {
  const back = [...upTo(22), { ts: at(400), type: 'approval.resolved', approval_id: 'g2', step_id: 'approval', choice: 'revise', by: 'user' }];
  assert.equal(now(back, 410), null);
  const blocked = [...upTo(23), { ts: at(410), type: 'approval.requested', approval_id: 'g3', step_id: 'merge_blocked' }];
  assert.equal(now(blocked, 420), null);
  const retry = [...blocked, { ts: at(500), type: 'approval.resolved', approval_id: 'g3', step_id: 'merge_blocked', approved: true, by: 'user' }];
  assert.deepEqual(now(retry, 503), { id: 'merging', startedAt: S(500), elapsedMs: 3000 });
});

// #366 the review runs right after the draft and the sign-off is the edit gate's accept (no approval step)
test('#366 current: the sign-off answered at the edit gate merges; its "Review again" reads again, no merge', () => {
  const reviewed = [...upTo(10),
    { ts: at(150), type: 'step.started', step_id: 'review', visit: 1, step_type: 'agent', agent: 'reviewer' },
    { ts: at(180), type: 'step.finished', step_id: 'review', visit: 1, output: { score: 7, summary: 'ok', notes: [] } },
    { ts: at(180), type: 'step.started', step_id: 'edit', visit: 1, step_type: 'human_edit' },
    { ts: at(181), type: 'approval.requested', approval_id: 'g1', step_id: 'edit', edit: { agent: 'writer' } }];
  assert.equal(now(reviewed, 190), null, 'the edit gate after the review waits for the person');
  const again = [...reviewed, { ts: at(200), type: 'approval.resolved', approval_id: 'g1', step_id: 'edit', choice: 'review_again', by: 'user' }];
  assert.equal(now(again, 201), null, '"Review again" is no merge');
  const accept = [...reviewed, { ts: at(200), type: 'approval.resolved', approval_id: 'g1', step_id: 'edit', choice: 'accept', by: 'user' }];
  assert.deepEqual(now(accept, 205), { id: 'merging', startedAt: S(200), elapsedMs: 5000 });
  const merged = [...accept, { ts: at(212), type: 'action.executed', command: 'merge: local', exit_code: 0, output: 'merged' }];
  assert.deepEqual(plain(load().stretches(merged)).filter((s) => s.id === 'merging'), [{ id: 'merging', ms: 12000 }]);
});

test('#328 current: only real data, no event or unknown events only give no moment', () => {
  const { current } = load();
  assert.equal(plain(current([], S(10))), null);
  assert.equal(plain(current(undefined, S(10))), null);
  assert.equal(plain(current([{ ts: at(0), type: 'workflow.started' }, { ts: at(1), type: 'log', level: 'info', message: 'x' }], S(10))), null);
  assert.equal(plain(current([{ ts: at(0), type: 'step.started', step_id: 'something_else', visit: 1 }], S(10))), null, 'a step of no moment');
});

test('#328 current: a writer turn of the edit gate that stopped ends "applying"; the review\'s stopped turn does not', () => {
  const stopped = [...upTo(13), { ts: at(230), type: 'session.attempt_stopped', session_id: 'w', turn: 3, step_id: 'edit', reason: 'error' }];
  assert.equal(now(upTo(13), 220)?.id, 'applying', 'the request is being applied before it stops');
  assert.equal(now(stopped, 240), null, 'the stopped turn ends the moment');
  const reviewStopped = [...upTo(18), { ts: at(310), type: 'session.attempt_stopped', session_id: 'r', turn: 1, step_id: 'review', reason: 'error' }];
  assert.equal(now(reviewStopped, 320)?.id, 'reviewing', 'only the edit gate\'s writer turn counts');
});

test('#328 RUN_ENDED: the one list of the events that end a run, run.interrupted included; after it no moment', () => {
  const { RUN_ENDED, current } = load();
  assert.deepEqual(Array.from(RUN_ENDED).sort(), ['run.cancelled', 'run.failed', 'run.finished', 'run.interrupted', 'workflow.finished']);
  assert.equal(plain(current([...upTo(18), { ts: at(310), type: 'run.interrupted' }], S(320))), null);
});

// ---- stretches and usual --------------------------------------------------------------------------------
test('#328 stretches: a writer turn of the edit gate that stopped gives no duration; the next one does', () => {
  const { stretches } = load();
  const events = [...upTo(13), { ts: at(230), type: 'session.attempt_stopped', session_id: 'w', turn: 3, step_id: 'edit' },
    { ts: at(240), type: 'session.message_sent', session_id: 'w', turn: 4, step_id: 'edit' },
    { ts: at(285), type: 'session.message_received', session_id: 'w', turn: 4, step_id: 'edit' }];
  // #566: the 150 s split into reading (scope, evidence) 30 s and the first draft 120 s
  assert.deepEqual(plain(stretches(events)), [{ id: 'reading', ms: 30000 }, { id: 'first-draft', ms: 120000 }, { id: 'applying', ms: 45000 }]);
});

test('#328 stretches: each finished moment of a run with its duration, in order', () => {
  const { stretches } = load();
  assert.deepEqual(plain(stretches(RUN)), [
    { id: 'reading', ms: 30000 }, // #566: scope and evidence are their own 'reading' stretch
    { id: 'first-draft', ms: 120000 }, // #566: the first draft is the draft step only
    { id: 'applying', ms: 60000 },
    { id: 'reviewing', ms: 30000 },
    { id: 'merging', ms: 15000 },
    { id: 'filing-issues', ms: 20000 },
  ]);
  // #566: reading and the first draft are two stretches
  assert.deepEqual(plain(stretches(upTo(17))), [{ id: 'reading', ms: 30000 }, { id: 'first-draft', ms: 120000 }, { id: 'applying', ms: 60000 }], 'the review still running is left out');
  assert.deepEqual(plain(stretches([])), []);
});

// a past run: the first draft `draft` s, then each request of `applies` (s), then a review of `review` s (or none)
function pastRun({ draft, applies = [], review = null }) {
  const ev = [{ ts: at(0), type: 'step.started', step_id: 'draft', visit: 1 }, { ts: at(draft), type: 'step.finished', step_id: 'draft', visit: 1 },
    { ts: at(draft), type: 'approval.requested', approval_id: 'g', step_id: 'edit', edit: { agent: 'writer' } }];
  let s = draft + 10;
  applies.forEach((a, i) => {
    ev.push({ ts: at(s), type: 'session.message_sent', session_id: 'w', turn: i + 2, step_id: 'edit' });
    ev.push({ ts: at(s + a), type: 'session.message_received', session_id: 'w', turn: i + 2, step_id: 'edit' });
    s += a + 10;
  });
  if (review != null) {
    ev.push({ ts: at(s), type: 'step.started', step_id: 'review', visit: 1 });
    ev.push({ ts: at(s + review), type: 'step.finished', step_id: 'review', visit: 1 });
  }
  return ev;
}

test('#328 usual: the median of the past runs\' finished stretches of that moment', () => {
  const { usual } = load();
  const runs = [pastRun({ draft: 120, applies: [60, 40] }), pastRun({ draft: 600, applies: [20, 100] }), pastRun({ draft: 150 })];
  assert.equal(usual(runs, 'first-draft'), 150000, 'median of 120 s, 600 s and 150 s');
  assert.equal(usual(runs, 'applying'), 50000, 'every request counts: 20, 40, 60, 100 s → the mean of 40 and 60');
  assert.equal(usual([pastRun({ draft: 10, review: 30 })], 'reviewing'), 30000);
});

test('#328 usual: unknown (null) when no past run has a finished stretch of that moment', () => {
  const { usual } = load();
  const runs = [pastRun({ draft: 120, applies: [60] })];
  assert.equal(usual(runs, 'reviewing'), null);
  assert.equal(usual(runs, 'merging'), null);
  assert.equal(usual([], 'first-draft'), null);
  const cut = [{ ts: at(0), type: 'step.started', step_id: 'review', visit: 1 }, { ts: at(5), type: 'run.interrupted' }];
  assert.equal(usual([cut], 'reviewing'), null, 'a stretch that never finished is no duration');
});

// ---- duration -----------------------------------------------------------------------------------------
test('#328 duration: "12 s", "1 min 12 s", "2 min", seconds floored', () => {
  const { duration } = load();
  assert.deepEqual([12000, 72000, 72900, 120000, 400, 0].map((ms) => duration(ms)), ['12 s', '1 min 12 s', '1 min 12 s', '2 min', '0 s', '0 s']);
});

// ---- the page part --------------------------------------------------------------------------------------
const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function page(lang = 'en') {
  const I18n = require('@craftorio/shared/i18n');
  // the page loads DocModel before docs-run.js (#566: the documents named by DocModel.ACCEPTED's keys)
  const sandbox = { t: (k, p) => I18n.t(k, p, lang), esc: escHtml, console, DocModel: require('@craftorio/shared/doc-model') };
  sandbox.window = sandbox;
  const f = path.join(DIR, 'docs-run.js');
  vm.runInNewContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: path.basename(f) });
  return { api: sandbox.DocsRun || {}, t: sandbox.t };
}
const tags = (html, mark) => [...String(html).matchAll(/<[a-zA-Z][^>]*>/g)].map((m) => m[0]).filter((x) => x.includes(mark));
const attr = (tag, name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag) || [])[1];
const textOf = (html) => String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
// the text inside the first element whose opening tag carries `mark`
function inner(html, mark) {
  const s = String(html);
  const i = s.indexOf(mark);
  if (i < 0) return '';
  const open = s.lastIndexOf('<', i);
  const name = /^<([a-zA-Z0-9-]+)/.exec(s.slice(open))[1];
  const start = s.indexOf('>', i) + 1;
  let depth = 1;
  const re = new RegExp(`<(/?)${name}\\b[^>]*>`, 'g');
  re.lastIndex = start;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    depth += m[1] ? -1 : 1;
    if (!depth) return textOf(s.slice(start, m.index));
  }
  return textOf(s.slice(start));
}

test('#328 in the page the module is window.DocsRun with the pure functions and momentHtml', () => {
  const { api } = page();
  assert.deepEqual(['current', 'stretches', 'usual', 'duration', 'momentHtml'].map((k) => typeof api[k]), Array(5).fill('function'));
});

test('#328 momentHtml: the moment named by its id, its elapsed time and the usual duration', () => {
  const { api, t } = page('pt-BR');
  const html = String(api.momentHtml({ moment: { id: 'reviewing', startedAt: S(301), elapsedMs: 12000 }, usualMs: 30000 }));
  const m = tags(html, 'data-testid="docs-run-moment"');
  assert.deepEqual(m.map((x) => attr(x, 'data-moment')), ['reviewing']);
  assert.equal(textOf(html).includes(textOf(t('docs.run_moment_reviewing'))), true, textOf(html));
  assert.equal(inner(html, 'data-testid="docs-run-elapsed"'), '12 s');
  const usual = inner(html, 'data-testid="docs-run-usual"');
  assert.equal(usual.includes('30 s'), true, usual);
  assert.equal(usual.includes('costuma levar'), true, usual);
});

test('#328 momentHtml: each moment its own state; "1 min 12 s" for the first draft', () => {
  const { api, t } = page('en');
  for (const id of ['first-draft', 'applying', 'reviewing', 'merging', 'filing-issues']) {
    const html = String(api.momentHtml({ moment: { id, startedAt: S(0), elapsedMs: 72000 }, usualMs: 120000 }));
    assert.deepEqual(tags(html, 'data-testid="docs-run-moment"').map((x) => attr(x, 'data-moment')), [id]);
    // #566: the first draft's label names the document (the intent when none is given)
    assert.equal(textOf(html).includes(textOf(t(`docs.run_moment_${id.replace(/-/g, '_')}`, { document: t('docs.run_document_intent') }))), true, `${id}: ${textOf(html)}`);
    assert.equal(inner(html, 'data-testid="docs-run-elapsed"'), '1 min 12 s');
    assert.equal(inner(html, 'data-testid="docs-run-usual"').includes('2 min'), true, id);
  }
});

test('#328 momentHtml: the usual duration left out when unknown; nothing without a moment', () => {
  const { api } = page('en');
  const html = String(api.momentHtml({ moment: { id: 'applying', startedAt: S(0), elapsedMs: 5000 }, usualMs: null }));
  assert.equal(tags(html, 'data-testid="docs-run-moment"').length, 1);
  assert.equal(tags(html, 'data-testid="docs-run-usual"').length, 0);
  assert.equal(String(api.momentHtml({ moment: null, usualMs: 30000 })).trim(), '');
});

// ---- i18n ---------------------------------------------------------------------------------------------
const catalog = (lang) => JSON.parse(fs.readFileSync(path.join(I18N, `${lang}.json`), 'utf8'));
const KEYS = ['docs.run_moment_first_draft', 'docs.run_moment_applying', 'docs.run_moment_reviewing', 'docs.run_moment_merging', 'docs.run_moment_filing_issues', 'docs.run_usual'];

test('#328 i18n: every language catalog has the run moments\' texts', () => {
  const langs = fs.readdirSync(I18N).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
  assert.deepEqual(['en', 'pt-BR'].filter((l) => !langs.includes(l)), []);
  for (const lang of langs) {
    const cat = catalog(lang);
    assert.deepEqual(KEYS.filter((k) => typeof cat[k] !== 'string' || !cat[k].trim()), [], `missing in ${lang}.json`);
    assert.equal(cat['docs.run_usual'].includes('{duration}'), true, `${lang}: docs.run_usual without {duration}`);
  }
});

test('#328 i18n: the pt-BR moments as the frames say them', () => {
  const pt = catalog('pt-BR');
  assert.match(String(pt['docs.run_moment_first_draft']), /escrevendo \{document\}/i); // #566: the first draft names the document
  assert.match(String(pt['docs.run_moment_applying']), /Aplicando pedidos/);
  assert.match(String(pt['docs.run_moment_reviewing']), /preparando o documento/i);
  assert.match(String(pt['docs.run_moment_merging']), /merge/i);
  assert.match(String(pt['docs.run_moment_filing_issues']), /issues/i);
  assert.match(String(pt['docs.run_usual']), /costuma levar/);
});
