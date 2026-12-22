// #609: an issue may say the documents repository by its name ("of acme/shop-docs") and a folder once for the files in
// it ("`designs/cart/`: `mockup.html`, `layout.md`"). Seen on 2026-12-11: two runs stopped at the gate with the
// design in its place, because the gate looked in the code's repository and for `mockup.html` at its root.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { missingNamed, namedPaths } = require('../../engine/issue-contract');

function repos(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-609-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const docsRepo = path.join(root, 'shop-docs');
  const repo = path.join(root, 'shop');
  fs.mkdirSync(path.join(docsRepo, 'designs', 'cart', 'captures'), { recursive: true });
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(docsRepo, 'designs', 'cart', 'mockup.html'), '<p>cart</p>');
  return { docsRepo, repo };
}

test('#609 the documents repository said by its name, and the files inside the folder named first', (t) => {
  const where = repos(t);
  const text = 'The design is approved: `designs/cart/` of acme/shop-docs: `mockup.html` (clickable), `captures/`.';
  assert.deepEqual(missingNamed({ text, ...where }), []);
});

test('#609 what is really not there is still missing, looked for in the documents repository', (t) => {
  const where = repos(t);
  const text = 'The design is approved: `designs/cart/` of acme/shop-docs: `mockup.html`, `layout.md`.';
  assert.deepEqual(missingNamed({ text, ...where }), [{ path: 'layout.md', where: 'docs', kind: 'document', looked_in: where.docsRepo }]);
});

test('#609 another repository with a longer name is not the documents one; a line with no name stays in the code', () => {
  assert.equal(namedPaths('The design is in `designs/cart/` of acme/shop-docs-old.', { docsName: 'shop-docs' })[0].where, 'repo');
  assert.equal(namedPaths('The contract is `docs/api.md`.', { docsName: 'shop-docs' })[0].where, 'repo');
});
