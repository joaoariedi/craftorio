// #652 the fixture of the "documents live on the remote" tests (docs-publish-652.test.js, docs-conflict-652.test.js):
// one remote (a bare repository in a temp folder: any git remote, #652 task 9) and one copy of it per person, each
// with its own git identity (user.name / user.email in the copy's own config: the person's own identity) and its own
// workspace (a projects folder whose records point at that copy). Nothing here is the code under test: the
// Documents channels (packages/engine/fronts/plan/channels/docs.js) are loaded when a person first calls one, so
// the test files load before the new channels exist.
// - team(t, { own }) → { origin, people: { ana, bruno }, originShow(rel), originHead(), originHas(sha),
//   originAncestor(a, b), SPEC, INTENT, ITEM, OTHER, FOLDER }:
//   own false: a separate documents repository (the records: 'app' with docs { mode: 'repo', project: 'docs',
//   folder: 'intents', push: true }, 'docs' the copy); own true: the product's own repository, its documents in
//   docs/work (the record: 'app' with docs { mode: 'project', folder: 'docs/work', push: true }), with product code
//   in src/app.js. translated true: the spec keeps its pt-BR translation (spec.pt-BR.md, the same lines, the
//   sections ## Problema and ## Requisitos; ptFile its path).
// - a person: { name, email, dir, projectsDir, active, events, git(...args), read(rel), write(rel, text),
//   call(channel, params), reopen() } — call() awaits the channel's fn (a channel missing fails the test naming it);
//   reopen() makes a fresh set of channels (the app opened again), keeping the copy and the workspace; active (the
//   app's live runs, a Map) and events (an EventEmitter, `run:event`) let a test end a write-doc run without one.
// - request(team, line, text, messageId, pt?): docs:apply-request's params, `pt` the translation's same line's text.
'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { EventEmitter } = require('events');

const ITEM = '2026-12-01-export-runs';
const OTHER = '2026-12-02-import-runs';
const fm = (fields) => `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n`;
// lines: 1-6 front matter, 7 blank, 8 title, 9 blank, 10 ## Problem, 11 blank, 12 its text, 13 blank,
// 14 ## Requirements, 15 blank, 16 R1, 17 blank, 18 R2
const SPEC = `${fm({ item: ITEM, stage: 'design', status: 'draft', date: '2026-12-01' })}
# Spec: Export runs

## Problem

People cannot take their runs elsewhere.

## Requirements

**R1. List.** The screen lists the runs.

**R2. Format.** The file is JSON.
`;
const INTENT = `${fm({ item: OTHER, stage: 'intent', status: 'draft', date: '2026-12-02' })}
# Intent: Import runs

## Problem

Runs come from elsewhere.
`;
const LINES = { problem: 12, r1: 16, r2: 18 };
// the spec's pt-BR translation (team(t, { translated: true })): the same lines as SPEC, its sections named in Portuguese
const SPEC_PT = `${fm({ item: ITEM, stage: 'design', status: 'draft', date: '2026-12-01' })}
# Spec: Exportar execuções

## Problema

As pessoas não conseguem levar as execuções para outro lugar.

## Requisitos

**R1. Lista.** A tela lista as execuções.

**R2. Formato.** O arquivo é JSON.
`;

function gitEnv(cfg) {
  return { ...process.env, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: '1' };
}

