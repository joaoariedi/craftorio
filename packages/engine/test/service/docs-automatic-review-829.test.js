// #829 Documents channels: the internal review and the owner's sign-off, with a throwaway repository.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const docs = require('../../fronts/plan/domains/docs');
const channels = require('../../fronts/plan/channels/docs');
const { makeRepo, tempDir } = require('../repo-workflow-fixtures-485');

const SOURCE = 'docs/work/export/intent.md';
const TRANSLATION = 'docs/work/export/intent.pt-BR.md';
const TARGET = { projectId: 'project', item: 'export', doc: 'intent', runId: 'run' };
const APPROVAL = { step_id: 'edit' };
const SOURCE_TEXT = [
  '---', 'item: export', 'stage: intent', 'status: draft', 'date: 2026-12-01', 'translation: intent.pt-BR.md', '---',
  '# Intent: export', '## Problem', 'The export fails. The export fails.', '## Proposed outcome', 'The export works.',
  '## Affected users and systems', 'Readers.', '## Constraints', 'No new dependency.', '## Open questions',
  '**D1. Which file format?**', '**Recommended:** CSV', '',
].join('\n');
const TRANSLATED_TEXT = [
  '---', 'item: export', 'stage: intent', 'status: draft', 'date: 2026-12-01', 'source: intent.md', '---',
  '# Intent: export', '## Problema', 'Falha na exportacao. Falha na exportacao.', '## Resultado esperado', 'Exportar.',
  '## Usuarios e sistemas afetados', 'Leitores.', '## Restricoes', 'Sem nova dependencia.', '## Perguntas em aberto',
  '**D1. Qual formato?**', '**Recomendado:** CSV', '',
].join('\n');
const IMPROVED = {
  source_text: SOURCE_TEXT.replace('The export fails. The export fails.', 'The export fails.'),
  translation_text: TRANSLATED_TEXT.replace('Falha na exportacao. Falha na exportacao.', 'Falha na exportacao.'),
};

// #894 the reported run's two fixes: one on a requirement's line (protected), one on an ordinary list item
const REQUIREMENT = '**R1. An account is connected.** Nothing is charged without it.';
const REQUIREMENT_PT = '**R1. Uma conta foi conectada.** Nada e cobrado sem ela.';
const LIST_ITEM = '- Claude Code: I found no reading of the percentage used in the code.';
const LIST_ITEM_PT = '- Claude Code: nao achei leitura do percentual usado no codigo.';
const FIXED_ITEM = '- Claude Code: No reading of the used percentage was found in the code.';
const FIXED_ITEM_PT = '- Claude Code: Nenhuma leitura do percentual usado foi encontrada no codigo.';
const MIXED = {
  source: SOURCE_TEXT.replace('The export works.', `The export works.\n\n${REQUIREMENT}\n\n${LIST_ITEM}`),
  translation: TRANSLATED_TEXT.replace('Exportar.', `Exportar.\n\n${REQUIREMENT_PT}\n\n${LIST_ITEM_PT}`),
};

function setup(t, { source = SOURCE_TEXT, translation = TRANSLATED_TEXT } = {}) {
  const repo = makeRepo(t, { [SOURCE]: source, [TRANSLATION]: translation });
  const events = []; // #894 what the service records in the run (the engine's emitEvent, kept in events.jsonl)
  const run = {
    emitEvent: (type, data = {}) => { events.push({ type, ...data }); },
    runId: TARGET.runId,
    wf: { metadata: { name: 'write-doc' }, steps: [{ id: 'automatic_review' }] },
    inputs: { item: TARGET.item, document: TARGET.doc },
    worktree: { workDir: repo.dir },
    approvals: new Map(),
  };
  const folder = tempDir(t, 'docs-review-829-');
  const ctx = { events: new EventEmitter(), active: new Map([[run.runId, run]]), runFolder: () => folder };
  const endpoints = channels(ctx);
  const emit = (ev) => ctx.events.emit('run:event', { run_id: TARGET.runId, ...ev });
  const read = () => docs.readDoc(repo.dir, TARGET);
  const startReview = () => {
    emit({ type: 'step.started', step_id: 'draft' });
    emit({ type: 'step.started', step_id: 'automatic_review' });
  };
  const finishApply = (output) => emit({ type: 'step.finished', step_id: 'automatic_apply', output });
  const sign = () => endpoints.find((c) => c.channel === 'docs:accept').fn(TARGET);
  const answer = () => ctx.verifyDocumentApproval(run, APPROVAL, 'accept');
  const openGate = () => run.approvals.set('gate', { gate: APPROVAL });
  return { repo, events, read, startReview, finishApply, sign, answer, openGate };
}

