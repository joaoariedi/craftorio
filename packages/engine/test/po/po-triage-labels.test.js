// #1048 filing a new issue from the Product Owner keeps its triage labels (complexity:n, impact:n, area:*): the ones
// the repository lacks are created first, with the look issues.js triageLabel gives them, and the issue carries them.
// A free label the repository lacks is still left out. One the platform does not take never stops the filing: its
// estimate is kept, the issue gets a note, the reply a warning and the recorder an event. Driven through
// productOwner.fileDraft with the platform's CLI faked at `exec`: like gh, the fake refuses an issue with a label the
// repository does not have; like glab, it creates the missing ones. No platform is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventRecord = require('@craftorio/shared/event-record');
const I18n = require('@craftorio/shared/i18n');
const { triageLabel } = require('../../domains/backlog/issues');
const { readKept } = require('../../domains/backlog/kept-estimates');
const productOwner = require('../../domains/po/product-owner');

const P = 'demo';
const TRIAGE = ['complexity:2', 'impact:3', 'area:engine'];
const AT = '2026-12-17T10:00:00.000Z';
const FORBIDDEN = 'gh label create failed: HTTP 403: Resource not accessible';
const REPOS = { github: 'https://github.com/example/repo', gitlab: 'https://gitlab.com/example/repo' };

test.afterEach(() => I18n.setLanguage('en'));

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'po-triage-1048-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// the values of each `flag` in a command's arguments
const valuesOf = (args, flag) => args.flatMap((a, i) => (args[i - 1] === flag ? [a] : []));
const failure = (fails, call) => { if (fails[call]) throw new Error(fails[call]); };

// A repository that remembers its labels, the issues filed in it and the comments. `fails`: the error of a call
// ('label list', 'label create', 'issue create', 'issue view', 'issue comment'); `drops`: the labels it silently
// leaves off a new issue; `forgets`: the labels it accepts to create and then does not find
function fakePlatform(platform, labels = [], { fails = {}, drops = [], forgets = [] } = {}) {
  const repo = { labels: [...labels], created: [], issues: [], comments: [], creates: 0 };
  const url = platform === 'github' ? `${REPOS.github}/issues/42` : `${REPOS.gitlab}/-/issues/42`;
  const calls = {
    'label list': () => JSON.stringify(repo.labels.map((name) => ({ name }))),
    'label create': (args) => {
      if (repo.labels.includes(args[2]) && !args.includes('--force')) throw new Error(`label with name "${args[2]}" already exists; use \`--force\` to update its color and description`);
      repo.created.push({ name: args[2], color: valuesOf(args, '--color')[0], description: valuesOf(args, '--description')[0] });
      if (!forgets.includes(args[2])) repo.labels.push(args[2]);
      return '';
    },
    'issue create': (args) => {
      repo.creates += 1;
      const wanted = valuesOf(args, '--label').flatMap((l) => l.split(','));
      const missing = platform === 'github' && wanted.find((name) => !repo.labels.includes(name));
      if (missing) throw new Error(`gh issue create failed: could not add label: '${missing}' not found`);
      repo.issues.push({ number: 42, labels: wanted.filter((l) => !drops.includes(l)) });
      return `${url}\n`;
    },
    'issue view': () => {
      const { labels: on } = repo.issues[0];
      return JSON.stringify(platform === 'github'
        ? { number: 42, title: 'T', state: 'OPEN', url, body: '', author: null, assignees: [], labels: on.map((name) => ({ name })), createdAt: AT, updatedAt: AT }
        : { iid: 42, title: 'T', state: 'opened', web_url: url, description: '', author: null, assignees: [], labels: on, created_at: AT, updated_at: AT });
    },
    'issue comment': (args) => { repo.comments.push(fs.readFileSync(valuesOf(args, '--body-file')[0], 'utf8')); return `${url}#issuecomment-1\n`; },
    'issue note': (args) => { repo.comments.push(valuesOf(args, '--message')[0]); return `${url}#note_1\n`; },
  };
  const exec = async (_cli, args) => {
    const call = `${args[0]} ${args[1]}`;
    failure(fails, call);
    return calls[call] ? calls[call](args) : '';
  };
  return { platform, repo, exec };
}

// files a draft that carries `labels` as a new issue; `events`: what the recorder got meanwhile
async function file(t, { platform, exec }, { labels = TRIAGE, ...over } = {}) {
  const dir = tmp(t);
  const draft = { title: 'Export the notes', body: 'The owner exports every note.', labels, related: [] };
  const message = { ts: AT, role: 'po', mode: 'issue', thread: 'po-demo-1', text: 'Here it is.', issue: { draft } };
  fs.writeFileSync(path.join(dir, `${P}.po.jsonl`), `${JSON.stringify(message)}\n`);
  EventRecord.connectHub(() => {}); // what another test left waiting
  const events = [];
  EventRecord.connectHub((e) => { events.push(e); });
  t.after(() => EventRecord.connectHub(null));
  const out = await productOwner.fileDraft({ backlogDir: dir, projectId: P, runsDir: path.join(dir, 'runs'), at: AT, action: 'create', platform, repo: REPOS[platform], exec, ...over });
  return { ...out, text: out.message.text, kept: readKept(dir, P)[42]?.labels || null, events: events.filter((e) => e.name === 'po.label.failed') };
}

