// #567 each note in its place (fronts/plan/views/docs/docs-review.js, group): a note about a section of the document is
// shown with that section; "General" only holds the notes about the whole document. Beyond the anchors
// docs-anchors-569.test.js covers (the section's id, the rubric's criterion), a section is found by:
// - its title as the document writes it ("Proposed outcome", "## Problem"), whatever the case or the accents;
// - the note's quote, when the anchor names no section and the passage is in exactly one.
// A quote found in several sections is no guess, and a note naming no section and quoting nothing stays general.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const review = require(path.join(__dirname, '..', '..', 'views', 'docs', 'docs-review.js'));
const { split } = require(path.join(__dirname, '..', '..', 'views', 'docs', 'docs-sections.js'));

const INTENT = ['# Intent: Export', '', '## Problem', '', 'People copy the runs by hand.', '', '## Proposed outcome', '', 'A button exports the runs as CSV.', '',
  '## Affected users and systems', '', 'Project owners.', ''].join('\n');
const INTENT_PT = ['# Intenção: Exportar', '', '## Problema', '', 'Cópia à mão.', '', '## Restrições', '', 'Nenhuma.', ''].join('\n');

// the key of the group the one note falls in
const placeOf = (note, md = INTENT) => Object.keys(review.group([{ severity: 'major', text: 'x', ...note }], split(md), 'intent')).join(', ');

for (const [anchor, section] of [
  ['Proposed outcome', 'proposed-outcome'],
  ['## Problem', 'problem'],
  ['#Affected users and systems', 'affected-users-and-systems'],
  ['PROPOSED OUTCOME', 'proposed-outcome'],
]) {
  test(`#567 a note anchored by the section's title, "${anchor}", is shown with the section`, () => {
    assert.equal(placeOf({ anchor }), section);
  });
}

test('#567 a title with accents finds its section', () => {
  assert.equal(placeOf({ anchor: 'Restrições' }, INTENT_PT), 'restricoes');
});

test('#567 a note whose anchor names no section is shown with the one section that holds its quote', () => {
  assert.equal(placeOf({ anchor: 'intent-scope', quote: 'A button exports the runs as CSV.' }), 'proposed-outcome');
  assert.equal(placeOf({ anchor: '', quote: 'copy the runs by hand' }), 'problem');
});

test('#567 a quote two sections hold is no guess: the note stays general', () => {
  assert.equal(placeOf({ anchor: 'intent-scope', quote: 'the runs' }), review.GENERAL);
});

test('#567 a note about the whole document stays general', () => {
  assert.equal(placeOf({ anchor: '' }), review.GENERAL);
  assert.equal(placeOf({ anchor: 'intent-translation' }), review.GENERAL);
});
