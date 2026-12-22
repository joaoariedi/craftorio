// #897 the images attached to a write-doc run are saved with its draft: in the item's images/ folder, in the draft's own
// commit, and each file name the document cites is a link to its file, in the source and the translation.
// Seam: the Documents channels (fronts/plan/channels/docs.js) with the run's events emitted on ctx.events and the
// images stored as the engine does (storeAttachments, the run's `attachments`), read back from a fresh clone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('node:events');
const { storeAttachments } = require('@craftorio/engine/engine/providers');
const { makeRepo, tempDir } = require('../repo-workflow-fixtures-485');

const ITEM = '2026-12-15-accounts';
const FOLDER = `docs/work/${ITEM}`;
const ACCOUNTS = 'Normal-accounts-desktop.png';
const CYCLES = 'Cycles-week.png';
const png = (content) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`image: ${content}`)]);
const SECTIONS = {
  intent: [['Problem', 'Proposed outcome', 'Affected users and systems', 'Constraints', 'Open questions'],
    ['Problema', 'Resultado proposto', 'Usuários e sistemas afetados', 'Restrições', 'Perguntas em aberto']],
  spec: [['Requirements', 'Design', 'Areas of concern', 'Open questions'], ['Requisitos', 'Design', 'Pontos de atenção', 'Perguntas em aberto']],
};

// a draft the lint accepts, in both languages, whose first section holds `cited`
function draftOf(doc, cited) {
  const text = (link, names) => [
    '---', `item: ${ITEM}`, `stage: ${doc}`, 'status: draft', 'date: 2026-12-15', link, '---', '', '# Accounts', '',
    ...names.flatMap((name, i) => [`## ${name}`, '', i ? 'None.' : cited, '']),
  ].join('\n');
  return { source_text: text(`translation: ${doc}.pt-BR.md`, SECTIONS[doc][0]), translation_text: text(`source: ${doc}.md`, SECTIONS[doc][1]) };
}

// a write-doc run in `repo`; `images`: { <input>: [{ name, content? }] }, the files a person attached
function startRun(t, repo, { images = {}, doc = 'intent', runId = 'r897', inputs = {} } = {}) {
  const originals = tempDir(t, 'docs-897-originals-');
  const runs = tempDir(t, 'docs-897-runs-');
  const runFolder = (id) => path.join(runs, id);
  const attachments = {};
  for (const [input, files] of Object.entries(images)) {
    const given = files.map(({ name, content = name }, i) => {
      const file = path.join(originals, `${input}-${i}.png`);
      fs.writeFileSync(file, png(content));
      return { name, path: file };
    });
    attachments[input] = storeAttachments(given, path.join(runFolder(runId), 'attachments', input));
  }
  const run = {
    runId, status: 'running', wf: { metadata: { name: 'write-doc' } }, attachments, pendingGates: () => [],
    inputs: { item: ITEM, document: doc, title: 'Accounts', project_path: repo.dir, docs_translation: 'pt-BR', ...inputs },
  };
  const ctx = { events: new EventEmitter(), active: new Map([[runId, run]]), runFolder };
  require('../../fronts/plan/channels/docs')(ctx);
  const emit = (ev) => ctx.events.emit('run:event', { run_id: runId, ...ev });
  const log = [];
  const draft = (cited) => {
    t.mock.method(console, 'error', (...a) => log.push(a.join(' ')));
    emit({ type: 'step.started', step_id: 'draft' });
    emit({ type: 'step.finished', step_id: 'draft', output: draftOf(doc, typeof cited === 'function' ? cited(attachments) : cited) });
    console.error.mock.restore();
  };
  return { draft, log, runFolder: runFolder(runId) };
}