// what a filing whose triage labels all reached the issue leaves behind: nothing
const CLEAN = { kept: null, comments: [], events: [], warned: false };
const leftBy = (out, repo) => ({ kept: out.kept, comments: repo.comments, events: out.events, warned: /triage labels/i.test(out.text) });

// ---- the labels reach the issue -------------------------------------------------------------------

test('#1048 GitHub, a repository with no triage labels: each one is created with its look and the issue carries it, a free label is left out', async (t) => {
  const gh = fakePlatform('github', ['enhancement']);
  const out = await file(t, gh, { labels: ['enhancement', 'customer-x', ...TRIAGE] });
  assert.deepEqual({ onIssue: gh.repo.issues.map((i) => i.labels), created: gh.repo.created, filed: out.filed.labels, skippedLabels: out.skippedLabels }, {
    onIssue: [['enhancement', ...TRIAGE]],
    created: TRIAGE.map(triageLabel),
    filed: ['enhancement', ...TRIAGE],
    skippedLabels: ['customer-x'],
  });
  assert.deepEqual(leftBy(out, gh.repo), CLEAN);
});

test('#1048 GitHub, a triage label the repository has in another letter case is used as it is, never created again', async (t) => {
  const gh = fakePlatform('github', ['Area:Engine', 'complexity:2', 'impact:3']);
  const out = await file(t, gh);
  assert.deepEqual([gh.repo.created, gh.repo.issues[0].labels], [[], ['complexity:2', 'impact:3', 'Area:Engine']]);
  assert.deepEqual(leftBy(out, gh.repo), CLEAN);
});

test('#1048 GitLab: the issue is created with its triage labels (glab creates the missing ones)', async (t) => {
  const glab = fakePlatform('gitlab');
  const out = await file(t, glab);
  assert.deepEqual([glab.repo.created, glab.repo.issues[0].labels], [[], TRIAGE]);
  assert.deepEqual(leftBy(out, glab.repo), CLEAN);
});

test('#1048 GitHub, the label list cannot be read: the issue is filed with its triage labels, an existing one is not changed', async (t) => {
  const gh = fakePlatform('github', ['complexity:2', 'bug'], { fails: { 'label list': 'gh label list failed: HTTP 502' } });
  const out = await file(t, gh, { labels: ['bug', ...TRIAGE] });
  assert.deepEqual([gh.repo.created.map((l) => l.name), gh.repo.issues.map((i) => i.labels), out.skippedLabels], [['impact:3', 'area:engine'], [TRIAGE], ['bug']]);
  assert.deepEqual(leftBy(out, gh.repo), CLEAN);
});

// ---- the platform does not take them --------------------------------------------------------------

test('#1048 GitHub, no right to create labels: filed once, the estimate kept, one note, one event and the warning', async (t) => {
  const gh = fakePlatform('github', ['impact:3'], { fails: { 'label create': FORBIDDEN } });
  const out = await file(t, gh, { labels: ['customer-x', ...TRIAGE] });
  assert.deepEqual([gh.repo.creates, gh.repo.issues[0].labels, out.filed.labels, out.kept], [1, ['impact:3'], ['impact:3'], ['complexity:2', 'area:engine']]);
  assert.deepEqual(gh.repo.comments, [`These triage labels could not be created or applied to this issue:\n\n- \`complexity:2\`: \`${FORBIDDEN}\`\n- \`area:engine\`: \`${FORBIDDEN}\`\n\nAdd them by hand to show the estimate here.\n`]);
  assert.deepEqual(out.events.map(({ kind, module, scope, cause, evidence }) => ({ kind, module, projectId: scope.projectId, cause, facts: evidence.facts })), [{
    kind: 'failure', module: 'po', projectId: P, cause: FORBIDDEN,
    facts: { issue: 42, labels: ['complexity:2', 'area:engine'], reasons: [FORBIDDEN], estimateKept: true },
  }]);
  assert.ok(out.text.includes(`were left out: customer-x. Triage labels that could not be applied to the issue: complexity:2, area:engine (${FORBIDDEN}). The app kept the estimate`), out.text);
});

test('#1048 GitLab files the issue without its labels: the estimate kept, the note and the event', async (t) => {
  const glab = fakePlatform('gitlab', [], { drops: ['complexity:2'] });
  const out = await file(t, glab);
  assert.deepEqual([glab.repo.creates, out.filed.labels, out.kept, out.events.length], [1, ['impact:3', 'area:engine'], ['complexity:2'], 1]);
  assert.match(glab.repo.comments.join(''), /- `complexity:2`: the platform filed the issue without it/);
});

