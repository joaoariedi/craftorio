// #746 Documents: the approved plan's "Create issues" (fronts/plan/views/docs/docs-signoff.js createIssues, issueBody)
// and the legacy issues_blocked path of runs started before #746 (docs-signoff.js resume/poll, docs.js answerGate):
// 1. each backlog:create-issue call (api.createBacklogIssue) carries the plan step's own text, the step's number, a
//    `## Depends on` section naming the issues created for the steps it comes after ("after step n"), in the chosen
//    language (pt-BR: "Passo n do plano", the step's text from the translation); the epic first (label `epic`, no
//    parent), each step with the epic's number as `parent` and the key `<item>/<n>`; a failing call shows why above
//    the preview (failedHtml) with "Create issues" kept, and a new try clears it;
// 2. a run waiting at write-doc's issues_blocked gate: no "Creating the issues…" (the gate says why); "Try again"
//    answers the gate yes, the screen is creating again and polls the sign-off record (docs:plan-signoff) until it
//    has a result, then shows the done state (the restored intent of section 6 of renderer-docs-one-path-568).
// The real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api, read
// through the editor's markup (the helpers as renderer-docs-one-path-568.test.js). Primitives compared only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const PLAN_FILE = `docs/work/${ITEM}/plan.md`;
// three steps of work; step 2 comes after step 1, step 3 after steps 1 and 2
const PLAN_DEPS = '# Plan: Write doc\n\n## Order of work\n\n1. Summary calculations\n2. Screen and menu entry (after step 1)\n3. Docs and version (after steps 1 and 2)\n';
const PLAN_DEPS_PT = '# Plano: Write doc\n\n## Ordem do trabalho\n\n1. Cálculos do resumo\n2. Tela e entrada no menu (depois do passo 1)\n3. Documentação e versão (depois dos passos 1 e 2)\n';
// four steps of work: four issues (the legacy run's plan, as renderer-docs-one-path-568's)
const PLAN_FOUR = '# Plan: Write doc\n\n## Order of work\n\n1. Summary calculations\n2. Screen and menu entry\n3. Docs and version\n4. Release notes\n';
const MD = {
  intent: '# Write doc\n\n## Problem\n\nThe documents are hard to follow.\n\n## Outcome\n\nOne flow.\n',
  spec: '# Spec: Write doc\n\n## Requirements\n\n**R1. One flow.** One main button per state.\n\n## Design\n\nThe editor.\n',
};
const STATUSES = { intent: 'accepted', spec: 'signed off', plan: 'draft' };
const ACCEPTED = { intent: 'accepted', spec: 'signed off', plan: 'accepted' };