// the item's folder as a teammate gets it: a fresh clone, without the run's folder
function cloned(t, repo, folder = FOLDER) {
  const dir = path.join(tempDir(t, 'docs-897-clone-'), 'clone');
  repo.git('clone', '-q', repo.dir, dir);
  const root = path.join(dir, ...folder.split('/'));
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  return { root, read, images: () => (fs.existsSync(path.join(root, 'images')) ? fs.readdirSync(path.join(root, 'images')).sort() : []), image: (name) => fs.readFileSync(path.join(root, 'images', name)) };
}
const committed = (repo) => repo.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort();
// the cited text as both languages have it in a fresh clone
function bothSay(clone, cited, doc = 'intent') {
  for (const file of [`${doc}.md`, `${doc}.pt-BR.md`]) assert.ok(clone.read(file).includes(`\n\n${cited}\n\n`), `${file}: ${clone.read(file)}`);
}

for (const input of ['item', 'prompt']) {
  test(`#897 images attached to the ${input} input are committed with the draft and linked in both languages`, (t) => {
    const repo = makeRepo(t);
    startRun(t, repo, { images: { [input]: [{ name: ACCOUNTS }, { name: CYCLES }] } }).draft(`**R1. One list shows every account.** [${ACCOUNTS}, ${CYCLES}]`);
    assert.match(repo.git('log', '-1', '--format=%s'), /draft the intent/, 'the draft itself is written');
    assert.deepEqual(committed(repo), [`${FOLDER}/images/${CYCLES}`, `${FOLDER}/images/${ACCOUNTS}`, `${FOLDER}/intent.md`, `${FOLDER}/intent.pt-BR.md`].sort());
    const clone = cloned(t, repo);
    bothSay(clone, `**R1. One list shows every account.** [${ACCOUNTS}](images/${ACCOUNTS}), [${CYCLES}](images/${CYCLES})`);
    for (const name of [ACCOUNTS, CYCLES]) assert.deepEqual(clone.image(name), png(name));
  });
}

test('#897 ten images in a separate documents repository: every reference opens from a fresh clone, none points to the run', (t) => {
  const product = makeRepo(t);
  const repo = makeRepo(t, { '.gitignore': '*.png\n' });
  const names = Array.from({ length: 10 }, (_, i) => `Screen-${i + 1}.png`);
  const { draft, runFolder } = startRun(t, repo, { images: { item: names.map((name) => ({ name })) }, inputs: { project_path: product.dir, docs_repo: repo.dir, docs_folder: 'intents' } });
  // the writer may also link the run's own copy, whose path its prompt gives
  draft(({ item }) => `${names.slice(0, 8).map((name) => `- One state. [${name}]`).join('\n')}\n- ![Ninth](${item[8].path})\n- See ${item[9].path}.`);
  const clone = cloned(t, repo, `intents/${ITEM}`);
  for (const file of ['intent.md', 'intent.pt-BR.md']) {
    const targets = [...clone.read(file).matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]);
    assert.deepEqual(targets, names.map((name) => `images/${name}`));
    for (const [i, target] of targets.entries()) assert.deepEqual(fs.readFileSync(path.join(clone.root, target)), png(names[i]));
    assert.equal(clone.read(file).includes(runFolder), false);
  }
});

test('#897 a cleaned and a numbered name link to the file stored for that image', (t) => {
  const repo = makeRepo(t);
  // both are stored as Accounts-list: the second one gets a number
  startRun(t, repo, { images: { item: [{ name: 'Accounts list.png' }, { name: 'Accounts-list.png' }, { name: 'Ciclos (semana).png' }] } })
    .draft('Seen in [Accounts list.png; Accounts-list.png] and [Ciclos (semana).png].');
  const clone = cloned(t, repo);
  bothSay(clone, 'Seen in [Accounts list.png](images/Accounts-list.png); [Accounts-list.png](images/Accounts-list-2.png) and [Ciclos (semana).png](images/Ciclos-semana.png).');
  assert.deepEqual(clone.image('Accounts-list.png'), png('Accounts list.png'));
  assert.deepEqual(clone.image('Accounts-list-2.png'), png('Accounts-list.png'));
});

