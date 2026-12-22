// #595: project import, the rules that recommend an option for each question, with their reason
// (packages/shared/import-rules.js, its rules as data next to it).
// Acceptance tests written before the code. The contract they fix:
// - `questions`: [{ id, asked, options? }] in the order they are asked; the settings questions are
//   changes, work_branch, production_branch, push, release, ai_merge, ask_first, plus
//   test_environment (an online project) or delivery ("How do people receive a new version?").
// - `FACTS`: { <fact>: [values] }, the facts the rules read (tests, online, baseBranch, …).
// - `recommend(facts, answers, lang?)` → { <questionId>: { option, reason, hidden, options?, discouraged } };
//   `view(facts, answers, lang?)` the texts of each question and of its options (the catalogs').
// (Rewritten after the approved design arrived: ai_merge has regras.json's three options, what changed says the
// earlier answer that caused it; import-rules-approved-595.test.js compares everything with the design's engine.)
// - `checkAll({ sample })` → { checked, problems }: every combination has one recommendation per
//   question; a sample with the tests, all of them on demand.
// - `whatChanged(facts, before, after, lang?)` → [{ question, before, after, cause, note }].
// - `toSettings(answers)` / `fromSettings(settings)`: the answers as the project's settings and back.
// The module is loaded inside each test: it does not exist before the change.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const load = () => require('../import-rules');

const SETTINGS_QUESTIONS = [
  'ai_merge',
  'ask_first',
  'changes',
  'production_branch',
  'push',
  'release',
  'work_branch',
];

const RELEASE_STYLES = ['milestone', 'per-merge', 'rc-stable', 'train'];

const ids = (rules) => rules.questions.map((q) => q.id);
const optionIds = (q) => (q.options || []).map((o) => (typeof o === 'string' ? o : o.id));

// A small deterministic sample of fact combinations: no facts, each fact alone with each value,
// and a few mixes.
function sampleFacts(rules) {
  const out = [{}];
  const names = Object.keys(rules.FACTS);
  for (const name of names) for (const value of rules.FACTS[name]) out.push({ [name]: value });
  const firsts = {};
  const lasts = {};
  for (const name of names) {
    const values = rules.FACTS[name];
    firsts[name] = values[0];
    lasts[name] = values[values.length - 1];
  }
  out.push(firsts, lasts);
  return out;
}

function assertOneRecommendationEach(rules, facts, answers) {
  const recs = rules.recommend(facts, answers);
  const where = JSON.stringify({ facts, answers });
  for (const q of rules.questions) {
    const rec = recs[q.id];
    assert.equal(rec !== undefined && rec !== null, true, `no recommendation for ${q.id} with ${where}`);
    assert.equal(typeof rec.option, 'string', `${q.id}: one option, a string, with ${where}`);
    assert.notEqual(rec.option, '', `${q.id}: an empty option with ${where}`);
    assert.equal(typeof rec.reason, 'string', `${q.id}: no reason with ${where}`);
    assert.notEqual(rec.reason.trim(), '', `${q.id}: an empty reason with ${where}`);
    assert.equal(typeof rec.hidden, 'boolean', `${q.id}: shown or hidden with ${where}`);
    const declared = optionIds(q);
    if (declared.length) {
      assert.equal(declared.includes(rec.option), true, `${q.id}: ${rec.option} is not one of its options`);
    }
  }
  assert.deepEqual(Object.keys(recs).sort(), ids(rules).slice().sort(), `only the questions, with ${where}`);
  return recs;
}

test('#595 the questions cover every setting of the import, each once', () => {
  const rules = load();
  const all = ids(rules);
  assert.equal(new Set(all).size, all.length, 'a question id appears twice');
  for (const id of SETTINGS_QUESTIONS) assert.equal(all.includes(id), true, `missing question ${id}`);
  assert.equal(all.includes('test_environment'), true);
  assert.equal(all.includes('delivery'), true);
  assert.equal(rules.view({ online: false }, {}, 'en').delivery.title, 'How do people receive a new version?');
  assert.equal(rules.view({ online: false }, {}, 'pt-BR').delivery.title, 'Como as pessoas recebem uma versão nova?');
  assert.deepEqual(optionIds(rules.questions.find((q) => q.id === 'ai_merge')).sort(), ['always', 'ask_when_unsure', 'see_first']);
  assert.deepEqual(optionIds(rules.questions.find((q) => q.id === 'push')).sort(), ['no', 'yes']);
  assert.deepEqual(optionIds(rules.questions.find((q) => q.id === 'release')).sort(), RELEASE_STYLES);
});

