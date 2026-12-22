// #720: the project import asks every question, each with its proof; no "All right?" review; "What I understood" in
// plain sentences of the interface's language; a recommendation after a correction says so. Acceptance tests, written
// before the code, on the whole page (project-import-607-page.js: the engine faked at window.api). The contract assumed:
// - data-screen is the question's id (packages/shared/import-rules.js) on each question screen; every question the
//   project has gets one, in the rules' order, the main button (question-main) agreeing with the recommendation;
// - after the last question, the end screen has import-activate and no "All right?" review: no import-summary-line of
//   an answered question, no "All right?" title;
// - the recommended option's reason (question-balloon data-kind="reason") states the reading's proof (the count and
//   the provider of the publications), and the Oracle (api.askOracleQuestion) is sent that proof;
// - a correction in "What I understood" (picks.corrections) makes the reason say it comes from the person's correction;
// - "What I understood" says short sentences grouped in "The project" / "The team", each with a Correct action
//   (import-correct), no raw keys (readme, contributing, aiInstructions) nor English values in pt-BR.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./project-import-607-page');

const SLOW = { timeout: 60000 };
const { ALONE, TEAM } = P;

const RULES = [
  'source', 'tasks', 'changes', 'test_environment', 'delivery', 'production_branch', 'work_branch', 'when_release',
  'promote', 'release_candidate', 'release', 'publisher', 'test_order', 'ask_first', 'push', 'ai_merge',
];

const balloon = (page, kind) => P.parts(page, 'question-balloon').filter((el) => el.getAttribute('data-kind') === kind).map(P.plain).join(' ');
const text = (page) => P.plain(P.root(page));

/** The import opened on "What I understood", then That's right. */
async function start(opts) {
  const page = await P.importPage(opts);
  await P.open(page);
  P.onScreen(page, 'understood');
  await P.press(page, 'import-confirm');
  return page;
}

/** Agrees with every question up to the end (Activate): the screens seen, in order. */
async function walk(page, stopAt = null) {
  const seen = [];
  while (!P.part(page, 'import-activate')) {
    const at = P.screen(page);
    if (at === stopAt) return seen;
    assert.equal(seen.length < 25, true, `the questions end with Activate (seen: ${seen.join(', ')})`);
    assert.equal(!!P.part(page, 'question-main'), true, `a question with its main button on "${at}" (seen: ${seen.join(', ')})`);
    seen.push(at);
    await P.press(page, 'question-main');
  }
  return seen;
}

test('#720 every question the project has gets its own screen, in the rules\' order, none filled in silently', SLOW, async () => {
  const page = await start({ facts: ALONE });
  const seen = await walk(page);
  // one person on GitHub, nothing published, no tests: no folder, test branch, tag publishing, nor sensitive parts
  assert.deepEqual(seen.filter((id) => RULES.includes(id)), [
    'tasks', 'changes', 'test_environment', 'production_branch', 'work_branch', 'when_release', 'release_candidate', 'release',
    'test_order', 'push', 'ai_merge',
  ]);
});

test('#720 "When to release" is asked even when nothing is versioned and main publishes nothing', SLOW, async () => {
  const page = await start({ facts: { ...ALONE, tests: 'unit' } });
  await walk(page, 'test_environment');
  P.onScreen(page, 'test_environment');
  await P.answer(page, 'local');
  const rest = await walk(page);
  assert.equal(rest.includes('when_release'), true, `seen after testing on the computer: ${rest.join(', ')}`);
});

test('#720 no "All right?" review: the end shows only Activate when every question was answered', SLOW, async () => {
  const page = await start({ facts: TEAM });
  await walk(page);
  assert.equal(!!P.part(page, 'import-activate'), true, 'Activate');
  assert.doesNotMatch(text(page), /All right\?/);
  const reviewed = P.parts(page, 'import-summary-line').map((el) => el.getAttribute('data-key')).filter((key) => RULES.includes(key));
  assert.deepEqual(reviewed, [], 'no line repeats an answered question');
});