test('#897 a link, code and another file\'s name stay as they are; a name in the text is linked; an image never cited is saved', (t) => {
  const repo = makeRepo(t);
  const kept = [
    `[the mockup](images/${ACCOUNTS}) and [${ACCOUNTS}](https://example.com/${ACCOUNTS})`,
    `\`[${ACCOUNTS}]\` is code, old-${ACCOUNTS} and ${ACCOUNTS}.bak are other files`,
    '', '```', `[${ACCOUNTS}]`, '```',
  ].join('\n');
  startRun(t, repo, { images: { item: [{ name: ACCOUNTS }, { name: CYCLES }] } }).draft(`${kept}\n\nSee ${ACCOUNTS}, then [the list in ${ACCOUNTS}].`);
  const clone = cloned(t, repo);
  bothSay(clone, `${kept}\n\nSee [${ACCOUNTS}](images/${ACCOUNTS}), then [the list in [${ACCOUNTS}](images/${ACCOUNTS})].`);
  assert.deepEqual(clone.images(), [CYCLES, ACCOUNTS]);
});

test('#897 a replaced image is saved under another name; the earlier document keeps its own; the same content is saved once', (t) => {
  const repo = makeRepo(t);
  startRun(t, repo, { runId: 'first', images: { item: [{ name: ACCOUNTS, content: 'old' }, { name: CYCLES }] } }).draft(`[${ACCOUNTS}]`);
  startRun(t, repo, { runId: 'second', doc: 'spec', images: { item: [{ name: ACCOUNTS, content: 'new' }, { name: CYCLES }] } }).draft(`[${ACCOUNTS}] [${CYCLES}]`);
  const clone = cloned(t, repo);
  bothSay(clone, `[${ACCOUNTS}](images/${ACCOUNTS})`);
  bothSay(clone, `[${ACCOUNTS}](images/second-${ACCOUNTS}) [${CYCLES}](images/${CYCLES})`, 'spec');
  assert.deepEqual(clone.images(), [CYCLES, ACCOUNTS, `second-${ACCOUNTS}`].sort());
  assert.deepEqual(clone.image(ACCOUNTS), png('old'));
  assert.deepEqual(clone.image(`second-${ACCOUNTS}`), png('new'));
});

test('#897 an image that cannot be read any more: the draft is written, its citation stays plain text and the log names it', (t) => {
  const repo = makeRepo(t);
  const { draft, log } = startRun(t, repo, { images: { item: [{ name: ACCOUNTS }, { name: CYCLES }] } });
  draft(({ item }) => {
    fs.rmSync(item[0].path);
    return `[${ACCOUNTS}] and [${ACCOUNTS}, ${CYCLES}]`;
  });
  const clone = cloned(t, repo);
  bothSay(clone, `[${ACCOUNTS}] and [${ACCOUNTS}], [${CYCLES}](images/${CYCLES})`);
  assert.deepEqual(clone.images(), [CYCLES]);
  assert.equal(log.length, 1);
  assert.ok(log[0].includes(ACCOUNTS) && !log[0].includes(CYCLES), log[0]);
});

test('#897 a run without images writes the draft as it is, and an existing document is not touched', (t) => {
  const repo = makeRepo(t);
  startRun(t, repo).draft(`[${ACCOUNTS}]`);
  assert.deepEqual(committed(repo), [`${FOLDER}/intent.md`, `${FOLDER}/intent.pt-BR.md`]);
  assert.equal(cloned(t, repo).read('intent.md'), draftOf('intent', `[${ACCOUNTS}]`).source_text);
  const before = repo.head();
  startRun(t, repo, { runId: 'again', images: { item: [{ name: ACCOUNTS }] } }).draft(`[${ACCOUNTS}] again`);
  assert.equal(repo.head(), before);
  assert.equal(repo.git('status', '--porcelain'), '');
});
