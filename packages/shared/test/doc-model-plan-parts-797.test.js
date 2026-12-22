'use strict';
// #797 DocModel's reader of the plan's parts an issue made from a step carries (docs-signoff.js issueBody):
// planFiles(markdown), the paths of `## Files that change` / `## Arquivos que mudam`; planProof(markdown), the parts
// of `## Proof` / `## Prova`; stepPlan({ files, proof }, step), the step's files (all when it names none) and its
// Proof part (the parts about its files or requirements, else the whole Proof) as one sentence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planFiles, planProof, stepFiles, stepPlan } = require('../doc-model');

const PLAN = [
  '# Plan: Cart',
  '',
  '## Files that change',
  '',
  '**New**',
  '- `src/cart-store.js`: keeps the cart, read through `window.localStorage`',
  '',
  '**Changed**',
  '- `src/cart.js`, `src/cart/view.js`: read through the store',
  '- `docs/cart.md`: the store',
  '',
  '## Order of work',
  '',
  '1. Create src/cart-store.js (R1).',
  '',
  '## Proof',
  '',
  '- R1: `test/cart-store.test.js` reloads the cart.',
  '- The view: a screenshot of `src/cart/view.js`',
  '  after a reload.',
  '',
  '## Progress',
  '',
].join('\n');

test('#797 planFiles: each line\'s first code span and the next ones with a folder, never a symbol', () => {
  assert.deepEqual(planFiles(PLAN), ['src/cart-store.js', 'src/cart.js', 'src/cart/view.js', 'docs/cart.md']);
});

test('#797 planFiles reads the Portuguese heading; no section gives []', () => {
  assert.deepEqual(planFiles('## Arquivos que mudam\n\n- `a/b.js`: novo\n'), ['a/b.js']);
  assert.deepEqual(planFiles('# Plan\n\n## Order of work\n\n1. A step\n'), []);
  assert.deepEqual(planFiles(undefined), []);
});

test('#797 planProof: the list items, a continuation line joined to its item; "## Prova" too', () => {
  assert.deepEqual(planProof(PLAN), ['R1: `test/cart-store.test.js` reloads the cart.', 'The view: a screenshot of `src/cart/view.js` after a reload.']);
  assert.deepEqual(planProof('## Prova\n\nTestes da store.\n\nUma captura.\n'), ['Testes da store.', 'Uma captura.']);
});

test('#797 stepPlan: the files the step names and the Proof parts about them or its requirements', () => {
  const plan = { files: planFiles(PLAN), proof: planProof(PLAN) };
  assert.deepEqual(stepPlan(plan, 'Create src/cart-store.js (R1).'), { files: ['src/cart-store.js'], proof: 'R1: `test/cart-store.test.js` reloads the cart.' });
  assert.deepEqual(stepPlan(plan, 'Render `view.js` from the store.'), { files: ['src/cart/view.js'], proof: 'The view: a screenshot of `src/cart/view.js` after a reload.' });
});

test('#797 stepFiles: the files a step names, with or without backticks; [] when it names none', () => {
  const files = planFiles(PLAN);
  assert.deepEqual(stepFiles(files, 'Edit src/cart.js and `docs/cart.md`.'), ['src/cart.js', 'docs/cart.md']);
  assert.deepEqual(stepFiles(files, 'Release notes.'), []);
});

test('#797 stepPlan: a step naming no file gets all of them and the whole Proof', () => {
  const plan = { files: planFiles(PLAN), proof: planProof(PLAN) };
  assert.deepEqual(stepPlan(plan, 'Release notes.'), {
    files: ['src/cart-store.js', 'src/cart.js', 'src/cart/view.js', 'docs/cart.md'],
    proof: 'R1: `test/cart-store.test.js` reloads the cart; The view: a screenshot of `src/cart/view.js` after a reload.',
  });
});

test('#797 stepPlan: a file\'s name never matches a longer one ("cart.js" is not "my-cart.js"); no Proof gives \'\'', () => {
  assert.deepEqual(stepPlan({ files: ['src/cart.js', 'src/my-cart.js'], proof: [] }, 'Change my-cart.js.'), { files: ['src/my-cart.js'], proof: '' });
});