test('#595 the facts the rules read are listed with their values', () => {
  const rules = load();
  for (const name of ['online', 'tests']) {
    assert.equal(Array.isArray(rules.FACTS[name]), true, `fact ${name} is not listed`);
    assert.equal(rules.FACTS[name].length >= 2, true, `fact ${name} has fewer than two values`);
  }
  assert.deepEqual(rules.FACTS.online.slice().sort(), [false, true]);
  assert.equal(rules.FACTS.tests.includes('none'), true);
});

test('#595 with no facts at all, every question still gets one recommendation with a reason', () => {
  const rules = load();
  assertOneRecommendationEach(rules, {}, {});
  assertOneRecommendationEach(rules, undefined, undefined);
});

test('#595 every sampled combination of facts and answers gives one recommendation per question', () => {
  const rules = load();
  for (const facts of sampleFacts(rules)) {
    const recs = assertOneRecommendationEach(rules, facts, {});
    const followed = {};
    for (const q of rules.questions) followed[q.id] = recs[q.id].option;
    assertOneRecommendationEach(rules, facts, followed);
    for (const q of rules.questions) {
      for (const option of optionIds(q)) assertOneRecommendationEach(rules, facts, { [q.id]: option });
    }
  }
});

test('#595 the check that goes through the combinations runs on a sample and finds no problem', () => {
  const rules = load();
  const result = rules.checkAll({ sample: 200 });
  assert.equal(result.checked >= 1, true, 'the sample checked nothing');
  assert.equal(result.checked <= 200, true, 'the sample checked more than asked');
  assert.deepEqual(result.problems, []);
});

test('#595 the check goes through every combination on demand', (t) => {
  if (process.env.CRAFTORIO_IMPORT_RULES_ALL !== '1') {
    t.skip('set CRAFTORIO_IMPORT_RULES_ALL=1 to check every combination');
    return;
  }
  const rules = load();
  const result = rules.checkAll();
  assert.equal(result.checked >= 1, true);
  assert.deepEqual(result.problems, []);
});

test('#595 the sample size decides how many combinations the check goes through', () => {
  const rules = load();
  assert.equal(rules.checkAll({ sample: 1 }).checked, 1);
});

test('#595 recommend is pure: same answer twice, inputs untouched, no disk, network or process', () => {
  const forbidden = ['fs', 'net', 'http', 'https', 'child_process', 'dns', 'tls', 'worker_threads'];
  const required = [];
  const original = Module._load;
  Module._load = function (request, ...rest) {
    required.push(String(request).replace(/^node:/, '').split('/')[0]);
    return original.call(this, request, ...rest);
  };
  let first;
  let second;
  try {
    delete require.cache[require.resolve('../import-rules')];
    const rules = load();
    const facts = Object.freeze({ tests: 'none', online: false, baseBranch: 'main' });
    const answers = Object.freeze({ changes: rules.recommend({}, {}).changes.option });
    first = JSON.stringify(rules.recommend(facts, answers));
    second = JSON.stringify(rules.recommend(facts, answers));
    rules.whatChanged(facts, answers, answers);
    rules.toSettings(answers);
  } finally {
    Module._load = original;
  }
  assert.equal(first, second);
  assert.deepEqual(required.filter((r) => forbidden.includes(r)), []);
});

