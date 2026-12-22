// Walk the same reading controls as the owner. No approval or network action here.
const assert = require('node:assert/strict');
async function pressReading(app, id) {
  const selector = id === 'approve' || id === 'revisit' ? '#docs-read-finish' : '#docs-section-nav';
  assert.ok(app.el(selector).innerHTML.includes('data-docs-read="' + id + '"'), 'missing reading action ' + id);
  await app.click('#read-' + id, { dataset: { docsRead: id }, attrs: { 'data-docs-read': id }, within: [selector, '#docs-editor'] });
  await app.settle(12);
}

async function readSections(app) {
  app.run('window.matchMedia = () => ({ matches: true })');
  const before = app.callsTo('acceptDoc').length;
  for (let i = 0; i < 20 && app.el('#docs-section-nav').innerHTML.includes('data-docs-read="mark"'); i++) {
    await pressReading(app, 'mark');
  }
  assert.equal(app.callsTo('acceptDoc').length, before, 'reading must never approve a document');
  assert.ok(app.el('#docs-read-finish').innerHTML.includes('data-docs-read="approve"'));
}
module.exports = { readSections, pressReading };
