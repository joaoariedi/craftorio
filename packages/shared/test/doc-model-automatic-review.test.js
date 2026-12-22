// #894 which corrections of the automatic review reach the document (packages/shared/doc-automatic-review.js), on plain
// text: a safe fix is applied whatever else the answer changed, a rewritten protected line is left out, a protected line
// added, removed or moved refuses them all, and the two languages change together.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeReview } = require('../doc-automatic-review');

const doc = (...rows) => rows.join('\n');
const EN = doc(
  '---', 'item: x', 'status: draft', '---', '# Plan: X', '', '## Context', '', 'The export fails.', '', '- One: a first item.', '- Two: a second item.', '',
  '**R1. Exports work.** Nothing is lost', 'without a warning.', '', '**R2. Imports work.**', '',
  '## Example', '', '```', 'run export', '```', '', 'After the code.', '',
  '## Risks', '', '- It may be slow.', '- It may be big.', '',
  '## Open questions', '', '**D1. Which format?**', '- CSV', '- JSON', '**Recommended:** CSV', '',
);
const PT = doc(
  '---', 'item: x', 'status: draft', '---', '# Plano: X', '', '## Contexto', '', 'A exportacao falha.', '', '- Um: o primeiro item.', '- Dois: o segundo item.', '',
  '**R1. Exportar funciona.** Nada se perde', 'sem aviso.', '', '**R2. Importar funciona.**', '',
  '## Exemplo', '', '```', 'run export', '```', '', 'Depois do codigo.', '',
  '## Riscos', '', '- Pode ser lento.', '- Pode ser grande.', '',
  '## Perguntas em aberto', '', '**D1. Qual formato?**', '- CSV', '- JSON', '**Recomendado:** CSV', '',
);
const swap = (text, ...pairs) => pairs.reduce((out, [from, to]) => {
  assert.ok(out.includes(from), `the text has no ${from}`);
  return out.replace(from, to);
}, text);
const SAFE = ['The export fails.', 'The export stops.'];
const SAFE_PT = ['A exportacao falha.', 'A exportacao para.'];
const both = (en, pt) => mergeReview([EN, PT], [swap(EN, SAFE, ...en), swap(PT, SAFE_PT, ...pt)]);
const only = [swap(EN, SAFE), swap(PT, SAFE_PT)];

// the safe fix is applied, the other one left out
function partly(out, section, reason = 'protected_text') {
  assert.deepEqual(out, { texts: only, applied: ['Context'], omitted: [{ section, reason }] });
}
// nothing changes, whatever the answer had
function refused(out, section) {
  assert.deepEqual(out, { texts: [EN, PT], applied: [], omitted: [{ section, reason: 'protected_structure' }] });
}

test('#894 ordinary text reworded in place: a paragraph and one of two adjacent list items', () => {
  const after = [swap(EN, SAFE, ['a second item', 'the second item']), swap(PT, SAFE_PT, ['o segundo item', 'um segundo item'])];
  assert.deepEqual(mergeReview([EN, PT], after), { texts: after, applied: ['Context'], omitted: [] });
});

test('#894 the same text, or only blank lines changed: nothing to apply and nothing left out', () => {
  assert.deepEqual(mergeReview([EN, PT], [EN, PT]), { texts: [EN, PT], applied: [], omitted: [] });
  assert.deepEqual(mergeReview([EN, PT], [`${EN}\n`, swap(PT, ['\n\n- Um', '\n\n\n- Um'])]), { texts: [EN, PT], applied: [], omitted: [] });
});

test('#894 a rewritten requirement, decision, risk or code line is left out, named by its label or heading', () => {
  partly(both([['**R2. Imports work.**', '**R2. Imports always work.**']], [['**R2. Importar funciona.**', '**R2. Importar sempre funciona.**']]), 'R2');
  partly(both([['- JSON', '- YAML']], [['- JSON', '- YAML']]), 'D1');
  partly(both([['may be slow', 'can be slow']], [['Pode ser lento', 'Talvez seja lento']]), 'Risks');
  partly(both([['run export', 'run export --all']], [['run export', 'run export --all']]), 'Example');
});

test('#894 a requirement whose sentence goes on to the next line is left out whole, never half of it', () => {
  partly(both(
    [['Nothing is lost\nwithout a warning.', 'Nothing\nis lost without a notice.']],
    [['Nada se perde\nsem aviso.', 'Nada\nse perde sem um aviso.']],
  ), 'R1');
});