const at = (ms) => new Date(Date.now() - ms).toISOString();
const review = () => ({ ts: at(5000), type: 'step.finished', step_id: 'review', output: { score: 9.5, summary: 'ok', checks: [], notes: [] } });
const EDIT_GATE = { ts: at(4000), type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' }, choices: [{ id: 'accept' }, { id: 'review_again' }, { id: 'stop' }] };
// #569 write-doc.yaml's issues_blocked (runs started before #746): nothing could be created, a yes/no gate whose
// message has the reason and the next step
const SIGNED_OUT = 'gh: You are not logged into any GitHub hosts. To log in, run: gh auth login';
const ISSUES_BLOCKED = { ts: at(500), type: 'approval.requested', approval_id: 'a9', step_id: 'issues_blocked', choices: [], message: `No issue was created from the plan: ${SIGNED_OUT}. Sign in, then try again.` };

const CREATED = [11, 12, 13, 14].map((n, k) => ({ number: n, title: `Write doc: ${['Summary calculations', 'Screen and menu entry', 'Docs and version', 'Release notes'][k]}`, url: `https://github.com/o/r/issues/${n}` }));
const EPIC = { number: 10, title: 'Write doc', url: 'https://github.com/o/r/issues/10' };
const CHOICES = { epic: { title: 'Write doc' }, stage: 'none', language: 'en', execution: 'together' };
const liveRecord = () => ({ runId: 'r1', item: ITEM, choices: CHOICES, live: true });
const doneRecord = () => ({ runId: 'r1', item: ITEM, choices: CHOICES, filed: CREATED, result: { created: CREATED, epic: EPIC, stage: null }, live: false });
const ROADMAP = { state: 'planned', stages: [{ id: 's1', name: 'One', items: [] }, { id: 's2', name: 'Two', items: [] }] };

// the Documents screen of p1 with `plan` (and its pt-BR `translation`) as the plan's markdown
async function editorApp({ lang = 'en', statuses = STATUSES, plan = PLAN_DEPS, translation = null, stage = 'plan', api = {} } = {}) {
  const status = { ...statuses };
  const ctx = { issues: [] };
  const md = { ...MD, plan };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      // This fixture exercises the mechanical sign-off path. The refined path has its own tests.
      refinePlanIssues: undefined,
      planIssueProgress: undefined,
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{
        item: ITEM, stage, title: 'Write doc',
        docs: Object.keys(status).map((d) => ({ doc: d, file: `docs/work/${ITEM}/${d}.md`, status: status[d], translation: null })),
        ...(ctx.issues.length ? { issues: ctx.issues.map((i) => ({ ...i })), roadmap: false } : {}),
      }],
      readDoc: async (_p, item, d) => ({
        item, doc: d, status: status[d] || 'draft', source: { file: `docs/work/${item}/${d}.md`, markdown: md[d] },
        translation: d === 'plan' && translation ? { file: `docs/work/${item}/plan.pt-BR.md`, markdown: translation } : null,
      }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      listActiveRuns: async () => [],
      getBacklog: async () => ({ epics: [] }),
      getRoadmap: async () => ROADMAP,
      planSignoff: async () => null,
      choosePlanSignoff: async () => ({}),
      resolveApproval: async () => ({}),
      acceptDoc: async (_p, _item, d) => { status[d] = ACCEPTED[d]; return { commit: 'f1aaaaaaaa', status: ACCEPTED[d] }; },
      startRun: async () => ({ runId: 'r2' }),
      ...api,
    },
  });
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  app.ctx = ctx;
  return app;
}

async function open(app, doc, events = []) {
  await app.run(`DocsActions.openDoc('${ITEM}', '${doc}')`);
  await app.settle(10);
  if (events.length) await follow(app, events);
}
async function follow(app, events) {
  await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
  await app.settle(30);
}
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
// waits for `cond` (the screen's poll runs on real timers), up to a deadline; answers whether it held
async function until(app, cond, ms = 8000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) return false;
    await wait(50);
    await app.settle(5);
  }
  return true;
}

// ---- reading the page (as renderer-docs-one-path-568.test.js) ----------------------------------------------
function elementAt(html, start) {
  const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
  if (!tag) return '';
  const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*>`, 'g');
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) depth -= 1;
    else if (!m[0].endsWith('/>') && !/^<(input|img|br|hr)\b/i.test(m[0])) depth += 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  return html.slice(start);
}
function elementsWith(html, mark) {
  const out = [];
  let from = 0;
  for (;;) {
    const i = html.indexOf(mark, from);
    if (i < 0) return out;
    const el = elementAt(html, html.lastIndexOf('<', i));
    if (el) out.push(el);
    from = i + mark.length;
  }
}
const fragment = (html, mark) => elementsWith(html, mark)[0] || '';
function attrsOf(html) {
  const attrs = {};
  const tagOpen = html.slice(0, html.indexOf('>') + 1);
  for (const m of tagOpen.replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}
const staticMarkup = (app) => String(app.defs.get('docs')?.markup || '');
const NOT_EDITOR = /^#docs-(new|list|intents|filters|views|sort|lead|chat)/;
const editorElements = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k) && !NOT_EDITOR.test(k)).map(([, e]) => e);
const editorHtml = (app) => [fragment(staticMarkup(app), 'id="docs-editor-area"'), ...editorElements(app).map((e) => String(e.innerHTML || ''))].join('\n');

function buttonsIn(html) {
  const out = [];
  for (const m of html.matchAll(/<button\b[^>]*>/gi)) {
    const attrs = attrsOf(m[0]);
    if ('hidden' in attrs) continue;
    out.push({ text: text(elementAt(html, m.index)).replace(/\s+/g, ' ').trim(), primary: String(attrs.class || '').split(/\s+/).includes('primary'), disabled: 'disabled' in attrs, attrs });
  }
  return out;
}
const buttons = (app) => buttonsIn(editorHtml(app));
let clicks = 0;
async function clickButton(app, button, within = ['#docs-toolbar-box', '#docs-gate', '#docs-read-finish', '#docs-editor-head', '#docs-editor']) {
  assert.equal(!!button, true, 'no such button drawn');
  clicks += 1;
  const dataset = {};
  for (const [k, v] of Object.entries(button.attrs)) {
    if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  const sel = button.attrs.id ? `#${button.attrs.id}` : `#t-button-${clicks}`;
  await app.click(sel, { dataset, attrs: button.attrs, within });
  await app.settle(20);
}
function stubConfirm(app, answer) {
  app.sandbox.__confirms = [];
  app.sandbox.__confirmAnswer = answer;
  app.run('confirmDialog = function (...a) { window.__confirms.push(a.map(String)); return Promise.resolve(window.__confirmAnswer); };');
  app.run('window.confirm = function (...a) { window.__confirms.push(a.map(String)); return window.__confirmAnswer; };');
}
const mainButtons = (app) => buttons(app).filter((b) => b.primary).map((b) => b.text);
const editorText = (app) => text(editorHtml(app)).replace(/\s+/g, ' ');
async function clickMain(app, label) {
  const main = buttons(app).filter((b) => b.primary);
  assert.deepEqual(main.map((b) => b.text), [label], `the screen: ${editorText(app).slice(0, 500)}`);
  await clickButton(app, main[0]);
}

