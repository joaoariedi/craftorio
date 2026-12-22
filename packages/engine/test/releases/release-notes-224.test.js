// #224: a release run writes the changelog (en and pt-BR) from what merged since the product's last tag.
// Acceptance tests written before the code. The seams they fix:
// - packages/engine/domains/releases/release-notes.js (new):
//   - draftNotes({ version, date, issues, changesets, language }) -> the new changelog section as Markdown:
//     `## [x.y.z] - YYYY-MM-DD`, then Added / Changed / Fixed (pt-BR: Adicionado / Alterado / Corrigido),
//     one item per change with its `#n`: a changeset gives its user-facing line (its issue from the file
//     name `<slug>-<n>.md` or a `#n` in its text), a merged issue with no changeset is still listed from
//     its title; an issue is listed once. `issues`: [{ number, title, summary? }];
//     `changesets`: [{ file, text }] (the file's whole text, front matter included); `language`: 'en' | 'pt-BR'.
//   - insertSection(changelog, section) -> the changelog with the section as its newest release: after the
//     front matter, the title and the intro, before the previous newest section; the same version twice
//     keeps one section (a retried notes step does not duplicate it).
// - .craftorio/project.yaml products get `changelog`: the files a release writes its notes to, the source
//   first and its translations after (default: `<folder>/CHANGELOG.md`); parseManifest returns it.
// - workflows/release.yaml: a `notes` step right after `version`, before the suites; the Ship gate shows its
//   notes and no longer says that an issue with no changeset is left out of the changelog.
// - the developer of the feature and fix workflows adds a changeset when a run changes a product (#306: the
//   repository's hero copies, once also checked here, are deleted).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('../../engine/workflow');
const { parseManifest } = require('../../domains/project/project-manifest');
const { ROOT, skillsPrompt } = require('../reuse-pass-text');

// the module the change creates: loaded inside each test, so a missing one fails each test on its own
const notes = () => require('../../domains/releases/release-notes');

const RELEASE = path.join(ROOT, 'workflows', 'release.yaml');
const stepById = (wf, id) => wf.steps.find((s) => s.id === id);
const lines = (text) => String(text).split(/\r?\n/);
const count = (text, needle) => String(text).split(needle).length - 1;

// ---------- the fixture: what merged since the last tag ----------

const CHANGESETS = [
  { file: '.changeset/warm-theme-41.md', text: '---\n"@craftorio/desktop": minor\n---\n\nA warmer theme for the dark mode.\n' },
  { file: '.changeset/quiet-hills.md', text: '---\n"@craftorio/desktop": patch\n---\n\nThe Backlog keeps its scroll position after a refresh (#43).\n' },
];
const ISSUES = [
  { number: 41, title: 'Warm theme', summary: 'Adds a warmer palette.' },
  { number: 42, title: 'Runs list sorts by start time', summary: 'The runs list is sorted by start time.' },
  { number: 43, title: 'Backlog scroll', summary: 'Keeps the scroll.' },
];
const draft = (language) => notes().draftNotes({ version: '2.1.0', date: '2026-12-02', issues: ISSUES, changesets: CHANGESETS, language });
const itemLine = (section, needle) => lines(section).find((l) => /^\s*[-*] /.test(l) && l.includes(needle)) || '';
const headings = (section) => lines(section).filter((l) => l.startsWith('### ')).map((l) => l.slice(4).trim());

test('#224 the notes of a release start with its version and date, in the changelog\'s style', () => {
  const section = draft('en');
  assert.equal(lines(section.trim())[0], '## [2.1.0] - 2026-12-02');
});