test('#595 recommend, never forbid: every option of a question stays offered, whatever the facts', () => {
  const rules = load();
  for (const facts of sampleFacts(rules)) {
    const recs = rules.recommend(facts, {});
    for (const q of rules.questions) {
      const declared = optionIds(q);
      if (!declared.length) continue;
      const offered = (recs[q.id].options || declared).map((o) => (typeof o === 'string' ? o : o.id));
      assert.deepEqual(offered.slice().sort(), declared.slice().sort(), `${q.id} lost an option with ${JSON.stringify(facts)}`);
    }
  }
});

test('#595 with no tests, merging alone is discouraged with one sentence, never removed', () => {
  const rules = load();
  const recs = rules.recommend({ tests: 'none' }, {});
  const merge = recs.ai_merge;
  assert.equal(merge.option, 'see_first');
  for (const alone of ['ask_when_unsure', 'always']) {
    assert.equal(merge.options.includes(alone), true, 'the AI merging alone was removed for lack of tests');
    assert.equal((merge.unavailable || []).includes(alone), false, 'the AI merging alone was locked for lack of tests');
    const why = merge.discouraged && merge.discouraged[alone];
    assert.equal(typeof why, 'string', 'merging alone with no tests carries no reason');
    assert.notEqual(why.trim(), '');
    assert.equal(/[.!?]\s+\S/.test(why.trim()), false, `more than one sentence: ${why}`);
  }
  assert.equal(rules.view({ tests: 'none' }, {}).ai_merge.options.length, 3);
});

test('#595 with no tests, the person may still choose that the AI merges alone', () => {
  const rules = load();
  const recs = rules.recommend({ tests: 'none' }, { ai_merge: 'always' });
  assert.equal(typeof recs.ai_merge.reason, 'string');
  const settings = rules.toSettings({ ai_merge: 'always' }, { tests: 'none' });
  assert.equal(settings.auto_merge && settings.auto_merge.enabled, true);
  // the setting only has on and off: either "yes" reads back as the recommended one
  assert.equal(rules.fromSettings(settings).ai_merge, 'ask_when_unsure');
});

test('#595 a project that is not online is asked how people receive a new version, not the test environment', () => {
  const rules = load();
  const offline = rules.recommend({ online: false }, {});
  assert.equal(offline.delivery.hidden, false);
  assert.equal(offline.test_environment.hidden, true);
  const online = rules.recommend({ online: true }, {});
  assert.equal(online.test_environment.hidden, false);
  assert.equal(online.delivery.hidden, true);
});

test('#595 what changed: the same answers change nothing', () => {
  const rules = load();
  const facts = { tests: 'unit', online: true };
  const answers = {};
  for (const [id, rec] of Object.entries(rules.recommend(facts, {}))) answers[id] = rec.option;
  assert.deepEqual(rules.whatChanged(facts, answers, { ...answers }), []);
});

test('#595 what changed: an answer lists the later recommendations it changed, with the note that says why', () => {
  const rules = load();
  const order = ids(rules);
  let found = 0;
  for (const facts of sampleFacts(rules)) {
    const base = rules.recommend(facts, {});
    for (const q of rules.questions) {
      for (const option of optionIds(q)) {
        if (option === base[q.id].option) continue;
        const before = { [q.id]: base[q.id].option };
        const after = { [q.id]: option };
        const recBefore = rules.recommend(facts, before);
        const recAfter = rules.recommend(facts, after);
        const changes = rules.whatChanged(facts, before, after);
        for (const c of changes) {
          assert.equal(order.indexOf(c.question) > order.indexOf(q.id), true, `${c.question} is not after ${q.id}`);
          // the answer a rule read: this one, or a later one it changed in turn
          const cause = order.indexOf(c.cause);
          assert.equal(cause >= order.indexOf(q.id) && cause < order.indexOf(c.question), true, `${c.question} changed by ${c.cause}`);
          assert.equal(c.before, recBefore[c.question].option);
          assert.equal(c.after, recAfter[c.question].option);
          assert.notEqual(c.before, c.after);
          assert.match(c.note, /^Changed because now .+\.$/);
        }
        found += changes.length;
      }
    }
  }
  assert.equal(found > 0, true, 'no answer changes any later recommendation');
});