test('#894 a protected row added or removed, a changed heading or front matter: the whole batch is refused', () => {
  const d2 = '\n**D2. Add a request?**\n**Recommended:** No\n';
  refused(mergeReview([EN, PT], [swap(EN, SAFE) + d2, swap(PT, SAFE_PT) + d2]), 'D2');
  refused(both([['\n**R2. Imports work.**', '']], [['\n**R2. Importar funciona.**', '']]), 'R2');
  refused(both([['- It may be big.', '- It may be big.\n- It may break.']], []), 'Risks');
  refused(both([['## Example', '## Examples']], []), 'Examples');
  refused(both([['status: draft', 'status: accepted']], []), 'front matter');
});

test('#894 a protected row moved: the whole batch is refused', () => {
  const requirements = (text, a, b) => swap(text, [a, '@'], [b, a], ['@', b]);
  const after = requirements(swap(EN, SAFE), '**R1. Exports work.** Nothing is lost', '**R2. Imports work.**');
  assert.deepEqual(mergeReview([EN, PT], [after, only[1]]).omitted.map((o) => o.reason), ['protected_structure']);
  refused(both([['- It may be slow.\n- It may be big.', '- It may be big.\n- It may be slow.']], []), 'Risks');
});

test('#894 a fix protected in only one language is left out of both', () => {
  // the requirement goes on to a second line in the source only: an ordinary row there, the protected one in Portuguese
  const pt = swap(PT, ['Nada se perde\nsem aviso.', 'Nada se perde sem aviso.']);
  const out = mergeReview([EN, pt], [swap(EN, SAFE, ['without a warning', 'without a notice']), swap(pt, SAFE_PT, ['sem aviso', 'sem um aviso'])]);
  assert.deepEqual(out, { texts: [only[0], swap(pt, SAFE_PT)], applied: ['Context'], omitted: [{ section: 'R1', reason: 'protected_text' }] });
});

test('#894 a fix with no certain counterpart in the other language is left out of both', () => {
  partly(both([['After the code.', 'Below the code.']], []), 'Example', 'translation_mismatch');
  // the section has another number of passages in the translation: which one matches is a guess
  const pt = swap(PT, ['Depois do codigo.', 'Depois do codigo.\n\nOutro trecho.']);
  const out = mergeReview([EN, pt], [swap(EN, ['After the code.', 'Below the code.']), swap(pt, ['Depois do codigo.', 'Abaixo do codigo.'])]);
  assert.deepEqual(out, { texts: [EN, pt], applied: [], omitted: [{ section: 'Example', reason: 'translation_mismatch' }] });
});

test('#894 a passage removed or added in both languages is applied with its blank lines', () => {
  const removed = [swap(EN, ['After the code.\n\n', '']), swap(PT, ['Depois do codigo.\n\n', ''])];
  assert.deepEqual(mergeReview([EN, PT], removed), { texts: removed, applied: ['Example'], omitted: [] });
  const added = [swap(EN, ['- One', 'It stops.\n\n- One']), swap(PT, ['- Um', 'Ela para.\n\n- Um'])];
  assert.deepEqual(mergeReview([EN, PT], added), { texts: added, applied: ['Context'], omitted: [] });
});

test('#894 a passage moved is never lost: left out where it goes, it stays where it was', () => {
  const moved = swap(EN, ['The export fails.\n\n', ''], ['After the code.', 'After the code.\n\nThe export fails.']);
  const out = mergeReview([EN, PT], [moved, swap(PT, ['A exportacao falha.\n\n', ''])]);
  assert.deepEqual(out.texts, [EN, PT]);
  assert.deepEqual(out.omitted.map((o) => o.section), ['Context', 'Example']);
});

test('#894 a document without a translation, with Windows line ends: only the fixed line changes', () => {
  const crlf = EN.replace(/\n/g, '\r\n');
  const out = mergeReview([crlf, null], [swap(EN, SAFE, ['**R2. Imports', '**R2. All imports']), null]);
  assert.deepEqual(out, { texts: [swap(crlf, SAFE), null], applied: ['Context'], omitted: [{ section: 'R2', reason: 'protected_text' }] });
});