test('#224 each changeset becomes an item with its issue: from the file name or from the #n in its text', () => {
  const section = draft('en');
  assert.match(itemLine(section, 'A warmer theme for the dark mode'), /#41\b/, section);
  assert.match(itemLine(section, 'The Backlog keeps its scroll position'), /#43\b/, section);
});

test('#224 a merged issue with no changeset is still listed, from its title, with its #n', () => {
  const section = draft('en');
  assert.match(itemLine(section, 'Runs list sorts by start time'), /#42\b/, section);
});

test('#224 an issue with a changeset is listed once (its changeset line, not also its title)', () => {
  const section = draft('en');
  assert.equal(count(section, '#41'), 1, section);
  assert.equal(count(section, '#43'), 1, section);
  assert.equal(section.includes('Warm theme'), false, `the title of an issue with a changeset is not a second item: ${section}`);
});

// #280: the groups became the sections by type (Added / Changed / Fixed before)
test('#224 the English notes group the items under the type sections', () => {
  const found = headings(draft('en'));
  assert.equal(found.length > 0, true, 'at least one group');
  assert.deepEqual(found.filter((h) => !['Breaking changes', 'Features', 'Fixes', 'Performance', 'Other'].includes(h)), [], `groups: ${found.join(', ')}`);
});

test('#224 the pt-BR notes have the same version line and items, under the type sections in Portuguese', () => {
  const section = draft('pt-BR');
  assert.equal(lines(section.trim())[0], '## [2.1.0] - 2026-12-02');
  const found = headings(section);
  assert.equal(found.length > 0, true, 'at least one group');
  assert.deepEqual(found.filter((h) => !['Mudanças incompatíveis', 'Funcionalidades', 'Correções', 'Desempenho', 'Outros'].includes(h)), [], `groups: ${found.join(', ')}`);
  for (const n of ['#41', '#42', '#43']) assert.equal(count(section, n), 1, `${n} once: ${section}`);
});

test('#224 nothing merged: the notes still have the version line and no item', () => {
  const section = notes().draftNotes({ version: '2.1.1', date: '2026-12-03', issues: [], changesets: [], language: 'en' });
  assert.equal(lines(section.trim())[0], '## [2.1.1] - 2026-12-03');
  assert.equal(lines(section).filter((l) => /^\s*[-*] .*#\d+/.test(l)).length, 0, section);
});

// ---------- writing the section into a changelog ----------

const CHANGELOG = [
  '---', 'translation: CHANGELOG.pt-BR.md', '---', '', '# Changelog', '',
  'Every release of the app, newest first.', '',
  '## [1.4.0] - 2026-11-29', '', '> The previous release.', '', '### Added', '- **Old thing** (#154).', '',
].join('\n');
const SECTION = '## [2.1.0] - 2026-12-02\n\n> A warmer app.\n\n### Added\n- A warmer theme for the dark mode (#41).\n';

test('#224 the new section goes above the previous release, after the front matter, the title and the intro', () => {
  const out = notes().insertSection(CHANGELOG, SECTION);
  assert.equal(out.startsWith('---\ntranslation: CHANGELOG.pt-BR.md\n---'), true, out);
  const at = (s) => out.indexOf(s);
  assert.equal(at('Every release of the app') < at('## [2.1.0] - 2026-12-02'), true, out);
  assert.equal(at('## [2.1.0] - 2026-12-02') < at('## [1.4.0] - 2026-11-29'), true, out);
  assert.equal(out.includes('- **Old thing** (#154).'), true, 'the older releases are kept');
  assert.equal(out.includes('- A warmer theme for the dark mode (#41).'), true);
});

test('#224 the same version written twice keeps one section', () => {
  const once = notes().insertSection(CHANGELOG, SECTION);
  const twice = notes().insertSection(once, SECTION);
  assert.equal(count(twice, '## [2.1.0]'), 1, twice);
  assert.equal(count(twice, '## [1.4.0]'), 1, twice);
});

test('#224 a changelog with no release yet gets the section after its title', () => {
  const out = notes().insertSection('# Changelog\n', SECTION);
  assert.equal(out.indexOf('# Changelog') < out.indexOf('## [2.1.0] - 2026-12-02'), true, out);
});

// ---------- which files a product's notes go to ----------

test('#224 a product declares its changelog files; with none it is the CHANGELOG.md of its folder', () => {
  const out = parseManifest([
    'version: 1', 'products:',
    '  - id: app', '    folder: apps/desktop', '    tag_prefix: v', '    version_command: npm run bump',
    '    changelog: [CHANGELOG.md, CHANGELOG.pt-BR.md]',
    '  - id: engine', '    folder: packages/engine', '    tag_prefix: engine-v', '    version_command: npm run bump',
    '',
  ].join('\n'));
  assert.deepEqual(out.errors, []);
  assert.deepEqual(Array.from(out.products).map((p) => [p.id, Array.from(p.changelog || [])]), [
    ['app', ['CHANGELOG.md', 'CHANGELOG.pt-BR.md']],
    ['engine', ['packages/engine/CHANGELOG.md']],
  ]);
});

test('#224 this repository: the app\'s notes go to CHANGELOG.md and CHANGELOG.pt-BR.md, the engine\'s to packages/engine/CHANGELOG.md', () => {
  const out = parseManifest(fs.readFileSync(path.join(ROOT, '.craftorio', 'project.yaml'), 'utf8'));
  assert.deepEqual(out.errors, []);
  const files = (id) => Array.from(out.products.find((p) => p.id === id)?.changelog || []);
  assert.deepEqual(files('app'), ['CHANGELOG.md', 'CHANGELOG.pt-BR.md']);
  assert.deepEqual(files('engine'), ['packages/engine/CHANGELOG.md']);
});

// ---------- the release workflow ----------

test('#224 release.yaml: the notes step runs right after version and before the suites', () => {
  const wf = loadWorkflow(RELEASE);
  assert.ok(stepById(wf, 'notes'), 'a notes step');
  // #588: only a production branch changed by hand stops at its gate before the notes; #613: so does a team ahead
  // of the local branch (remote_ahead)
  assert.deepEqual(stepById(wf, 'version').transitions.map((t) => t.goto), ['production_diverged', 'remote_ahead', 'notes']);
  assert.equal(stepById(wf, 'notes').transitions.map((t) => t.goto).includes('unit'), true, 'notes goes on to the unit suite');
});

test('#224 release.yaml: the Ship gate shows the notes and no longer says an issue with no changeset is left out of the changelog', () => {
  const ship = stepById(loadWorkflow(RELEASE), 'ship');
  const gate = [ship.message, ship.report, ship.summary].filter(Boolean).join('\n');
  assert.match(gate, /steps\.notes\.output/, 'the gate renders the notes step\'s answer');
  assert.doesNotMatch(gate, /not in its changelog/);
  assert.match(gate, /missing_changesets/, 'the gate still says which issues had no changeset');
});

// ---------- changesets from the development runs ----------

// #306: this repository's hero copies are gone (feature.yaml, local or remote mode, is what they became)
const DEVELOPMENT = [
  'workflows/feature.yaml',
  'workflows/fix.yaml',
];
// what reaches the developer: its agent definition, its skills and the prompts of the steps it runs
function developerText(file) {
  const wf = loadWorkflow(path.join(ROOT, ...file.split('/')));
  const dev = wf.agents?.developer;
  assert.ok(dev, `${file} has a developer agent`);
  const skills = (dev.skills || []).map((s) => (typeof s === 'string' ? s : s.name || s.id)).filter((n) => n && !n.includes('{{'));
  const steps = wf.steps.filter((s) => s.agent === 'developer');
  return [JSON.stringify(dev), skillsPrompt(skills, 'developer'), JSON.stringify(steps)].join('\n');
}

for (const file of DEVELOPMENT) {
  test(`#224 the developer of ${file} adds a changeset (package, bump level, one user-facing line) when it changes a product, none for tests or docs only`, () => {
    const text = developerText(file).replace(/\s+/g, ' ');
    assert.match(text, /\.changeset/, 'it is told about the .changeset folder');
    assert.match(text, /\b(patch|minor|major)\b/, 'it is told to pick the bump level');
    assert.match(text, /(only|just)[^.]{0,40}(tests?|docs?)|(tests?|docs?)[^.]{0,40}(no|none|without)[^.]{0,20}changeset/i, 'a tests/docs-only change adds none');
  });
}

// ---------- docs ----------

test('#224 docs/features/release.md says how the notes are written and where', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'features', 'release.md'), 'utf8');
  assert.match(doc, /`changelog`/, 'the product\'s changelog files');
  assert.match(doc, /release notes/i);
  assert.match(doc, /translation/i, 'the translated changelog');
});
