'use strict';
// #319 DocModel.decisionCount (the open decisions of a draft, outside code blocks) and DocModel.summaryOf (the
// item card's one-line summary: the first paragraph under the first H2).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const DocModel = require('../doc-model');

test('decisionCount counts the writer\'s **D<n>. question** lines, not code blocks nor Recommended markers', () => {
  const md = [
    '# Title', '', '## Open decisions', '',
    '**D1. Which store keeps the drafts?**', '**Recommended:** a.', '',
    '**D2.** Second.', '',
    '```', '**D3. in code?**', '**Recommended:** b', '```',
  ].join('\n');
  assert.equal(DocModel.decisionCount(md), 2);
  assert.equal(DocModel.decisionCount('# No decisions'), 0);
  assert.equal(DocModel.decisionCount(undefined), null);
});

test('#327 decisionCount leaves out the decisions already answered (**Chosen:** / **Escolhido:**)', () => {
  const md = [
    '# Title', '', '## Open questions', '',
    '**D1. Offline?** **Chosen:** yes.', '',
    '**D2. Where the export lives**', '- **Escolhido:** um botão na lista.', '',
    '**D3. Export format**', '- **Recommended:** CSV.', '',
  ].join('\n');
  assert.equal(DocModel.decisionCount(md), 1);
  assert.deepEqual(['**Chosen:** yes.', '- **Escolhido:** sim', '**Recommended:** a', ''].map((s) => DocModel.isChosenLine(s)), [true, true, false, false]);
});

test('#829 a blank answer or an example in code does not answer a required product question', () => {
  const md = [
    '## Riscos',
    '**D1. Qual formato?**', '**Escolhido:**', '',
    '**D2. Qual tamanho?**', '~~~markdown', '**Escolhido:** A4', '~~~', '',
    '**D3. Qual fonte?**', '**Escolhido:** Não sei',
  ].join('\n');
  assert.equal(DocModel.decisionCount(md), 2);
});

test('summaryOf returns the first paragraph under the first H2', () => {
  const md = ['# Idea', '', '## Problem', '', 'The row has', 'no name.', '', 'Second paragraph.', '## Next', 'x'].join('\n');
  assert.equal(DocModel.summaryOf(md), 'The row has no name.');
  assert.equal(DocModel.summaryOf('# Only a title\n\ntext'), '');
  assert.equal(DocModel.summaryOf(null), '');
});