test('#1048 the note reads in the issues language and the reply in the interface language', async (t) => {
  const gh = fakePlatform('github', [], { fails: { 'label create': FORBIDDEN } });
  I18n.setLanguage('pt-BR');
  const out = await file(t, gh, { issuesLanguage: 'en' });
  assert.match(gh.repo.comments[0], /^These triage labels/);
  assert.match(out.text, /Etiquetas de triagem que não puderam ser aplicadas .*O app guardou a estimativa/);
  I18n.setLanguage('en');
  const other = fakePlatform('github', [], { fails: { 'label create': FORBIDDEN } });
  await file(t, other, { issuesLanguage: 'pt-BR' });
  assert.match(other.repo.comments[0], /^Estas etiquetas de triagem/);
});

test('#1048 GitHub does not find a label it just created: the issue is sent again without that label only', async (t) => {
  const gh = fakePlatform('github', [], { forgets: ['impact:3'] });
  const out = await file(t, gh);
  assert.deepEqual([gh.repo.creates, gh.repo.issues.map((i) => i.labels), out.kept], [2, [['complexity:2', 'area:engine']], ['impact:3']]);
});

test('#1048 a creation with an unknown result is not repeated', async (t) => {
  const gh = fakePlatform('github');
  let creates = 0;
  const exec = async (cli, args) => {
    if (args[0] === 'issue' && args[1] === 'create') { creates += 1; throw new Error('gh issue create failed: net/http: request canceled'); }
    return gh.exec(cli, args);
  };
  await assert.rejects(file(t, { ...gh, exec }), /request canceled/);
  assert.equal(creates, 1);
});

test('#1048 the comment is refused: the filing succeeds, the estimate is kept and the reply says so', async (t) => {
  for (const [platform, call] of [['github', 'issue comment'], ['gitlab', 'issue note']]) {
    const p = fakePlatform(platform, [], { fails: { [call]: 'HTTP 403: comments are locked' }, drops: TRIAGE });
    const out = await file(t, p);
    assert.deepEqual([out.filed.number, out.kept, out.events.length], [42, TRIAGE, 1]);
    assert.match(out.text, /The note about them could not be added to the issue: HTTP 403: comments are locked/);
  }
});

test('#1048 the filed issue cannot be read back: the estimate is kept, the reply says unconfirmed, no note', async (t) => {
  for (const platform of ['github', 'gitlab']) {
    const p = fakePlatform(platform, [], { fails: { 'issue view': 'HTTP 502' } });
    const out = await file(t, p);
    assert.deepEqual([p.repo.creates, out.kept, p.repo.comments, out.events.length], [1, TRIAGE, [], 1]);
    assert.match(out.text, /could not be confirmed on the issue: complexity:2, impact:3, area:engine \(HTTP 502\)/);
  }
});

test('#1048 the estimate cannot be written: the issue is still filed and the reply does not say it was kept', async (t) => {
  const gh = fakePlatform('github', [], { drops: TRIAGE });
  const view = gh.exec;
  let backlogDir = null;
  // the estimates' file is a folder by the time it is written
  const exec = async (cli, args) => {
    if (args[1] === 'view') fs.mkdirSync(path.join(backlogDir, `${P}.estimates.json`, 'x'), { recursive: true });
    return view(cli, args);
  };
  const dir = fs.mkdtempSync;
  t.mock.method(fs, 'mkdtempSync', (...args) => { backlogDir = dir(...args); return backlogDir; });
  const out = await file(t, { ...gh, exec });
  assert.equal(out.filed.number, 42);
  assert.match(out.text, /could not keep the estimate/);
  assert.equal(out.events[0].evidence.facts.estimateKept, false);
});

test('#1048 a secret in the platform\'s message reaches neither the note, the reply nor the event', async (t) => {
  const token = `ghp_${'a1'.repeat(12)}`;
  const gh = fakePlatform('github', [], { fails: { 'label create': `HTTP 401 for ${token}` } });
  const out = await file(t, gh);
  assert.equal(JSON.stringify([gh.repo.comments, out.text, out.events]).includes(token), false);
  assert.match(gh.repo.comments[0], /HTTP 401 for \[REDACTED\]/);
});

// ---- unchanged ------------------------------------------------------------------------------------

test('#1048 a preview calls nothing and leaves no note, kept estimate or event', async (t) => {
  const gh = fakePlatform('github');
  const calls = [];
  const out = await file(t, { ...gh, exec: async (...args) => { calls.push(args); return ''; } }, { preview: true });
  assert.deepEqual([calls, out.kept, out.events], [[], null, []]);
});

test('#1048 a project with no repository keeps its labels in the local backlog', async (t) => {
  const gh = fakePlatform('github');
  const out = await file(t, gh, { repo: null });
  assert.deepEqual([out.filed.labels, gh.repo.creates, out.kept, out.events], [TRIAGE, 0, null, []]);
});
