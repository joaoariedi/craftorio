// #945: the issue contract check stopped runs at night for things that are not missing: an existing file cited with its
// line number (#896), the name of a run input, a folder of the run, a folder the issue asks for and the documents
// folder named as a location (#894, #897), a file the issue marks as new (#804). Only a design or a contract that is
// really not there may stop a run, so each rule has a counter-case that still does. The two runs' lines carry the
// paths those runs reported; their wording is made up.
// Seam: missingNamed on scratch checkouts, and issue-preconditions.js's methods on a plain run state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { methods } = require('../../engine/run/issue-preconditions');
const { missingNamed } = require('../../engine/issue-contract');

const DESIGNER = 'packages/engine/fronts/plan/domains/mockup-designer.js';

// a product checkout with one code file, and a separate documents repository with one design
function repos(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-945-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'shop');
  const docsRepo = path.join(root, 'shop-docs');
  fs.mkdirSync(path.join(repo, path.dirname(DESIGNER)), { recursive: true });
  fs.writeFileSync(path.join(repo, DESIGNER), 'module.exports = {};\n');
  fs.mkdirSync(path.join(docsRepo, 'designs', 'cart'), { recursive: true });
  fs.writeFileSync(path.join(docsRepo, 'designs', 'cart', 'mockup.html'), '<p>cart</p>');
  return { repo, docsRepo };
}

const missingPaths = (where, ...lines) => missingNamed({ text: lines.join('\n'), ...where }).map((m) => m.path);

// the gates a run of these issues asks for, each answered "continue"
async function gatesOf({ repo, docsRepo }, ...bodies) {
  const asked = [];
  const run = {
    ...methods,
    issues: bodies.map((body) => ({ body })),
    inputs: { task: '', repo_path: repo, docs_repo: docsRepo },
    ctx: {},
    wf: { orchestrator: {} },
    emitEvent: () => {},
    requestApproval: async (req) => { asked.push(req); return { answer: 'continue' }; },
  };
  assert.equal(await run.checkIssueContract(), null);
  return asked;
}

// ---- the two runs

test('#945 an existing file cited at a line starts the run without a gate (the run of #896)', async (t) => {
  const where = repos(t);
  const body = `The mockup is written by \`${DESIGNER}:79\`.`;
  assert.deepEqual(missingPaths(where, body), []);
  assert.equal((await gatesOf(where, body)).length, 0, 'no gate');
});

test('#945 an input\'s name, a folder of the run, a folder to make and the documents folder start the run without a gate (the run of #894 and #897)', async (t) => {
  const where = repos(t);
  const bodies = [
    'The mockup the person attached reaches the agent as `attachments.item`, a copy in `attachments/item/`.',
    [
      'The images of a design go to an `images/` folder next to it.',
      'In the documents repository, the design keeps its pictures in `images/`, under `docs/work`.',
    ].join('\n'),
  ];
  assert.deepEqual(missingPaths(where, ...bodies), []);
  assert.equal((await gatesOf(where, ...bodies)).length, 0, 'no gate');
});

// ---- line suffixes and anchors

test('#945 a path is looked up without the line or the anchor it points at', (t) => {
  const where = repos(t);
  for (const suffix of [':12', ':12-20', ':12:5', '#L12', '#L12-L20', '#tokens']) {
    assert.deepEqual(missingPaths(where, `The contract is \`${DESIGNER}${suffix}\`.`), [], suffix);
    assert.deepEqual(missingPaths(where, `The contract is \`packages/engine/gone.js${suffix}\`.`), ['packages/engine/gone.js'], `${suffix}, missing`);
  }
});

test('#945 a missing path cited at several lines and places is named once', (t) => {
  const where = repos(t);
  assert.deepEqual(missingPaths(where,
    'The contract is `packages/engine/gone.js:12` and `packages/engine/gone.js#L40`.',
    'The design says so too: `packages/engine/gone.js`.',
    'The documents repository explains `packages/engine/gone.js:7`.'), ['packages/engine/gone.js']);
});

test('#945 a bare name with a line is still not looked for', (t) => {
  assert.deepEqual(missingPaths(repos(t), 'The contract is in `gone.js:632`.'), []);
});

