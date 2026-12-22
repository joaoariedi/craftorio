// #616 acceptance tests (written before the code): the PR/MR body carries the run's evidence, written by the engine
// from the evidence's manifest (<run_dir>/evidence/manifest.json, domains/evidence/evidence.js writeManifest) and the
// evidence step's answer (`evidence`: [{ issue, kind: screenshot|http|cli|log, title, command, original, modified }]),
// never by an agent. The new module packages/engine/engine/run/pr-evidence.js exports:
//   prEvidenceMode({ setting, visibility }) → 'on' | 'text' | 'off': the project's choice (`pr_evidence` of
//       .craftorio/project.yaml: on, text, off), on by default in a private (or internal) repository; a public one,
//       or one whose visibility is unknown, publishes no image unless the project said `on`;
//   evidenceSection({ manifest, evidence, images, language, mode }) → the section's Markdown, '' when there is
//       nothing to show (`images`: { <manifest path>: <published URL> }, only the images that were published);
//   withEvidenceSection(body, section) → the body with exactly one evidence section (a new round replaces it, an
//       empty section removes it), the line that says an AI wrote it still the last one;
//   publishPrEvidence({ runDir, dir, prUrl, platform, visibility, setting, language, evidence, cli })
//       → Promise<{ section, published: string[], warnings: string[] }>, never rejects: GitHub images go to a branch
//       of their own in the same repository (pushed from `dir` to origin, never the PR's branch nor the base), GitLab
//       images are uploaded with `cli({ cli, args })` (the platform CLI boundary, it returns the command's stdout).
// Simulated here: the GitHub repository is a local bare origin (real git, no network); the GitLab CLI is a fake.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { writeManifest } = require('../../domains/evidence/evidence');
const { buildPrBody } = require('../../engine/run/pr-footer');

const load = () => require('../../engine/run/pr-evidence');

const GIT_ENV = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
for (const [k, v] of Object.entries(GIT_ENV)) process.env[k] = process.env[k] || v;

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-evidence-616-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();

// a run folder with one round of screenshots: [{ name, sides: ['original','modified'], caption, content }]
function shoot(runDir, round, shots, at) {
  const folder = path.join(runDir, 'evidence', 'evidence', `round-${round}`);
  fs.mkdirSync(folder, { recursive: true });
  const captions = {};
  for (const s of shots) {
    for (const side of s.sides || ['original', 'modified']) {
      const file = path.join(folder, `${s.name}.${side}.png`);
      fs.writeFileSync(file, `${s.content || s.name}-${side}-round-${round}`);
      fs.utimesSync(file, at, at);
      captions[`evidence/evidence/round-${round}/${s.name}.${side}.png`] = { caption: s.caption };
    }
  }
  return writeManifest(runDir, { captions, commit: 'b'.repeat(40), baseCommit: 'c'.repeat(40), branch: 'feature', base: 'main' });
}

// a local "GitHub" repository: a bare origin, a clone on the PR's branch
function repo(t) {
  const root = tmp(t);
  const bare = path.join(root, 'origin.git');
  const dir = path.join(root, 'work');
  fs.mkdirSync(dir);
  git(root, 'init', '--quiet', '--bare', bare);
  git(dir, 'init', '--quiet');
  git(dir, 'checkout', '--quiet', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'README.md'), 'app\n');
  git(dir, 'add', 'README.md');
  git(dir, 'commit', '--quiet', '-m', 'init');
  git(dir, 'remote', 'add', 'origin', bare);
  git(dir, 'push', '--quiet', 'origin', 'main');
  git(dir, 'checkout', '--quiet', '-b', 'feature');
  fs.writeFileSync(path.join(dir, 'app.js'), 'module.exports = 1;\n');
  git(dir, 'add', 'app.js');
  git(dir, 'commit', '--quiet', '-m', 'feat: the change');
  git(dir, 'push', '--quiet', 'origin', 'feature');
  return { root, bare, dir };
}