test('#829 the automatic review saves a valid correction in the source and translation before the edit', (t) => {
  const { repo, read, startReview, finishApply } = setup(t);
  startReview();
  const before = repo.head();
  finishApply(IMPROVED);
  const result = read();
  assert.equal(result.source.markdown, IMPROVED.source_text);
  assert.equal(result.translation.markdown, IMPROVED.translation_text);
  assert.notEqual(repo.head(), before);
  assert.equal(result.status, 'draft');
});

test('#829 the original stays if review changes add a decision, lose a translation or are based on old text', (t) => {
  const { repo, read, startReview, finishApply } = setup(t);
  startReview();
  const before = repo.head();
  finishApply({ ...IMPROVED, source_text: IMPROVED.source_text + '\n**D2. Add a request?**\n**Recommended:** No\n' });
  finishApply({ source_text: IMPROVED.source_text });
  assert.equal(read().source.markdown, SOURCE_TEXT);
  assert.equal(read().translation.markdown, TRANSLATED_TEXT);
  assert.equal(repo.head(), before);
  const newer = SOURCE_TEXT.replace('The export works.', 'The export works offline.');
  repo.write({ [SOURCE]: newer });
  finishApply(IMPROVED);
  assert.equal(read().source.markdown, newer);
  assert.equal(read().translation.markdown, TRANSLATED_TEXT);
  assert.equal(repo.head(), before);
});

const applyMixed = (t) => {
  const run = setup(t, MIXED);
  run.startReview();
  const before = run.repo.head();
  run.finishApply({
    source_text: MIXED.source.replace('without it.', 'without that confirmation.').replace(LIST_ITEM, FIXED_ITEM),
    translation_text: MIXED.translation.replace('sem ela.', 'sem essa confirmacao.').replace(LIST_ITEM_PT, FIXED_ITEM_PT),
  });
  return { ...run, before };
};

test('#894 a fix on a protected line is left out and the independent fix is applied in both languages, in one commit', (t) => {
  const { repo, read, before } = applyMixed(t);
  assert.equal(read().source.markdown, MIXED.source.replace(LIST_ITEM, FIXED_ITEM));
  assert.equal(read().translation.markdown, MIXED.translation.replace(LIST_ITEM_PT, FIXED_ITEM_PT));
  assert.equal(repo.git('rev-list', '--count', `${before}..HEAD`), '1');
});

test('#894 the run records one event that names the requirement whose fix was left out', (t) => {
  const { events } = applyMixed(t);
  assert.equal(events.length, 1, JSON.stringify(events));
  assert.match(JSON.stringify(events[0]), /\bR1\b/);
});

test('#894 the event says partly applied, with the commit and the reason of the fix left out', (t) => {
  const { repo, events } = applyMixed(t);
  assert.deepEqual(events, [{
    type: 'document.review', step_id: 'automatic_apply', status: 'partly_applied', applied: ['R1'],
    omitted: [{ section: 'R1', reason: 'protected_text' }], commit: repo.head(),
  }]);
});

// the run's one event after an apply that writes nothing: both files and Git stay as they were
function nothingWritten(t, { review = IMPROVED, texts, before = () => {} } = {}) {
  const run = setup(t, texts);
  const { source, translation } = { source: SOURCE_TEXT, translation: TRANSLATED_TEXT, ...texts };
  run.startReview();
  const head = run.repo.head();
  before(run);
  run.finishApply(review);
  assert.equal(run.repo.head(), head);
  assert.equal(run.events.length, 1, JSON.stringify(run.events));
  const { type, step_id: step, ...said } = run.events[0];
  assert.deepEqual([type, step], ['document.review', 'automatic_apply']);
  return { ...run, said, unchanged: () => assert.deepEqual([run.read().source.markdown, run.read().translation.markdown], [source, translation]) };
}
const notApplied = (omitted) => ({ status: 'not_applied', applied: [], omitted: [omitted] });

