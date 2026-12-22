// #389 acceptance (written after the code): every modal is a labelled dialog, and only one overlay is open at a time.
// Seams:
// - the sources' modal markup (every `class="modal` opening tag of the views, the ui-kit and the renderer pages):
//   role="dialog", aria-modal="true" and an accessible name (aria-labelledby pointing to an id of the same file, or
//   aria-label); the 13 modals the issue names must be among them;
// - the whole desktop page (agent-chat-page-harness: index.html + every page script on mini-dom): the `.modal`
//   elements it draws, and New agent / New skill / New project opened while the Start drawer is open;
// - setup.css: the Setup's Next keeps a visible focus ring.
// Strings, counts and booleans only in assertions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadPage, settle } = require('../agent-chat-page-harness');

const ROOT = path.join(__dirname, '..', '..', '..', '..');

function filesUnder(dir, keep) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'test' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full, keep));
    else if (keep(entry.name)) out.push(full);
  }
  return out;
}

function sourceFiles() {
  const js = (n) => n.endsWith('.js');
  const fronts = fs.readdirSync(path.join(ROOT, 'fronts')).flatMap((f) => filesUnder(path.join(ROOT, 'fronts', f, 'views'), js));
  const kit = fs.readdirSync(path.join(ROOT, 'packages', 'ui-kit')).filter(js).map((n) => path.join(ROOT, 'packages', 'ui-kit', n));
  const pages = ['desktop', 'web'].map((a) => path.join(ROOT, 'apps', a, 'renderer', 'index.html')).filter((f) => fs.existsSync(f));
  return [...fronts, ...kit, ...pages];
}

const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];

// every opening tag whose class list holds `modal` (not modal-card, modal-head…)
function modalTags() {
  const out = [];
  for (const file of sourceFiles()) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/<(?:div|section|aside)\b[^>]*\bclass="(?:[^"]*\s)?modal(?:\s[^"]*)?"[^>]*>/g)) {
      out.push({ file: path.relative(ROOT, file).split(path.sep).join('/'), tag: m[0], src });
    }
  }
  return out;
}

const NAMED = ['sx-modal', 'pj-wf-add-modal', 'push-modal', 'assign-modal', 'wb-skills-modal', 'wb-agents-modal',
  'wb-trust-modal', 'wf-import-modal', 'skill-modal', 'agent-modal', 'budget-modal'];

test('#389 every .modal in the sources is a dialog with aria-modal and an accessible name', () => {
  const tags = modalTags();
  assert.ok(tags.length >= 13, `found ${tags.length} modal tags`);
  const missing = [];
  for (const { file, tag, src } of tags) {
    const id = attr(tag, 'id') || tag.slice(0, 60);
    const problems = [];
    if (attr(tag, 'role') !== 'dialog') problems.push('role');
    if (attr(tag, 'aria-modal') !== 'true') problems.push('aria-modal');
    const label = attr(tag, 'aria-label');
    const by = attr(tag, 'aria-labelledby');
    if (!(label && label.trim()) && !(by && by.split(/\s+/).every((ref) => src.includes(`id="${ref}"`)))) problems.push('name');
    if (problems.length) missing.push(`${file} #${id}: ${problems.join(', ')}`);
  }
  assert.deepEqual(missing, []);
});

test('#389 the 11 modals of the issue and the 2 lab Inbox modals are among the labelled dialogs', () => {
  const ids = modalTags().map(({ tag }) => attr(tag, 'id'));
  assert.deepEqual(NAMED.filter((id) => !ids.includes(id)), []);
  const inbox = modalTags().filter(({ file }) => file === 'fronts/plan/views/inbox/inbox.js');
  assert.equal(inbox.length, 2, 'the two modals of the lab Inbox');
});

test('#389 the loaded page draws no .modal without role="dialog", aria-modal and an accessible name', async () => {
  const page = await loadPage();
  const doc = page.document;
  const modals = Array.from(doc.querySelectorAll('.modal'));
  assert.ok(modals.length >= 10, `the page draws its modals (${modals.length})`);
  const missing = [];
  for (const m of modals) {
    const by = m.getAttribute('aria-labelledby');
    const named = !!(m.getAttribute('aria-label') || '').trim()
      || (!!by && by.split(/\s+/).every((ref) => doc.getElementById(ref) !== null));
    if (m.getAttribute('role') !== 'dialog' || m.getAttribute('aria-modal') !== 'true' || !named) missing.push(String(m.id || m.className));
  }
  assert.deepEqual(missing, []);
  const drawn = modals.map((m) => String(m.id));
  assert.deepEqual(NAMED.filter((id) => id !== 'pj-wf-add-modal' && !drawn.includes(id)), [], 'the view modals are on the page');
});