const refs = (bare) => Object.fromEntries(git(bare, 'for-each-ref', '--format=%(refname) %(objectname)').split('\n').filter(Boolean).map((l) => l.split(' ')));
const pngBlobs = (bare, ref) => git(bare, 'ls-tree', '-r', ref).split('\n').filter((l) => /\.png$/.test(l)).map((l) => l.split(/\s+/)[2]).sort();
const blobOf = (file) => git(path.dirname(file), 'hash-object', file);

// a fake platform CLI: GitLab uploads answer a link of their own, every other call ''
function fakeCli({ fail = false } = {}) {
  const calls = [];
  let n = 0;
  const cli = async (c) => {
    calls.push(c);
    if (fail) throw new Error('glab: HTTP 403 Forbidden');
    if (c.args.some((a) => /\/uploads$/.test(a))) {
      n += 1;
      const id = `up${n}hash`;
      return JSON.stringify({ alt: 'x', url: `/uploads/${id}/shot.png`, full_path: `/-/project/42/uploads/${id}/shot.png`, markdown: `![x](/uploads/${id}/shot.png)` });
    }
    return c.cli === 'gh' ? '[]' : '';
  };
  return { calls, cli, uploads: () => calls.filter((c) => c.args.some((a) => /\/uploads$/.test(a))) };
}

const T1 = new Date('2026-12-11T10:00:00Z');
const T2 = new Date('2026-12-11T11:00:00Z');
const PAIRS = [{ name: '616-settings-general', caption: 'Settings General' }];
const CLI = [{ issue: '616', kind: 'cli', title: 'The run lists its evidence', command: 'npm run run -- --mock', original: 'no evidence', modified: 'evidence: 2 screens\nGITHUB_TOKEN=ghp_abcdefghij0123456789ABCDEFGHIJ012345' }];
const HTTP = [{ issue: '616', kind: 'http', title: 'GET /api/runs answers its evidence', command: 'GET /api/runs/1', original: '404', modified: '200 {"evidence":[1]}' }];

// --- the project's choice -----------------------------------------------------------------------------------

test('#616 the evidence is on by default in a private repository, text only by default in a public one', () => {
  const { prEvidenceMode } = load();
  assert.equal(prEvidenceMode({ setting: undefined, visibility: 'private' }), 'on');
  assert.equal(prEvidenceMode({ setting: undefined, visibility: 'internal' }), 'on');
  assert.notEqual(prEvidenceMode({ setting: undefined, visibility: 'public' }), 'on', 'a public repository says yes first');
  assert.notEqual(prEvidenceMode({ setting: undefined, visibility: null }), 'on', 'an unknown visibility counts as public');
});

test('#616 the project chooses on, only the text, or off in .craftorio/project.yaml', () => {
  const { prEvidenceMode } = load();
  const { parseManifest } = require('../../domains/project/project-manifest');
  const of = (yaml, visibility) => prEvidenceMode({ setting: parseManifest(yaml).pr_evidence, visibility });
  assert.equal(of('pr_evidence: off\n', 'private'), 'off');
  assert.equal(of('pr_evidence: text\n', 'private'), 'text');
  assert.equal(of('pr_evidence: on\n', 'public'), 'on', 'a public repository whose project said yes');
  assert.equal(of('version: 1\n', 'private'), 'on');
});

// --- the section ---------------------------------------------------------------------------------------------