test('#894 every fix applied, and no change at all, are recorded too', (t) => {
  const { repo, events, startReview, finishApply } = setup(t);
  startReview();
  finishApply(IMPROVED);
  assert.deepEqual(events, [{ type: 'document.review', step_id: 'automatic_apply', status: 'applied', applied: ['Problem'], omitted: [], commit: repo.head() }]);
  const { said, unchanged } = nothingWritten(t, { review: { source_text: SOURCE_TEXT, translation_text: TRANSLATED_TEXT } });
  assert.deepEqual(said, { status: 'no_change', applied: [], omitted: [] });
  unchanged();
});

test('#894 a decision added, a translation missing and an answer without text are refused with their reason', (t) => {
  const added = nothingWritten(t, { review: { ...IMPROVED, source_text: `${IMPROVED.source_text}\n**D2. Add a request?**\n**Recommended:** No\n` } });
  assert.deepEqual(added.said, notApplied({ section: 'D2', reason: 'protected_structure' }));
  added.unchanged();
  const alone = nothingWritten(t, { review: { source_text: IMPROVED.source_text } });
  assert.deepEqual(alone.said, notApplied({ section: 'document', reason: 'translation_mismatch' }));
  alone.unchanged();
  const empty = nothingWritten(t, { review: {} });
  assert.deepEqual(empty.said, notApplied({ section: 'document', reason: 'missing_text' }));
  empty.unchanged();
});

test('#894 a document changed meanwhile and a review with no base are refused with their reason', (t) => {
  const newer = SOURCE_TEXT.replace('The export works.', 'The export works offline.');
  const changed = nothingWritten(t, { before: ({ repo }) => repo.write({ [SOURCE]: newer }) });
  assert.deepEqual(changed.said, notApplied({ section: 'document', reason: 'document_changed' }));
  assert.equal(changed.read().source.markdown, newer);
  const baseless = setup(t);
  baseless.finishApply(IMPROVED);
  assert.deepEqual(baseless.events.map(({ status, omitted }) => ({ status, omitted })), [{ status: 'not_applied', omitted: [{ section: 'document', reason: 'missing_base' }] }]);
});

test('#894 a text the document check refuses is recorded with its problems', (t) => {
  // the document itself misses a section, so the check refuses any text of it
  const texts = { source: SOURCE_TEXT.replace('## Constraints', '## Limits'), translation: TRANSLATED_TEXT };
  const { said, unchanged } = nothingWritten(t, { texts, review: { ...IMPROVED, source_text: IMPROVED.source_text.replace('## Constraints', '## Limits') } });
  assert.equal(said.status, 'not_applied');
  assert.deepEqual(said.omitted.map(({ section, reason }) => [section, reason]), [['Problem', 'document_check']]);
  assert.match(said.omitted[0].problems.join(' '), /no "Constraints" section/);
  unchanged();
});

test('#894 an unexpected error is recorded and leaves the last valid text, never half a review', (t) => {
  t.mock.method(console, 'error', () => {});
  // Git cannot commit: another process holds its index
  const { said, unchanged } = nothingWritten(t, { before: ({ repo }) => repo.write({ '.git/index.lock': '' }) });
  assert.equal(said.omitted[0].reason, 'error');
  assert.match(said.omitted[0].message, /index\.lock/);
  unchanged();
});

test('#829 sign-off waits for the edit gate and all recorded answers in both languages', (t) => {
  const { repo, read, sign, answer, openGate } = setup(t);
  assert.throws(sign, /ready before signing off/);
  openGate();
  assert.throws(sign, /required product questions/);
  assert.throws(answer, /required product questions/);
  repo.write({ [SOURCE]: SOURCE_TEXT.replace('**Recommended:** CSV', "**Chosen:** I don't know") });
  assert.throws(sign, /required product questions/);
  repo.write({ [TRANSLATION]: TRANSLATED_TEXT.replace('**Recomendado:** CSV', '**Escolhido:** N\u00e3o sei') });
  assert.throws(answer, /Sign off the document/);
  assert.equal(sign().status, 'accepted');
  assert.doesNotThrow(answer);
  assert.match(read().translation.markdown, /\*\*Escolhido:\*\* N\u00e3o sei/);
});
