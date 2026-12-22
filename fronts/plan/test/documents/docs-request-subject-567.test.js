// #567 one rule for a document request's commit subject: docs:apply-request writes it, the editor finds an applied
// review note again by it (DocModel.requestSubject)
const test = require('node:test');
const assert = require('node:assert/strict');
const DocModel = require('@craftorio/shared/doc-model');

test('#567 a request subject is one line of at most 120 characters', () => {
  assert.equal(DocModel.requestSubject('  Apply the note\n on  #a:\tfix it  '), 'Apply the note on #a: fix it');
  assert.equal(DocModel.requestSubject('x'.repeat(300)).length, 120);
  assert.equal(DocModel.requestSubject(undefined), '');
});