test('#616 the screens before and after sit side by side with their caption, a few open and the others folded', (t) => {
  const { evidenceSection } = load();
  const runDir = tmp(t);
  const names = ['a-one', 'b-two', 'c-three', 'd-four', 'e-five'];
  const manifest = shoot(runDir, 1, names.map((n) => ({ name: `616-${n}-default`, caption: `Screen ${n}` })), T1);
  const images = Object.fromEntries(manifest.images.map((x) => [x.path, `https://img.example/${path.basename(x.path)}`]));
  const text = evidenceSection({ manifest, evidence: [], images, language: 'en', mode: 'on' });
  for (const n of names) assert.equal(text.includes(`Screen ${n}`), true, `caption ${n}: ${text}`);
  const sideBySide = text.split('\n').some((l) => l.includes('616-a-one-default.original.png') && l.includes('616-a-one-default.modified.png'));
  assert.equal(sideBySide, true, text);
  const fold = text.indexOf('<details');
  assert.notEqual(fold, -1, `the others are folded: ${text}`);
  const open = names.filter((n) => text.indexOf(`Screen ${n}`) < fold).length;
  assert.equal(open >= 1 && open <= 3, true, `${open} open screens: ${text}`);
});

test('#616 a request and its response, a command and its output, as short folded blocks with secrets removed', () => {
  const { evidenceSection } = load();
  const text = evidenceSection({ manifest: null, evidence: [...CLI, ...HTTP], images: {}, language: 'en', mode: 'on' });
  assert.equal(text.includes('<details'), true, text);
  assert.equal(text.includes('npm run run -- --mock'), true, text);
  assert.equal(text.includes('evidence: 2 screens'), true, text);
  assert.equal(text.includes('GET /api/runs/1'), true, text);
  assert.equal(text.includes('200 {"evidence":[1]}'), true, text);
  assert.equal(text.includes('```'), true, 'the output in a code block');
  assert.equal(text.includes('ghp_abcdefghij0123456789ABCDEFGHIJ012345'), false, 'the secret scan removed the token');
});

test('#616 an image that was not published is never mentioned, and a run with no evidence has no section', (t) => {
  const { evidenceSection } = load();
  const runDir = tmp(t);
  const manifest = shoot(runDir, 1, [{ name: '616-kept-default', caption: 'Kept screen' }, { name: '616-lost-default', caption: 'Lost screen' }], T1);
  const images = Object.fromEntries(manifest.images.filter((x) => x.path.includes('kept')).map((x) => [x.path, `https://img.example/${path.basename(x.path)}`]));
  const text = evidenceSection({ manifest, evidence: [], images, language: 'en', mode: 'on' });
  assert.equal(text.includes('Kept screen'), true, text);
  assert.equal(text.includes('Lost screen'), false, text);
  assert.equal(text.includes('lost'), false, text);
  assert.doesNotMatch(text, /\bundefined\b|\(null\)/, text);
  assert.equal(evidenceSection({ manifest: null, evidence: [], images: {}, language: 'en', mode: 'on' }), '');
  assert.equal(evidenceSection({ manifest, evidence: [], images: {}, language: 'en', mode: 'on' }), '', 'nothing published, nothing said');
});

test('#616 a screen only the change adds shows its modified image alone, without a broken original', (t) => {
  const { evidenceSection } = load();
  const runDir = tmp(t);
  const manifest = shoot(runDir, 1, [{ name: '616-new-screen-default', caption: 'New screen', sides: ['modified'] }], T1);
  const images = Object.fromEntries(manifest.images.map((x) => [x.path, `https://img.example/${path.basename(x.path)}`]));
  const text = evidenceSection({ manifest, evidence: [], images, language: 'en', mode: 'on' });
  assert.equal(text.includes('New screen'), true, text);
  assert.equal(text.includes('616-new-screen-default.modified.png'), true, text);
  assert.doesNotMatch(text, /\bundefined\b|\(null\)|\]\(\)/, text);
});

test('#616 only the text: the commands are there, no image', (t) => {
  const { evidenceSection } = load();
  const runDir = tmp(t);
  const manifest = shoot(runDir, 1, PAIRS, T1);
  const images = Object.fromEntries(manifest.images.map((x) => [x.path, `https://img.example/${path.basename(x.path)}`]));
  const text = evidenceSection({ manifest, evidence: CLI, images, language: 'en', mode: 'text' });
  assert.equal(text.includes('npm run run -- --mock'), true, text);
  assert.equal(text.includes('img.example'), false, text);
  assert.equal(evidenceSection({ manifest, evidence: CLI, images, language: 'en', mode: 'off' }), '');
});

