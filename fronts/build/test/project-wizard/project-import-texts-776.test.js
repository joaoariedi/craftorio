// #776: the import's texts in pt-BR tell one story in the project's own words. On the whole page
// (project-import-607-page.js: the engine faked at window.api), agreeing with every question:
// - a GitLab project reads "merge request", never "pull request"; a project with no platform has no raw `{platform}`;
// - one "Não" per question (testing on the computer is not a second "No");
// - the production branch that publishes nothing yet says so, in "What I understood" and on its question, never
//   "production" next to "nothing is published"; merges read from the history are not pull requests; the reason of
//   "When to release" never says nothing reaches the customers next to a reading that says each change does;
// - nomes-dificeis (a folder only on this computer, a production branch named `principal`, facts seen at the project's
//   root): "visto em" always names a place, and one file or one command is said in the singular.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./project-import-607-page');

const SLOW = { timeout: 60000 };
const { ALONE, TEAM } = P;
const text = (page) => P.plain(P.root(page));

/**
 * The page in pt-BR on "What I understood"; `adjust(state)` changes the engine's state the page answers (its readings'
 * facts) before the import reads it.
 */
async function understood({ adjust = (s) => s, ...opts }) {
  let page = null;
  const record = { wizard: { step: opts.step || 'understood', picks: {}, finished: false } };
  page = await P.importPage({
    lang: 'pt-BR',
    ...opts,
    wizard: record.wizard,
    api: {
      onboardingStatus: async () => adjust({ ...page.state(), wizard: P.clone(record.wizard) }),
      saveOnboardingWizard: async ({ step, picks }) => { record.wizard = { step, picks: P.clone(picks), finished: false }; return adjust({ ...page.state(), wizard: P.clone(record.wizard) }); },
      ...opts.api,
    },
  });
  await P.open(page);
  return page;
}

/** Each screen's text, from "What I understood" to Activate, agreeing with every question: [screen, text]. */
async function screens(opts) {
  const page = await understood(opts);
  P.onScreen(page, 'understood');
  const seen = [['understood', text(page)]];
  await P.press(page, 'import-confirm');
  while (!P.part(page, 'import-activate')) {
    assert.equal(seen.length < 30, true, `the questions end with Activate (seen: ${seen.map(([s]) => s).join(', ')})`);
    seen.push([P.screen(page), text(page)]);
    await P.press(page, 'question-main');
  }
  seen.push([P.screen(page), text(page)]);
  return seen;
}

const offending = (seen, re) => seen.filter(([, said]) => re.test(said)).map(([at, said]) => `${at}: ${said.match(re)[0]}`);
const on = (seen, id) => seen.find(([at]) => at === id)?.[1] ?? '';

/** The facts of the readings, changed by `fn(fact)` (a fact returned as is stays). */
const withFacts = (fn) => (state) => {
  for (const r of Object.values(state.readings || {})) r.facts = (r.facts || []).map(fn);
  return state;
};

/** Adds facts to a reading done. */
const plus = (reading, facts) => (state) => {
  const r = state.readings[reading] ||= { status: 'done', facts: [] };
  r.facts = [...(r.facts || []), ...P.clone(facts)];
  return state;
};

test('#776 a GitLab project in pt-BR reads "merge request" on every screen, never "pull request"', SLOW, async () => {
  const seen = await screens({ facts: TEAM, project: { repo: 'https://gitlab.com/acme/web-shop.git' } });
  assert.deepEqual(offending(seen, /.{0,60}pull requests?.{0,30}/i), []);
  assert.match(on(seen, 'changes'), /merge request/, on(seen, 'changes'));
});

test('#776 a project with no platform in pt-BR shows no raw {platform} on any screen', SLOW, async () => {
  const seen = await screens({ facts: ALONE, project: { repo: null } });
  assert.deepEqual(offending(seen, /.{0,60}\{platform\}.{0,30}/), []);
  assert.match(on(seen, 'tasks'), /issues do GitHub ou GitLab/, on(seen, 'tasks'));
});

test('#776 a GitHub project keeps its pull requests', SLOW, async () => {
  const seen = await screens({ facts: TEAM });
  assert.match(on(seen, 'changes'), /pull request/, on(seen, 'changes'));
  assert.doesNotMatch(on(seen, 'changes'), /merge request/, on(seen, 'changes'));
});

