// #670 internals: the one rule of "which mockups an issue's text names" (ui-review-checks.js
// issueMockups), shared by the run and the split (po-split.js childBody).
const test = require('node:test');
const assert = require('node:assert/strict');
const { issueMockups, mockupLinks } = require('../../engine/ui-review-checks');
const { childBody } = require('../../domains/po/po-split');

test('issueMockups: embedded images, links and the spec\'s repository paths, each once', () => {
  const text = '![mock-1.jpg](https://x/a.png)\n[mock-2.jpg](https://x/b)\nSee docs/work/item/images/mock-3.jpg and ![](docs/work/item/mock-1.jpg)';
  assert.deepEqual(issueMockups(text).map((m) => m.file), ['mock-1.jpg', 'mock-2.jpg', 'mock-3.jpg']);
});

test('issueMockups: an HTML mockup only from the repository, never an outside page', () => {
  assert.deepEqual(issueMockups('[guide](https://site/page.html)'), []);
  assert.deepEqual(issueMockups('[wizard](docs/work/item/wizard.html)').map((m) => m.file), ['wizard.html']);
  assert.deepEqual(issueMockups('![shot](https://site/mock-1.png)').map((m) => m.file), ['mock-1.png']);
});

test('childBody: a sibling\'s mockup listed by repository path stays out of the child', () => {
  const parent = {
    number: 9,
    title: 'Wizard',
    body: [
      '## Tasks', '',
      '- [ ] Home matches `mock-1.jpg`',
      '- [ ] Settings matches `mock-2.jpg`', '',
      '## Mockups', '',
      '- docs/work/item/mock-1.jpg',
      '- docs/work/item/mock-2.jpg',
    ].join('\n'),
  };
  const body = childBody({ parent, child: { tasks: [1] }, index: 0, total: 2 });
  assert.match(body, /docs\/work\/item\/mock-1\.jpg/);
  assert.doesNotMatch(body, /docs\/work\/item\/mock-2\.jpg/);
});

// #938 the forms plan-to-issues writes: a page at a commit (GitHub, GitLab) or a path at a commit without a remote
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
test('#938 mockupLinks: the links the plan writes, each once, two images with one name as two', () => {
  const refs = [
    `https://github.com/acme/docs/blob/${SHA}/intents/x/images/menu.png?raw=true`,
    `https://gitlab.acme.com/team/docs/-/raw/${SHA}/intents/y/images/menu.png`,
    `docs/work/x/images/Tela%20%281%29.png?at=${SHA}`,
    `intents/x/proto.html?at=${SHA}`,
  ];
  const text = ['menu.png', 'menu.png', 'Tela (1).png', 'proto.html', 'menu.png'].map((name, i) => `- [${name}](${refs[i % 4]}) (R1)`).join('\n');
  assert.deepEqual(mockupLinks(text).map((m) => [m.file, m.ref]), [['menu.png', refs[0]], ['menu.png', refs[1]], ['Tela (1).png', refs[2]], ['proto.html', refs[3]]]);
  assert.deepEqual(issueMockups(text).map((m) => m.file), ['menu.png', 'Tela (1).png', 'proto.html'], 'by name, as before');
});

test('#938 mockupLinks: an escaped bracket in a name, and no source file or outside page', () => {
  assert.deepEqual(mockupLinks('[menu \\[v2\\].png](images/a.png)').map((m) => m.file), ['menu [v2].png']);
  assert.deepEqual(mockupLinks(`[index.html](https://github.com/acme/app/blob/${SHA}/src/index.html) [guide](https://site/page.html)`), []);
});