// what is open over the screen: the visible .modal elements, the open Start drawer and the shown project wizard
function overlays(page) {
  const doc = page.document;
  const open = Array.from(doc.querySelectorAll('.modal')).filter((m) => !m.classList.contains('hidden') && !m.hidden).map((m) => String(m.id));
  if (doc.getElementById('drawer')?.classList.contains('open')) open.push('drawer');
  const wizard = doc.getElementById('project-import');
  if (wizard && !wizard.hidden && !wizard.classList.contains('hidden')) open.push('project-import');
  return open;
}

async function withDrawerOpen(api = {}) {
  const page = await loadPage({ api: { listAgents: async () => [], listSkills: async () => [], ...api } });
  page.run('openDrawer()');
  await settle(20);
  await new Promise((r) => setTimeout(r, 250)); // the drawer focuses its first field 200 ms after it opens
  await settle(5);
  assert.deepEqual(overlays(page), ['drawer'], 'the Start drawer is open first');
  return page;
}

test('#389 New agent opened while the Start drawer is open leaves exactly one overlay: the agent dialog', async () => {
  const page = await withDrawerOpen();
  page.run("showView('agents')");
  await settle(20);
  page.$('#btn-new-agent').click();
  await settle(20);
  assert.deepEqual(overlays(page), ['agent-modal']);
  assert.equal(page.$('#agent-modal').contains(page.document.activeElement), true, 'the focus is inside the dialog');
});

test('#389 New skill opened while the Start drawer is open leaves exactly one overlay: the skill dialog', async () => {
  const page = await withDrawerOpen();
  page.run("showView('skills')");
  await settle(20);
  page.$('#btn-new-skill').click();
  await settle(20);
  assert.deepEqual(overlays(page), ['skill-modal']);
  assert.equal(page.$('#skill-modal').contains(page.document.activeElement), true, 'the focus is inside the dialog');
});

test('#389 New project opened while the Start drawer is open leaves exactly one overlay: the wizard', async () => {
  const page = await withDrawerOpen();
  page.run('window.ProjectImport.open()');
  await settle(20);
  assert.deepEqual(overlays(page), ['project-import']);
});

test('#389 New skill opened over New agent closes the agent dialog first', async () => {
  const page = await loadPage({ api: { listAgents: async () => [], listSkills: async () => [] } });
  page.run("showView('agents')");
  await settle(20);
  page.$('#btn-new-agent').click();
  await settle(20);
  page.run("showView('skills')");
  await settle(20);
  page.$('#btn-new-skill').click();
  await settle(20);
  assert.deepEqual(overlays(page), ['skill-modal']);
});

test('#389 in both shells the confirm stacks over a dialog and its No answers Esc', () => {
  const problems = [];
  for (const shell of ['desktop', 'web']) {
    const html = fs.readFileSync(path.join(ROOT, 'apps', shell, 'renderer', 'index.html'), 'utf8');
    const confirm = (html.match(/<[a-z]+\b[^>]*\bid="confirm-modal"[^>]*>/) || [''])[0];
    const no = (html.match(/<button\b[^>]*\bid="btn-confirm-no"[^>]*>/) || [''])[0];
    if (!/\sdata-dialog-stack\b/.test(confirm)) problems.push(`${shell}: #confirm-modal without data-dialog-stack`);
    if (!/\sdata-dialog-cancel\b/.test(no)) problems.push(`${shell}: #btn-confirm-no without data-dialog-cancel`);
  }
  assert.deepEqual(problems, []);
});

test("#389 the Setup's Next keeps a visible focus ring", () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'setup.css'), 'utf8');
  const rules = [...css.matchAll(/([^{}]*#btn-setup-next[^{}]*:focus(?:-visible)?[^{}]*)\{([^}]*)\}/g)].map((m) => m[2]);
  assert.equal(rules.some((body) => /outline\s*:\s*(none|0)\b/.test(body)), false, 'no rule removes the ring');
  assert.equal(rules.some((body) => /outline\s*:\s*(?!none|0\b)[^;]+/.test(body)), true, 'a rule draws an outline');
});