// ---- what the issue creates

const EXPECTED = ['', '## Expected files', ''];

test('#945 a file the Expected files section marks as new is not looked for where the text names it again (#804)', (t) => {
  const where = repos(t);
  const lines = ['The contract is pinned by `packages/engine/test/cart.test.js:12` (`cart.test.js`), the design by `packages/engine/design/`.'];
  const section = [...EXPECTED, '- `packages/engine/test/cart.test.js` (new): the contract', '- `packages/engine/design/mockup.html` (new)'];
  assert.deepEqual(missingPaths(where, ...lines, ...section), [], 'the section after');
  assert.deepEqual(missingPaths(where, ...section, '', '## Contract', ...lines), [], 'the section before');
  assert.equal(missingPaths(where, ...lines).length, 3, 'without the section they are looked for');
});

test('#945 a file listed without (new), and a folder that also has one, are still looked for', (t) => {
  const where = repos(t);
  assert.deepEqual(missingPaths(where,
    'The design of the documents repository is `designs/old/mockup.html`, with the rest of `designs/old/`.', ...EXPECTED,
    '- `designs/old/mockup.html`', '- `designs/old/notes.md` (new)'), ['designs/old/mockup.html', 'designs/old/']);
});

test('#945 a path one issue of the run creates is not looked for in another one', async (t) => {
  const where = repos(t);
  const uses = 'The contract is `packages/engine/cart.json`.';
  assert.equal((await gatesOf(where, uses)).length, 1);
  assert.equal((await gatesOf(where, uses, '- [ ] Create `packages/engine/cart.json`')).length, 0);
});

test('#945 a path a checklist task creates, adds, saves or writes is not looked for on any other line', (t) => {
  const where = repos(t);
  for (const task of [
    '- [ ] Create `packages/engine/cart.json`',
    '- [x] **Contract**: add the new contract `packages/engine/cart.json` and its docs',
    '* [ ] Create the file: `packages/engine/cart.json`',
    '- [ ] Create `packages/engine/cart.js` (the code), `packages/engine/cart.json`',
    '- [ ] Update the screen and save a copy of the contract in the file `packages/engine/cart.json`',
    '- [ ] Write the contract to `packages/engine/cart.json`',
    '- [ ] Create `cart.json` in `packages/engine/`',
    '- [ ] Add the missing contract `packages/engine/cart.json`',
    '- [ ] Save the contract of the landing page in `packages/engine/cart.json`',
    '- [ ] Run the tool to create the read-only contract `packages/engine/cart.json`',
    '- [ ] Create the contract of the cart, see below,\n  and write `packages/engine/cart.json`',
    '- [ ] **Contract**: `packages/engine/cart.json` (new) has the fields of the cart',
  ]) assert.deepEqual(missingPaths(where, 'The contract is `packages/engine/cart.json`.', '', task), [], task);
});

test('#945 a path a task only reads or changes is still looked for', (t) => {
  const where = repos(t);
  for (const task of [
    '- [ ] Read `packages/engine/cart.json`',
    '- [ ] Add a field to `packages/engine/cart.json`',
    '- [ ] Add `total` to `packages/engine/cart.json`',
    '- [ ] Create the card following `packages/engine/cart.json`',
    '- [ ] Create the card described in `packages/engine/cart.json`',
    '- [ ] Create the card: `packages/engine/cart.json`',
    '- [ ] Create `packages/engine/card.js` from `packages/engine/cart.json`',
    '- [ ] Create `packages/engine/card.js` and update `packages/engine/cart.json`',
    '- [ ] Write the tests for `packages/engine/cart.json`',
    '- [ ] Write a summary of `packages/engine/cart.json`',
    '- [ ] Do not write `packages/engine/cart.json`',
    '- [ ] Take care not to write `packages/engine/cart.json`',
    '- [ ] Create the cart screen - see `packages/engine/cart.json`',
    '- [ ] Create the cart screen - `packages/engine/cart.json`',
    '- [ ] Create the cart screen see `packages/engine/cart.json`',
    '- [ ] Create the cart screen the contract `packages/engine/cart.json` asks for',
    '- [ ] Add tests covering `packages/engine/cart.json`',
    '- [ ] Write a page showing `packages/engine/cart.json`',
    '- [ ] Add a save button to `packages/engine/cart.json`',
    '- [ ] Show the write error in `packages/engine/cart.json`',
    '- Create the card, then `packages/engine/cart.json`',
  ]) assert.deepEqual(missingPaths(where, 'The contract is `packages/engine/cart.json`.', '', task), ['packages/engine/cart.json'], task);
});