test('#595 the answers become the project settings, and the settings read back as the same answers', () => {
  const rules = load();
  for (const facts of sampleFacts(rules)) {
    const recs = rules.recommend(facts, {});
    for (const q of rules.questions.filter((x) => SETTINGS_QUESTIONS.includes(x.id))) {
      for (const option of optionIds(q).length ? optionIds(q) : [recs[q.id].option]) {
        const answers = {};
        for (const id of SETTINGS_QUESTIONS) answers[id] = recs[id].option;
        answers[q.id] = option;
        const back = rules.fromSettings(rules.toSettings(answers));
        const kept = {};
        for (const id of SETTINGS_QUESTIONS) kept[id] = back[id];
        // auto_merge is on or off: "Sim, sempre" reads back as "Sim, e chama na dúvida" (engine-gaps 2.3)
        const expected = { ...answers, changes: rules.modeOfChanges(answers.changes), ...(answers.ai_merge === 'always' ? { ai_merge: 'ask_when_unsure' } : {}) };
        assert.deepEqual(kept, expected, `${q.id}=${option} did not survive settings`);
      }
    }
  }
});

test('#595 the settings use the project names: branches, push, release, auto merge', () => {
  const rules = load();
  const base = rules.recommend({}, {});
  const answers = {};
  for (const id of SETTINGS_QUESTIONS) answers[id] = base[id].option;
  Object.assign(answers, {
    work_branch: 'develop',
    production_branch: 'main',
    push: 'yes',
    release: 'train',
    ai_merge: 'see_first',
  });
  const settings = rules.toSettings(answers);
  assert.equal(settings.baseBranch, 'develop');
  assert.equal(settings.releaseBranch, 'main');
  assert.equal(settings.push_after_merge, 'yes');
  assert.equal(settings.release, 'train');
  assert.equal(settings.auto_merge && settings.auto_merge.enabled, false);
  assert.equal(['local', 'remote', 'fork'].includes(settings.mode), true, `mode ${settings.mode}`);
});

// The use cases: the facts of a project, the recommendations and the settings they give.
test('#595 use case: a new project with nothing known gets a full set of settings', () => {
  const rules = load();
  const recs = assertOneRecommendationEach(rules, {}, {});
  assert.equal(recs.work_branch.option, 'main');
  const answers = {};
  for (const id of SETTINGS_QUESTIONS) answers[id] = recs[id].option;
  const settings = rules.toSettings(answers);
  assert.equal(settings.baseBranch, 'main');
  assert.equal(RELEASE_STYLES.includes(settings.release), true, `release ${settings.release}`);
  assert.equal(['yes', 'no'].includes(settings.push_after_merge), true);
});

test('#595 use case: an online team with tests, a develop branch and main in production', () => {
  const rules = load();
  const facts = { tests: 'unit', online: true, baseBranch: 'develop', releaseBranch: 'main' };
  const recs = assertOneRecommendationEach(rules, facts, {});
  assert.equal(recs.work_branch.option, 'develop');
  assert.equal(recs.production_branch.option, 'main');
  assert.equal(recs.test_environment.hidden, false);
  assert.equal(recs.delivery.hidden, true);
  const answers = {};
  for (const id of SETTINGS_QUESTIONS) answers[id] = recs[id].option;
  const settings = rules.toSettings(answers);
  assert.equal(settings.baseBranch, 'develop');
  assert.equal(settings.releaseBranch, 'main');
});

test('#595 use case: a library with no tests, one branch, published to a store', () => {
  const rules = load();
  const facts = { tests: 'none', online: false, baseBranch: 'main' };
  const recs = assertOneRecommendationEach(rules, facts, {});
  assert.equal(recs.work_branch.option, 'main');
  assert.equal(recs.production_branch.option, 'main');
  assert.equal(recs.ai_merge.option, 'see_first');
  assert.equal(recs.delivery.hidden, false);
  assert.equal(recs.test_environment.hidden, true);
  const answers = {};
  for (const id of SETTINGS_QUESTIONS) answers[id] = recs[id].option;
  const settings = rules.toSettings(answers);
  assert.equal(settings.auto_merge && settings.auto_merge.enabled, false);
});