test('#616 the section is written in the repository\'s language', () => {
  const { evidenceSection } = load();
  const heading = (language) => evidenceSection({ manifest: null, evidence: CLI, images: {}, language, mode: 'on' }).split('\n').find((l) => /^#{1,6}\s/.test(l)) || '';
  assert.notEqual(heading('en'), '');
  assert.notEqual(heading('pt-BR'), '');
  assert.notEqual(heading('pt-BR'), heading('en'));
});

test('#616 a new round replaces the section of the body, never a second one; an empty one removes it', () => {
  const { evidenceSection, withEvidenceSection } = load();
  const body = buildPrBody({ parts: { summary: 'Free shipping.', changes: ['Apply the coupon'], tests: '3 tests pass', care: [] }, issues: [616], language: 'en', runId: 'r1' });
  const first = evidenceSection({ manifest: null, evidence: CLI, images: {}, language: 'en', mode: 'on' });
  const second = evidenceSection({ manifest: null, evidence: HTTP, images: {}, language: 'en', mode: 'on' });
  const heading = first.split('\n').find((l) => /^#{1,6}\s/.test(l));
  const once = withEvidenceSection(body, first);
  assert.equal(once.includes('npm run run -- --mock'), true, once);
  assert.match(once, /Closes #616/);
  const twice = withEvidenceSection(once, second);
  assert.equal(twice.includes('npm run run -- --mock'), false, twice);
  assert.equal(twice.includes('GET /api/runs/1'), true, twice);
  assert.equal(twice.split(heading).length - 1, 1, `one section: ${twice}`);
  const lastLine = twice.split('\n').filter((l) => l.trim()).pop();
  assert.match(lastLine, /\bAI\b/, 'the AI line stays the last one');
  const removed = withEvidenceSection(twice, '');
  assert.equal(removed.includes(heading), false, removed);
  assert.match(removed, /Closes #616/);
});

// --- publishing: GitHub (a branch of its own) ---------------------------------------------------------------

test('#616 GitHub: the images go to a branch of their own, linked by commit; the PR\'s branch and the base stay as they were', async (t) => {
  const { publishPrEvidence } = load();
  const { bare, dir } = repo(t);
  const runDir = tmp(t);
  shoot(runDir, 1, PAIRS, T1);
  const before = refs(bare);
  const { cli } = fakeCli();
  const r = await publishPrEvidence({ runDir, dir, prUrl: 'https://github.com/acme/app/pull/7', platform: 'github', visibility: 'private', setting: undefined, language: 'en', evidence: CLI, cli });
  const after = refs(bare);
  assert.equal(after['refs/heads/main'], before['refs/heads/main'], 'the base is untouched');
  assert.equal(after['refs/heads/feature'], before['refs/heads/feature'], 'the PR\'s branch is untouched');
  assert.equal(pngBlobs(bare, 'refs/heads/main').length, 0);
  assert.equal(pngBlobs(bare, 'refs/heads/feature').length, 0);
  const added = Object.keys(after).filter((k) => !(k in before));
  assert.equal(added.length, 1, `one evidence branch: ${added}`);
  const sha = after[added[0]];
  assert.equal(pngBlobs(bare, added[0]).length, 2);
  assert.equal(r.section.includes(sha), true, `linked by commit: ${r.section}`);
  assert.equal(r.section.includes('acme/app'), true, r.section);
  assert.equal(r.section.includes('Settings General'), true, r.section);
  assert.equal(r.published.length, 2);
  assert.deepEqual(r.warnings, []);
});

test('#616 GitHub: a second round replaces the images of the first one', async (t) => {
  const { publishPrEvidence } = load();
  const { bare, dir } = repo(t);
  const runDir = tmp(t);
  const { cli } = fakeCli();
  const args = { runDir, dir, prUrl: 'https://github.com/acme/app/pull/7', platform: 'github', visibility: 'private', language: 'en', evidence: [], cli };
  shoot(runDir, 1, PAIRS, T1);
  await publishPrEvidence(args);
  const before = refs(bare);
  shoot(runDir, 2, PAIRS.map((p) => ({ ...p, content: 'fixed' })), T2);
  const r = await publishPrEvidence(args);
  const added = Object.keys(refs(bare)).filter((k) => !['refs/heads/main', 'refs/heads/feature'].includes(k));
  assert.equal(added.length, 1, `still one evidence branch: ${added}`);
  const round2 = path.join(runDir, 'evidence', 'evidence', 'round-2');
  const expected = fs.readdirSync(round2).map((f) => blobOf(path.join(round2, f))).sort();
  assert.deepEqual(pngBlobs(bare, added[0]), expected, 'only the second round\'s images');
  assert.equal(r.section.includes(refs(bare)[added[0]]), true, r.section);
  assert.notEqual(refs(bare)[added[0]], before[added[0]]);
});

test('#616 GitHub: a push that fails never stops the delivery: the text stays, the run is told', async (t) => {
  const { publishPrEvidence } = load();
  const { dir } = repo(t);
  git(dir, 'remote', 'set-url', 'origin', path.join(tmp(t), 'missing.git'));
  const runDir = tmp(t);
  shoot(runDir, 1, PAIRS, T1);
  const { cli } = fakeCli();
  const r = await publishPrEvidence({ runDir, dir, prUrl: 'https://github.com/acme/app/pull/7', platform: 'github', visibility: 'private', language: 'en', evidence: CLI, cli });
  assert.equal(r.warnings.length >= 1, true, JSON.stringify(r));
  assert.deepEqual(r.published, []);
  assert.equal(r.section.includes('npm run run -- --mock'), true, r.section);
  assert.equal(r.section.includes('.png'), false, r.section);
});

test('#616 a public repository publishes no image unless the project said yes', async (t) => {
  const { publishPrEvidence } = load();
  const { bare, dir } = repo(t);
  const runDir = tmp(t);
  shoot(runDir, 1, PAIRS, T1);
  const before = refs(bare);
  const { cli } = fakeCli();
  const r = await publishPrEvidence({ runDir, dir, prUrl: 'https://github.com/acme/app/pull/7', platform: 'github', visibility: 'public', language: 'en', evidence: CLI, cli });
  assert.deepEqual(refs(bare), before, 'nothing pushed');
  assert.deepEqual(r.published, []);
  assert.equal(r.section.includes('.png'), false, r.section);
});

// --- publishing: GitLab (the project's uploads) --------------------------------------------------------------

test('#616 GitLab: each image is uploaded to the project and linked; nothing is pushed', async (t) => {
  const { publishPrEvidence } = load();
  const { bare, dir } = repo(t);
  const runDir = tmp(t);
  shoot(runDir, 1, PAIRS, T1);
  const before = refs(bare);
  const f = fakeCli();
  const r = await publishPrEvidence({ runDir, dir, prUrl: 'https://gitlab.acme.com/team/app/-/merge_requests/9', platform: 'gitlab', visibility: 'private', language: 'en', evidence: [], cli: f.cli });
  assert.deepEqual(refs(bare), before, 'no branch on GitLab');
  assert.equal(f.uploads().length, 2);
  assert.equal(f.uploads().every((c) => c.cli === 'glab'), true);
  assert.equal(r.section.includes('/uploads/up1hash/'), true, r.section);
  assert.equal(r.section.includes('/uploads/up2hash/'), true, r.section);
  assert.equal(r.published.length, 2);
});

test('#616 GitLab: a second round links the new uploads only', async (t) => {
  const { publishPrEvidence } = load();
  const { dir } = repo(t);
  const runDir = tmp(t);
  const f = fakeCli();
  const args = { runDir, dir, prUrl: 'https://gitlab.com/team/app/-/merge_requests/9', platform: 'gitlab', visibility: 'private', language: 'en', evidence: [], cli: f.cli };
  shoot(runDir, 1, PAIRS, T1);
  await publishPrEvidence(args);
  shoot(runDir, 2, PAIRS.map((p) => ({ ...p, content: 'fixed' })), T2);
  const r = await publishPrEvidence(args);
  assert.equal(r.section.includes('/uploads/up1hash/'), false, r.section);
  assert.equal(r.section.includes('/uploads/up2hash/'), false, r.section);
  assert.equal(r.section.includes('/uploads/up3hash/'), true, r.section);
  assert.equal(r.section.includes('/uploads/up4hash/'), true, r.section);
});

test('#616 GitLab: an upload refused (no permission) leaves the images out and says so, never rejects', async (t) => {
  const { publishPrEvidence } = load();
  const { dir } = repo(t);
  const runDir = tmp(t);
  shoot(runDir, 1, PAIRS, T1);
  const f = fakeCli({ fail: true });
  const r = await publishPrEvidence({ runDir, dir, prUrl: 'https://gitlab.com/team/app/-/merge_requests/9', platform: 'gitlab', visibility: 'private', language: 'en', evidence: CLI, cli: f.cli });
  assert.equal(r.warnings.some((w) => /403/.test(w)), true, JSON.stringify(r.warnings));
  assert.deepEqual(r.published, []);
  assert.equal(r.section.includes('uploads'), false, r.section);
  assert.equal(r.section.includes('npm run run -- --mock'), true, r.section);
});

test('#616 only a command\'s output: a section with its block and no image; no evidence at all: no section, nothing sent', async (t) => {
  const { publishPrEvidence } = load();
  const { bare, dir } = repo(t);
  const f = fakeCli();
  const base = { dir, prUrl: 'https://github.com/acme/app/pull/7', platform: 'github', visibility: 'private', language: 'en', cli: f.cli };
  const before = refs(bare);
  const textOnly = await publishPrEvidence({ ...base, runDir: tmp(t), evidence: CLI });
  assert.equal(textOnly.section.includes('npm run run -- --mock'), true, textOnly.section);
  assert.deepEqual(textOnly.published, []);
  const none = await publishPrEvidence({ ...base, runDir: tmp(t), evidence: [] });
  assert.equal(none.section, '');
  assert.deepEqual(refs(bare), before, 'nothing pushed');
  assert.equal(f.calls.length, 0, 'nothing sent to the platform');
});

test('#616 the project turned it off: nothing is published and there is no section', async (t) => {
  const { publishPrEvidence } = load();
  const { bare, dir } = repo(t);
  const runDir = tmp(t);
  shoot(runDir, 1, PAIRS, T1);
  const before = refs(bare);
  const f = fakeCli();
  const r = await publishPrEvidence({ runDir, dir, prUrl: 'https://github.com/acme/app/pull/7', platform: 'github', visibility: 'private', setting: 'off', language: 'en', evidence: CLI, cli: f.cli });
  assert.equal(r.section, '');
  assert.deepEqual(refs(bare), before);
  assert.equal(f.calls.length, 0);
});

test('#846 publishes an observed evidence gap as text without claiming a screenshot', () => {
  const { evidenceSection } = load();
  const note = 'Conferir a semana vazia manualmente: captura indisponível.';
  assert.match(evidenceSection({ note, language: 'pt-BR', mode: 'text' }), /Conferir a semana vazia manualmente/);
  assert.doesNotMatch(evidenceSection({ note, language: 'pt-BR', mode: 'text' }), /<img /);
  assert.equal(evidenceSection({ note, mode: 'off' }), '');
});