// ---- 1. "Create issues": each body carries the step, its dependencies, in the chosen language --------------
// the accepted plan opened with no run; the fake backlog:create-issue numbers the issues 10, 11, 12, …
async function issuesCreated({ lang = 'en', translation = null } = {}) {
  let next = 10;
  const app = await editorApp({
    lang, translation, stage: 'build', statuses: ACCEPTED,
    api: {
      createBacklogIssue: async (_p, title, _body, labels, parent, _stage, key) => {
        const issue = { number: next++, title, labels, parent, key, url: `https://github.com/o/r/issues/${next - 1}` };
        if (parent) app.ctx.issues.push(issue);
        return { issues: [issue] };
      },
    },
  });
  await open(app, 'plan');
  await app.settle(30);
  await clickMain(app, lang === 'en' ? 'Create issues' : 'Criar issues');
  await app.settle(30);
  return app;
}
// the recorded calls' arguments, primitives only
const createCalls = (app) => app.callsTo('createBacklogIssue').map(([project, title, body, labels, parent, stage, key]) => ({
  project: String(project), title: String(title), body: String(body), labels: [...(labels || [])].map(String), parent: parent ?? null, stage: stage ?? null, key: String(key),
}));

test('#746 "Create issues" creates the epic first: label epic, no parent, the key write-doc/epic', async () => {
  const app = await issuesCreated();
  const calls = createCalls(app);
  assert.equal(calls.length, 4, `the calls: ${JSON.stringify(calls)}`);
  assert.deepEqual({ project: calls[0].project, title: calls[0].title, labels: calls[0].labels, parent: calls[0].parent, key: calls[0].key },
    { project: 'p1', title: 'Write doc', labels: ['epic'], parent: null, key: 'write-doc/epic' });
});

test('#746 each step is created with the epic\'s number (10) as parent and the key write-doc/<n>', async () => {
  const app = await issuesCreated();
  const calls = createCalls(app);
  assert.deepEqual(calls.slice(1).map((c) => [c.title, c.parent, c.key, c.labels.includes('epic')]), [
    ['Write doc: Summary calculations', 10, 'write-doc/1', false],
    ['Write doc: Screen and menu entry', 10, 'write-doc/2', false],
    ['Write doc: Docs and version', 10, 'write-doc/3', false],
  ]);
});

test('#746 the epic\'s body names the plan file', async () => {
  const app = await issuesCreated();
  assert.equal(createCalls(app)[0].body, 'Epic of the plan `docs/work/write-doc/plan.md`.');
});

// #797 a plan with no "Files that change" nor "Proof": the step as the only `## Tasks` item, no `## Expected files`
test('#746 the first step\'s body is its own text and its number, with no "## Depends on"', async () => {
  const app = await issuesCreated();
  assert.equal(createCalls(app)[1].body, 'Summary calculations\n\nStep 1 of the plan `docs/work/write-doc/plan.md`.\n\n## Tasks\n- [ ] Summary calculations');
});