// ---- names and places

test('#945 a bare name is a file only with a known file extension', (t) => {
  const where = repos(t);
  assert.deepEqual(missingPaths(where, 'The design is `attachments.item`, sent as `inputs.mockup` in `.html`.'), []);
  assert.deepEqual(missingPaths(where, 'The design is `designs/cart/` of acme/shop-docs: `mockup.html`, `layout.md`.'), ['layout.md']);
});

test('#945 a folder of one segment is looked for only after the folder it is in', (t) => {
  const where = repos(t);
  assert.deepEqual(missingPaths(where, 'The design keeps its pictures in `images/`.'), []);
  assert.deepEqual(missingPaths(where, 'The design is `designs/cart/` of the documents repository, with `images/`.'), ['images/']);
});

test('#945 a code path whose first folder the code does not have belongs to another place', (t) => {
  const where = repos(t);
  assert.deepEqual(missingPaths(where, 'The mockup is copied to `attachments/item/`: `notes.md`.'), []);
  assert.deepEqual(missingPaths(where, 'The mockup goes from `packages/engine/` to `attachments/item/`.'), []);
  assert.deepEqual(missingPaths(where, 'The contract is `packages/gone/contract.json`.'), ['packages/gone/contract.json']);
  assert.deepEqual(missingPaths(where, 'The contract is in `packages/engine/`: `fronts/gone.json`.'), ['fronts/gone.json']);
  assert.deepEqual(missingPaths(where, 'The design is `attachments/item/` of the documents repository.'), ['attachments/item/']);
});

test('#945 a path on a line that names no repository, under a folder only the documents repository has, is looked for there', async (t) => {
  const where = repos(t);
  const body = 'The design is `designs/cart/gone.html`.';
  assert.deepEqual(missingNamed({ text: body, ...where }), [{ path: 'designs/cart/gone.html', where: 'docs', kind: 'document', looked_in: where.docsRepo }]);
  const asked = await gatesOf(where, body);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].shape.recommend.option, 'retry');
  assert.deepEqual(missingPaths(where, 'The design is `designs/cart/`: `layout.md`.'), ['layout.md']);
  assert.deepEqual(missingPaths(where, 'The design is `designs/cart/mockup.html`.'), [], 'it is there');
  assert.deepEqual(missingPaths(where, body, 'The documents repository has the design `designs/cart/gone.html`.'), ['designs/cart/gone.html'], 'named once');
});

test('#945 the documents folder is a location; what is inside it is looked for', (t) => {
  const where = { ...repos(t), docsFolder: 'team/intents' };
  assert.deepEqual(missingPaths(where, 'The design goes under `docs/work/` or `team/intents` of the documents repository.'), []);
  assert.deepEqual(missingPaths(where, 'The design is `team/intents/7/design.md` of the documents repository.'), ['team/intents/7/design.md']);
  assert.deepEqual(missingPaths(where, 'The design is `team/intents/7/design.md`.'), ['team/intents/7/design.md']);
});

// ---- what must still stop a run

test('#945 a design that is really missing still stops the run', async (t) => {
  const where = repos(t);
  const body = 'The design is `designs/cart/mockup.html` and `designs/cart/gone.html` of the documents repository.';
  assert.deepEqual(missingPaths(where, body), ['designs/cart/gone.html']);
  const asked = await gatesOf(where, body);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].id, 'issue_contract');
  assert.equal(asked[0].shape.recommend.option, 'retry');
  assert.deepEqual(asked[0].choices.map((c) => c.id), ['retry', 'continue', 'stop']);
});