function team(t, { own = false, translated = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'docs-652-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const cfg = path.join(root, 'gitconfig');
  fs.writeFileSync(cfg, '');
  const env = gitEnv(cfg);
  const run = (cwd, args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  const FOLDER = own ? 'docs/work' : 'intents';

  const origin = path.join(root, 'origin.git');
  run(root, ['init', '-q', '--bare', origin]);
  const seed = path.join(root, 'seed');
  fs.mkdirSync(seed);
  run(seed, ['init', '-q']);
  const files = {
    'README.md': '# docs\n',
    [`${FOLDER}/${ITEM}/spec.md`]: SPEC,
    [`${FOLDER}/${OTHER}/intent.md`]: INTENT,
    ...(translated ? { [`${FOLDER}/${ITEM}/spec.pt-BR.md`]: SPEC_PT } : {}),
    ...(own ? { 'src/app.js': 'module.exports = 1;\n' } : {}),
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(seed, ...rel.split('/'))), { recursive: true });
    fs.writeFileSync(path.join(seed, ...rel.split('/')), text);
  }
  run(seed, ['add', '-A']);
  run(seed, ['-c', 'user.name=Seed', '-c', 'user.email=seed@example.com', 'commit', '-q', '-m', 'first']);
  run(seed, ['remote', 'add', 'origin', origin]);
  run(seed, ['push', '-q', 'origin', 'main']);

  function person(key, name, email) {
    const home = path.join(root, key);
    const dir = path.join(home, 'copy');
    fs.mkdirSync(home);
    run(home, ['clone', '-q', origin, dir]);
    run(dir, ['config', 'user.name', name]);
    run(dir, ['config', 'user.email', email]);
    run(dir, ['config', 'core.autocrlf', 'false']);
    const projectsDir = path.join(home, 'workspace', 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.mkdirSync(path.join(home, 'workspace', 'runs'), { recursive: true });
    const product = path.join(home, 'product');
    fs.mkdirSync(product);
    const records = own
      ? [{ id: 'app', name: 'App', folder: dir, docs: { mode: 'project', folder: FOLDER, push: true } }]
      : [{ id: 'app', name: 'App', folder: product, docs: { mode: 'repo', project: 'docs', folder: FOLDER, push: true } }, { id: 'docs', name: 'Docs', folder: dir }];
    for (const r of records) fs.writeFileSync(path.join(projectsDir, `${r.id}.json`), JSON.stringify(r, null, 2));
    let channels = null;
    // the app's live runs and run events: a test puts a run in `active` and emits its `run:event` (no real run)
    const active = new Map();
    const events = new EventEmitter();
    const open = () => require('../../fronts/plan/channels/docs')({ ws: { projects: projectsDir, runs: path.join(home, 'workspace', 'runs') }, active, events });
    const p = {
      name, email, dir, projectsDir, active, events,
      git: (...args) => run(dir, args),
      read: (rel) => fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8'),
      write: (rel, text) => fs.writeFileSync(path.join(dir, ...rel.split('/')), text),
      reopen: () => { channels = open(); },
      async call(channel, params) {
        if (!channels) channels = open();
        const c = channels.find((x) => x.channel === channel);
        assert.ok(c, `no ${channel} channel (#652)`);
        return c.fn(params);
      },
    };
    return p;
  }

  const people = { ana: person('ana', 'Ana', 'ana@example.com'), bruno: person('bruno', 'Bruno', 'bruno@example.com') };
  const atOrigin = (args) => run(root, ['--git-dir', origin, ...args]);
  return {
    origin, people, FOLDER, ITEM, OTHER, SPEC, INTENT, LINES,
    specFile: `${FOLDER}/${ITEM}/spec.md`,
    ptFile: `${FOLDER}/${ITEM}/spec.pt-BR.md`,
    intentFile: `${FOLDER}/${OTHER}/intent.md`,
    originShow: (rel) => atOrigin(['show', `main:${rel}`]),
    originHead: () => atOrigin(['rev-parse', 'main']),
    originHas: (sha) => { try { atOrigin(['cat-file', '-e', `${sha}^{commit}`]); return true; } catch { return false; } },
    originAncestor: (a, b) => { try { atOrigin(['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } },
    originLog: (format = '%an|%ae|%s') => atOrigin(['log', '-n', '20', `--format=${format}`, 'main']).split('\n').filter(Boolean),
    atOrigin,
  };
}

// one line of the spec swapped by a request (docs:apply-request's params; `pt` the same line of the translation, else
// no translation kept)
const request = (team_, line, text, messageId, pt = null) => ({
  projectId: 'app', item: team_.ITEM, doc: 'spec', messageId, request: `Change line ${line}`,
  source: { lines: { start: line, end: line }, text }, translation: pt === null ? null : { lines: { start: line, end: line }, text: pt }, runId: null,
});

module.exports = { team, request, ITEM, OTHER };