test('#746 step 2 ("after step 1") links the issue created for step 1 (#11) under "## Depends on"', async () => {
  const app = await issuesCreated();
  const body = createCalls(app)[2].body;
  assert.equal(body, 'Screen and menu entry (after step 1)\n\nStep 2 of the plan `docs/work/write-doc/plan.md`.\n\n## Tasks\n- [ ] Screen and menu entry (after step 1)\n\n## Depends on\n- #11');
});

test('#746 step 3 ("after steps 1 and 2") links #11 and #12 under "## Depends on", never the epic #10', async () => {
  const app = await issuesCreated();
  const body = createCalls(app)[3].body;
  assert.deepEqual({
    text: body.startsWith('Docs and version (after steps 1 and 2)\n\nStep 3 of the plan `docs/work/write-doc/plan.md`.'),
    depends: body.endsWith('## Depends on\n- #11\n- #12'),
    epic: body.includes('#10'),
  }, { text: true, depends: true, epic: false }, body);
});

test('#746 in pt-BR the epic\'s body is in Portuguese ("Épico do plano")', async () => {
  const app = await issuesCreated({ lang: 'pt-BR', translation: PLAN_DEPS_PT });
  assert.equal(createCalls(app)[0].body, 'Épico do plano `docs/work/write-doc/plan.md`.');
});

test('#746 in pt-BR each step\'s title and body are the translation\'s, its number as "Passo n do plano"', async () => {
  const app = await issuesCreated({ lang: 'pt-BR', translation: PLAN_DEPS_PT });
  const calls = createCalls(app);
  assert.deepEqual(calls.slice(1, 3).map((c) => [c.title, c.body]), [
    ['Write doc: Cálculos do resumo', 'Cálculos do resumo\n\nPasso 1 do plano `docs/work/write-doc/plan.md`.\n\n## Tarefas\n- [ ] Cálculos do resumo'],
    ['Write doc: Tela e entrada no menu', 'Tela e entrada no menu (depois do passo 1)\n\nPasso 2 do plano `docs/work/write-doc/plan.md`.\n\n## Tarefas\n- [ ] Tela e entrada no menu (depois do passo 1)\n\n## Depends on\n- #11'],
  ]);
});

test('#746 in pt-BR no step body keeps the English "Step n of the plan"', async () => {
  const app = await issuesCreated({ lang: 'pt-BR', translation: PLAN_DEPS_PT });
  const bodies = createCalls(app).map((c) => c.body);
  assert.deepEqual(bodies.filter((b) => /Step \d of the plan|Epic of the plan/.test(b)), []);
  assert.equal(bodies[3].endsWith('## Depends on\n- #11\n- #12'), true, bodies[3]);
});

// ---- 1b. "Create issues" failing: why above the preview, the button kept, a new try clears it ----------------
// the first backlog:create-issue call fails (the platform answered HTTP 502); the next ones succeed
async function createFailedOnce() {
  let next = 10;
  let failed = false;
  const app = await editorApp({
    stage: 'build', statuses: ACCEPTED,
    api: {
      createBacklogIssue: async (_p, title, _body, labels, parent, _stage, key) => {
        if (!failed) { failed = true; throw new Error('HTTP 502: the platform is down'); }
        const issue = { number: next++, title, labels, parent, key, url: `https://github.com/o/r/issues/${next - 1}` };
        if (parent) app.ctx.issues.push(issue);
        return { issues: [issue] };
      },
    },
  });
  await open(app, 'plan');
  await app.settle(30);
  await clickMain(app, 'Create issues');
  await app.settle(30);
  return app;
}

test('#746 "Create issues" failing shows why ("No issue was created: HTTP 502…") above the preview and keeps "Create issues"', async () => {
  const app = await createFailedOnce();
  const shown = editorText(app);
  const why = shown.indexOf('No issue was created: HTTP 502: the platform is down');
  const preview = shown.indexOf('Summary calculations');
  assert.deepEqual({ why: why >= 0, todo: shown.includes('Fix what the message says, then try again.'), above: why >= 0 && preview > why, main: mainButtons(app) },
    { why: true, todo: true, above: true, main: ['Create issues'] }, `the screen: ${shown.slice(0, 600)}`);
});