test('#776 one "Não" per question: a team that works by pull request sees one "No" for a test environment', SLOW, async () => {
  const page = await understood({ facts: TEAM });
  await P.press(page, 'import-confirm');
  for (let i = 0; i < 25 && P.screen(page) !== 'test_environment'; i++) await P.press(page, 'question-main');
  P.onScreen(page, 'test_environment');
  const labels = P.parts(page, 'question-option').map((el) => P.plain(el));
  assert.equal(labels.length > 2, true, labels.join(' | '));
  // a card's text runs its title into what follows ("NãoFoi o que li"): "Não" not followed by a lowercase letter
  assert.deepEqual(labels.filter((l) => /^Não(?![a-zà-ÿ])/.test(l)).length, 1, labels.join(' | '));
  assert.equal(labels.some((l) => /^Testamos no computador/.test(l)), true, labels.join(' | '));
});

// tags publish versions, yet nothing is published from main itself
const TAGGED = { ...ALONE, versions: 'manual', tagPublishes: 'yes', ci: 'release' };

test('#776 one story: the production branch that publishes nothing yet says so, in "What I understood" and on its question', SLOW, async () => {
  const seen = await screens({ facts: TAGGED });
  const said = on(seen, 'understood');
  assert.match(said, /`?main`? é a branch de produção, mas nada é publicado a partir dela ainda/, said);
  assert.doesNotMatch(said, /Nada é publicado a partir de/, said);
  const question = on(seen, 'production_branch');
  assert.match(question, /nada é publicado a partir dela ainda/, question);
  assert.doesNotMatch(question, /como a branch que vai para produção/, question);
});

test('#776 one story: merges read from the history are not pull requests, next to changes that go straight in', SLOW, async () => {
  const seen = await screens({ facts: { ...ALONE, mergeHistory: 'maintainer' } });
  const said = on(seen, 'understood');
  assert.match(said, /As mudanças entram direto/, said);
  assert.match(said, /Uma pessoa faz os merges/, said);
  assert.doesNotMatch(said, /merge dos pull requests/, said);
});

test('#776 one story: "When to release" never says nothing reaches the customers next to a reading that says each change does', SLOW, async () => {
  const seen = await screens({ facts: { ...ALONE, ci: 'release', mainPublishes: 'customers', releaseBranch: 'principal' } });
  const question = on(seen, 'when_release');
  assert.match(question, /Cada mudança em `?principal`? chega aos usuários/, question);
  assert.doesNotMatch(question, /(^|[.!?] )Nada vai para os clientes/, question);
  assert.match(question, /Assim nada vai para os clientes/, question);
});

// nomes-dificeis: a folder only on this computer, its production branch `principal`, facts seen at its root
const DIFICEIS = { ...ALONE, releaseBranch: 'principal', baseBranch: 'principal', ci: 'release', mainPublishes: 'customers', tests: 'unit' };
const AT_ROOT = withFacts((f) => (['ci', 'mainPublishes', 'sensitive', 'history'].includes(f.key) ? { ...f, where: '.' } : f));

test('#776 nomes-dificeis: "visto em" always names a place, never "visto em ."', SLOW, async () => {
  const seen = await screens({ facts: DIFICEIS, project: { repo: null, folder: '/ws/repos/nomes dificeis' }, adjust: AT_ROOT });
  assert.deepEqual(offending(seen, /.{0,40}[Vv]isto em `?\.`?(\s|$).{0,10}/), []);
  assert.match(on(seen, 'understood'), /visto na pasta do projeto/, on(seen, 'understood'));
  assert.deepEqual(offending(seen, /.{0,60}\{platform\}.{0,30}/), []);
});

test('#776 nomes-dificeis: on the reading, a place said in words is its own import-fact-place, never an import-fact-where', SLOW, async () => {
  const page = await understood({ facts: DIFICEIS, project: { repo: null }, adjust: AT_ROOT, step: 'reading' });
  P.onScreen(page, 'reading');
  const ci = page.$('[data-testid="import-fact"][data-key="ci"]');
  assert.equal(!!ci, true, 'the ci fact');
  assert.equal(P.plain(ci.querySelector('[data-testid="import-fact-place"]')), 'visto na pasta do projeto');
  assert.equal(ci.querySelector('[data-testid="import-fact-where"]'), null);
});

test('#776 nomes-dificeis: one command that passes with no test, and one text file read, are said in the singular', SLOW, async () => {
  const adjust = (s) => plus('docs', [{ key: 'docs_read', value: ['LEIA-ME.md'], where: '.', limit: 65536 }])(plus('tests', [{ key: 'tests_pass_empty', value: ['npm test'], where: 'package.json' }])(s));
  const page = await understood({ facts: DIFICEIS, project: { repo: null }, adjust, step: 'reading' });
  P.onScreen(page, 'reading');
  const said = text(page);
  assert.match(said, /Li 1 arquivo de texto do projeto/, said);
  assert.doesNotMatch(said, /Li 1 arquivos/, said);
  assert.match(said, /`?npm test`? passa sem rodar teste algum/, said);
});