// a team on GitHub whose main is published by Vercel at each merge, 37 times
const VERCEL = { ...TEAM, mainPublishes: 'customers', versions: 'none', tagPublishes: 'no', platformPublishes: 'yes', platformCadence: 'per-merge' };
const PROOF = { branch: 'main', production: 37, provider: 'Vercel', source: 'deployments' };

/** The page with the publications' proof on the mainPublishes fact the reading gives. */
async function withProof(opts) {
  let page = null;
  const prove = (state) => {
    for (const r of Object.values(state.readings || {})) for (const f of r.facts || []) if (f.key === 'mainPublishes') f.evidence = { ...PROOF };
    return state;
  };
  const record = { wizard: { step: 'understood', picks: {}, finished: false } };
  page = await P.importPage({
    ...opts,
    api: {
      onboardingStatus: async () => prove({ ...page.state(), wizard: P.clone(record.wizard) }),
      saveOnboardingWizard: async ({ step, picks }) => { record.wizard = { step, picks: P.clone(picks), finished: false }; return prove({ ...page.state(), wizard: P.clone(record.wizard) }); },
      ...opts.api,
    },
  });
  await P.open(page);
  P.onScreen(page, 'understood');
  await P.press(page, 'import-confirm');
  return page;
}

test('#720 the recommendation states the reading\'s proof (37 publications by Vercel from main)', SLOW, async () => {
  const page = await withProof({ facts: VERCEL });
  await walk(page, 'when_release');
  P.onScreen(page, 'when_release');
  assert.equal(P.marked(page), 'each');
  const reason = balloon(page, 'reason');
  assert.match(reason, /37/, reason);
  assert.match(reason, /Vercel/, reason);
});

test('#720 the Oracle beside the question is sent the recommendation\'s proof', SLOW, async () => {
  const page = await withProof({ facts: VERCEL });
  await walk(page, 'when_release');
  await P.press(page, 'question-open');
  page.dom.type(P.part(page, 'question-ask-input'), 'Why each change?');
  await P.press(page, 'question-ask-send');
  const sent = JSON.stringify(page.callsTo('askOracleQuestion').map(([o]) => o));
  assert.match(sent, /37/);
  assert.match(sent, /Vercel/);
});

for (const [lang, correction] of [['en', /correct/i], ['pt-BR', /corrig/i]]) {
  test(`#720 a recommendation following a corrected team size says it comes from the correction (${lang})`, SLOW, async () => {
    // the reading saw several people; the person says it is one
    const wizard = { step: 'understood', picks: { corrections: { people: '1' } }, finished: false };
    const page = await start({ facts: { ...TEAM, landing: 'direct' }, wizard, lang });
    await walk(page, 'changes');
    P.onScreen(page, 'changes');
    const reason = balloon(page, 'reason');
    assert.match(reason, correction, reason);
    assert.doesNotMatch(reason, /That is what I read|I saw several people|I only saw you|Só vi você|Vi várias pessoas/, reason);
  });
}

const proofOn = (page) => {
  const el = P.part(page, 'question-proof');
  return el ? { from: el.getAttribute('data-from'), text: P.plain(el) } : null;
};

test('#720 a proof names the project\'s own platform: GitLab on a GitLab project, never GitHub', SLOW, async () => {
  const page = await start({ facts: ALONE, project: { repo: 'https://gitlab.com/acme/web-shop.git' } });
  await walk(page, 'tasks');
  P.onScreen(page, 'tasks');
  const proof = proofOn(page);
  assert.equal(proof === null, false, 'a proof on tasks');
  assert.match(proof.text, /GitLab/, proof.text);
  assert.doesNotMatch(proof.text, /GitHub/, proof.text);
});

test('#720 on a git server with no known platform, no proof shows a placeholder nor "undefined"', SLOW, async () => {
  const page = await start({ facts: ALONE, project: { repo: 'https://git.example.com/acme/web-shop.git' } });
  const proofs = [];
  while (!P.part(page, 'import-activate')) {
    assert.equal(proofs.length < 25, true, 'the questions end with Activate');
    const proof = proofOn(page);
    proofs.push(`${P.screen(page)}: ${proof ? proof.text : '-'}`);
    await P.press(page, 'question-main');
  }
  assert.deepEqual(proofs.filter((p) => /\{platform\}|undefined|null/.test(p)), [], proofs.join('\n'));
});

