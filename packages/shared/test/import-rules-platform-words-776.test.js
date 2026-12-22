// #776: ImportRules.platformWords says a text in the project's platform's own words through the platform registry
// (platforms/index.js findPlatform, projectPlatform; each adapter's request.noun), never a host rule of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { platformWords } = require('../import-rules');

test('#776 GitLab by its label or id reads its merge requests, capitals and plurals kept', () => {
  assert.equal(platformWords('Pull requests: one pull request.', 'GitLab'), 'Merge requests: one merge request.');
  assert.equal(platformWords('Sozinho, por pull request', 'gl'), 'Sozinho, por merge request');
});

test('#776 a platform known only by its address is found by the registry (a host naming GitLab)', () => {
  assert.equal(platformWords('A CI confere cada pull request', 'gitlab.acme.com', 'https://gitlab.acme.com/loja/site.git'), 'A CI confere cada merge request');
});

test('#776 GitHub, an unknown platform or the platforms in general keep the text as it is', () => {
  const text = 'A CI confere cada pull request';
  assert.equal(platformWords(text, 'GitHub'), text);
  assert.equal(platformWords(text, 'GitHub ou GitLab'), text);
  assert.equal(platformWords(text, 'git.acme.com', 'https://git.acme.com/loja/site.git'), text);
  assert.equal(platformWords(text, undefined), text);
});
