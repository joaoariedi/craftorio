// #697 I18n.formatOrdinal(n, lang?) (packages/shared/i18n.js): the ordinal of "4th time this week", in the
// engine's message and on the Run screen. English: 1st, 2nd, 3rd, 4th, 11th-13th, 21st, 22nd, 101st, 111th;
// Portuguese: the number with "ª" (4ª vez).
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('../i18n');

test('#697 formatOrdinal gives the English ordinal suffixes, teens included', () => {
  const cases = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', 10: '10th', 11: '11th', 12: '12th', 13: '13th', 21: '21st', 22: '22nd', 23: '23rd', 101: '101st', 111: '111th', 112: '112th' };
  for (const [n, want] of Object.entries(cases)) assert.equal(I18n.formatOrdinal(Number(n), 'en'), want, `${n}`);
});

test('#697 formatOrdinal in Portuguese is the number with ª', () => {
  assert.equal(I18n.formatOrdinal(4, 'pt-BR'), '4ª');
  assert.equal(I18n.formatOrdinal(1, 'pt-BR'), '1ª');
  assert.equal(I18n.formatOrdinal(21, 'pt-BR'), '21ª');
});