test('#720 a correction the import does not understand keeps the reading\'s proof', SLOW, async () => {
  const wizard = { step: 'understood', picks: { corrections: { people: 'banana split' } }, finished: false };
  const page = await start({ facts: TEAM, wizard });
  await walk(page, 'changes');
  P.onScreen(page, 'changes');
  const proof = proofOn(page);
  assert.equal(proof === null, false, 'a proof on changes');
  assert.equal(proof.from, 'reading', proof.text);
  assert.doesNotMatch(proof.text, /Your correction|banana/, proof.text);
});

test('#720 a question\'s proof quotes only the correction it reads, not the others', SLOW, async () => {
  const corrections = { people: '1 person only', mainPublishes: 'Nothing' };
  const wizard = { step: 'understood', picks: { corrections }, finished: false };
  const page = await start({ facts: { ...TEAM, landing: 'direct', mainPublishes: 'customers' }, wizard });
  await walk(page, 'changes');
  P.onScreen(page, 'changes');
  const proof = proofOn(page);
  assert.equal(proof === null, false, 'a proof on changes');
  assert.equal(proof.from, 'correction', proof.text);
  assert.match(proof.text, /1 person only/, proof.text);
  assert.doesNotMatch(proof.text, /Nothing/, proof.text);
});

test('#720 the Oracle at the end says questions are left while one was not seen, and that all are answered after it', SLOW, async () => {
  // the questions this project asks, from a first walk that stops before the last one
  const first = await start({ facts: ALONE });
  const seen = await walk(first, 'ai_merge');
  const wizard = { step: 'summary', picks: { seen }, finished: false };
  const page = await P.importPage({ facts: ALONE, wizard });
  await P.open(page);
  P.onScreen(page, 'summary');
  assert.deepEqual(P.parts(page, 'import-unanswered').map((el) => el.getAttribute('data-key')), ['ai_merge']);
  const left = balloon(page, 'reason');
  assert.match(left, /Some questions have no answer yet/, left);
  assert.doesNotMatch(left, /Every question is answered/, left);
  await P.press(page, 'import-unanswered');
  P.onScreen(page, 'ai_merge');
  await P.press(page, 'question-main');
  P.onScreen(page, 'summary');
  assert.equal(P.parts(page, 'import-unanswered').length, 0);
  const done = balloon(page, 'reason');
  assert.match(done, /Every question is answered/, done);
});

test('#720 "What I understood" groups plain sentences in The project and The team, each one correctable', SLOW, async () => {
  const page = await P.importPage({ facts: TEAM });
  await P.open(page);
  P.onScreen(page, 'understood');
  const all = text(page);
  assert.match(all, /The project/);
  assert.match(all, /The team/);
  const lines = P.parts(page, 'import-understood-line');
  assert.equal(lines.length > 0, true);
  assert.deepEqual(lines.filter((el) => P.within(el, 'import-correct').length !== 1).map((el) => el.getAttribute('data-key')), [], 'a Correct on each sentence');
});

test('#720 "What I understood" in pt-BR has no raw keys nor English values', SLOW, async () => {
  const facts = { ...TEAM, readme: 'README.md', contributing: 'CONTRIBUTING.md', aiInstructions: 'AGENTS.md', ci: 'none', mainPublishes: 'nothing', versions: 'none', tagPublishes: 'no' };
  const page = await P.importPage({ facts, lang: 'pt-BR' });
  await P.open(page);
  P.onScreen(page, 'understood');
  const all = text(page);
  // case-sensitive: the file names (README.md, CONTRIBUTING.md) may show; the plain text joins words, hence no \b after
  assert.doesNotMatch(all, /readme|contributing|aiInstructions/, 'raw keys');
  assert.doesNotMatch(all, /(^|\s)(yes|many|one|none|nothing|reviewed|direct|customers|unit)/, 'English values');
  assert.doesNotMatch(all, /History|People|Main publishes|\bCI none\b/, 'English labels');
});
