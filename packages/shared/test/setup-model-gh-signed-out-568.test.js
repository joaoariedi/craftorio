// #568 SetupModel.ghSignedOut(text) (packages/shared/setup-model.js): true when the GitHub CLI's message says it is not
// signed in, read by the plan's issues failure (Documents) and the Usage card (#410), so both say "sign in" in plain
// words instead of gh's own text. Messages as gh prints them.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => require('../setup-model');

test('#568 ghSignedOut: gh\'s "not logged into any GitHub hosts" message is signed out', () => {
  assert.equal(load().ghSignedOut('gh: You are not logged into any GitHub hosts. To log in, run: gh auth login'), true);
});

test('#568 ghSignedOut: gh\'s "To get started with GitHub CLI" message is signed out', () => {
  assert.equal(load().ghSignedOut('To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable.'), true);
});

test('#568 ghSignedOut: another gh error is not signed out', () => {
  assert.equal(load().ghSignedOut('GraphQL: Could not resolve to a Repository with the name \'o/r\'. (repository)'), false);
});

test('#568 ghSignedOut: empty, null and undefined are not signed out', () => {
  const { ghSignedOut } = load();
  assert.deepEqual([ghSignedOut(''), ghSignedOut(null), ghSignedOut(undefined)], [false, false, false]);
});
