// #829 Primary document actions and the conditions that hold sign-off.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.join(__dirname, '..', '..', 'views', 'docs');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function load(lang = 'en') {
  const i18n = require('@craftorio/shared/i18n');
  i18n.setLanguage(lang);
  const DocModel = require('@craftorio/shared/doc-model');
  const sandbox = {
    esc,
    t: (...a) => i18n.t(...a),
    I18n: i18n,
    DocModel,
    console,
    DocsList: { isAcceptedStatus: (doc, status) => !!DocModel.isAcceptedStatus(doc, status), runOf: () => null, issueOf: () => null, isDone: () => false },
    DocsPanels: {
      openLabel: (doc) => doc,
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const f of ['docs-sections.js', 'docs-review.js', 'docs-decisions.js', 'docs-primary.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sandbox, { filename: f });
  return sandbox;
}
test.afterEach(() => require('@craftorio/shared/i18n').setLanguage('en'));

const WITH_DECISION = '# Spec\n\n## Design\n\nText.\n\n## Open questions\n\n**D1. Offline list?** Should it work offline? **Recommended:** yes.\n- Alternative: no.\n';
const NO_DECISION = '# Spec\n\n## Design\n\nText.\n';
const EDIT_GATE = { step_id: 'edit', edit: { agent: 'writer' }, choices: [{ id: 'review_again' }, { id: 'accept' }, { id: 'stop' }] };
const APPROVAL_GATE = { step_id: 'approval', choices: ['accept', 'revise'] };
const NOTES = [{ anchor: 'design', text: 'Say how.' }, { text: 'A general note.' }];

// the open document: a spec at the writer's edit gate by default
const doc = ({ doc: name = 'spec', md = WITH_DECISION, gate = EDIT_GATE, notes = [], answers = {}, ...rest } = {}) => ({
  doc: name, item: 'write-doc', gate, runId: gate ? 'r1' : null, notes, answers,
  data: { status: 'draft', source: { file: `docs/work/write-doc/${name}.md`, markdown: md }, translation: null }, ...rest,
});
const ITEMS = [{ item: 'write-doc', docs: [{ doc: 'intent', status: 'accepted' }, { doc: 'spec', status: 'draft' }] }];
// the step's label, state and reason, and its ghosts ("Apply N notes", "Review again")
function bar(S, o, review = {}) {
  const p = S.DocsPrimary.primaryAction(o, ITEMS, review);
  const ghosts = [].concat(p.secondary || []).filter(Boolean).map((s) => `${s.label}${s.disabled ? ' (off)' : ''}`);
  return { action: p.action, label: p.label, disabled: !!p.disabled, why: p.disabled ? p.why : '', help: p.help || '', ghosts };
}

test('#384 nothing holds it: the spec\'s sign-off reads "Approve the spec and write the plan", on', () => {
  const S = load();
  // #566: one verb saying both things it does; no help title
  assert.deepEqual(bar(S, doc({ md: NO_DECISION })), { action: 'accept', label: 'Approve the spec and write the plan', disabled: false, why: '', help: '', ghosts: [] });
  assert.deepEqual([bar(S, doc({ doc: 'intent', md: NO_DECISION })).label, bar(S, doc({ doc: 'intent', md: NO_DECISION })).help], ['Approve the intention and write the spec', '']); // #566: new label, no help
  assert.deepEqual([bar(S, doc({ doc: 'plan', md: NO_DECISION })).label, bar(S, doc({ doc: 'plan', md: NO_DECISION })).help], ['Approve the plan', '']); // #566: new label
});

test('#829 only unrecorded decisions hold sign-off across edit, legacy approval and no live writer', () => {
  const S = load();
  for (const gate of [EDIT_GATE, APPROVAL_GATE, null]) {
    const action = gate ? 'accept' : 'accept_without_run';
    const open = bar(S, doc({ gate, notes: NOTES, answers: { D1: { option: 0 } } }));
    assert.deepEqual([open.action, open.disabled, open.ghosts], [action, true, []]);
    assert.equal(open.why, S.t('docs.decisions_why_unanswered', { count: 1 }));
    const recorded = bar(S, doc({ gate, md: WITH_DECISION.replace('**Recommended:** yes.', '**Chosen:** yes.'), notes: NOTES }));
    assert.deepEqual([recorded.action, recorded.disabled, recorded.ghosts], [action, false, []]);
  }
});

test('#829 an in-flight request holds sign-off with a retry-safe reason', () => {
  const S = load();
  for (const busy of [{ requesting: true }, { sending: true }]) {
    const action = bar(S, doc({ ...busy, md: NO_DECISION }));
    assert.deepEqual([action.action, action.disabled, action.why], ['accept', true, 'Wait for the current request to finish.']);
  }
});

test('#829 review notes of every severity and unread changes leave sign-off available', () => {
  const S = load('pt-BR');
  const action = bar(S, doc({
    doc: 'intent', md: NO_DECISION, score: 5,
    notes: NOTES.map((note) => ({ ...note, severity: 'major' })),
    unreviewed: ['c1'],
  }));
  assert.deepEqual([action.label, action.disabled, action.ghosts], ['Aprovar a intenção e escrever a spec', false, []]);
});