test('#746 a new "Create issues" after a failure clears the message and creates the issues', async () => {
  const app = await createFailedOnce();
  await clickMain(app, 'Create issues');
  await app.settle(30);
  const shown = editorText(app);
  assert.deepEqual({ why: shown.includes('No issue was created'), calls: app.callsTo('createBacklogIssue').length },
    { why: false, calls: 5 }, `the screen: ${shown.slice(0, 600)}`);
});

// ---- 2. the legacy issues_blocked gate (runs started before #746) -------------------------------------------
// the plan approved at its run's edit gate; the run (its workflow from before #746) then stops at issues_blocked.
// `record(app)`: what docs:plan-signoff answers for the run
async function blockedApp({ lang = 'en', record = () => liveRecord() } = {}) {
  const app = await editorApp({
    lang, plan: PLAN_FOUR,
    api: { planSignoff: async (_p, _item, runId) => (runId ? record(app) : null) },
  });
  await open(app, 'plan', [review(), EDIT_GATE]);
  stubConfirm(app, true);
  await clickMain(app, lang === 'en' ? 'Approve the plan' : 'Aprovar o plano');
  await follow(app, [{ ts: at(900), type: 'approval.resolved', approval_id: 'a3', choice: 'accept' }, ISSUES_BLOCKED]);
  return app;
}
const tryAgain = async (app, label = 'Try again') => { await clickButton(app, buttons(app).find((b) => b.text === label)); };

test('#746 #569 a run waiting at issues_blocked shows no "Creating the issues…": the gate says why (gh auth login)', async () => {
  const app = await blockedApp();
  const shown = editorText(app);
  assert.deepEqual({ creating: shown.includes('Creating the issues'), why: shown.includes('gh auth login'), main: mainButtons(app) },
    { creating: false, why: true, main: ['Try again'] }, `the screen: ${shown.slice(0, 600)}`);
});

test('#746 #569 in pt-BR a run waiting at issues_blocked: no "Criando as issues…", the main button "Tentar de novo"', async () => {
  const app = await blockedApp({ lang: 'pt-BR' });
  const shown = editorText(app);
  assert.deepEqual({ creating: shown.includes('Criando as issues'), main: mainButtons(app) }, { creating: false, main: ['Tentar de novo'] }, `a tela: ${shown.slice(0, 600)}`);
});

test('#746 #569 "Try again" at issues_blocked answers the gate a9 yes', async () => {
  const app = await blockedApp();
  await tryAgain(app);
  assert.deepEqual(app.callsTo('resolveApproval').map((args) => [String(args[0]), args[1]]).slice(-1), [['a9', true]]);
});

test('#746 #569 after "Try again" the screen is creating the issues once more', async () => {
  const app = await blockedApp();
  await tryAgain(app);
  const shown = editorText(app);
  assert.equal(shown.includes('Creating the issues'), true, `the screen: ${shown.slice(0, 600)}`);
});

test('#746 #569 after "Try again" the run\'s sign-off record (r1) is polled again', async () => {
  const app = await blockedApp();
  const before = app.callsTo('planSignoff').filter(([, , runId]) => runId === 'r1').length;
  await tryAgain(app);
  const polls = () => app.callsTo('planSignoff').filter(([, , runId]) => runId === 'r1').length;
  await until(app, () => polls() > before);
  const after = polls();
  assert.equal(after > before, true, `docs:plan-signoff for r1: ${before} before, ${after} after`);
});

test('#746 #569 after "Try again", once the record has its result: the done state ("4 issues created", "Put in stage 3 of the Roadmap")', async () => {
  const app = await blockedApp({ record: (a) => (a.ctx.filed ? doneRecord() : liveRecord()) });
  await tryAgain(app);
  app.ctx.filed = true;
  app.ctx.issues = CREATED.map((i) => ({ ...i }));
  await until(app, () => editorText(app).includes('4 issues created') && mainButtons(app).includes('Put in stage 3 of the Roadmap'));
  await app.settle(30);
  const shown = editorText(app);
  assert.deepEqual({ done: shown.includes('4 issues created'), creating: shown.includes('Creating the issues'), main: mainButtons(app) },
    { done: true, creating: false, main: ['Put in stage 3 of the Roadmap'] }, `the screen: ${shown.slice(0, 600)}`);
});
