// @ts-check
// #865: a repository the person cannot push to, worked on locally ("Work locally" in the fork offer): the import never
// recommends pushing to the platform and saves push_after_merge=no; with push access, choosing to publish keeps yes.
// The push question's rules (import-rules-data.js) read through ImportRules.recommend / toSettings, as the import's
// screens do (fronts/build/views/projects/project-import-answers.js: canPush from the clone's access.push).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../import-rules');

// a GitHub repository cloned from its address, with tests, whose main publishes nothing by itself: the facts for which
// the push question recommends "yes"
const FACTS = { remote: 'platform', folder: 'none', tests: 'unit', mainPublishes: 'nothing', baseBranch: 'main' };
// the fork offer's "Work locally": the changes stay on this computer (project-import-answers.js decided())
const LOCAL = { source: 'repository', changes: 'local' };

/** the recommended answer of every question, over the given ones @param {any} facts @param {any} given */
function answersOf(facts, given) {
  const recs = rules.recommend(facts, given);
  /** @type {Record<string, any>} */
  const answers = {};
  for (const [id, r] of Object.entries(recs)) if (!r.hidden && rules.known(r.option)) answers[id] = r.option;
  return { recs, answers: { ...answers, ...given } };
}

test('#865 no push access and working locally: push is not recommended and push_after_merge is no', () => {
  const facts = { ...FACTS, canPush: 'no' };
  const { recs, answers } = answersOf(facts, LOCAL);
  assert.notEqual(recs.push.option, 'yes', `recommended push: ${recs.push.option} (${recs.push.reason})`);
  assert.ok((recs.push.unavailable || []).includes('yes'), 'pushing to a repository the person cannot write to is not offered');
  assert.equal(rules.toSettings(answers, facts).push_after_merge, 'no');
  // the screen: one option, saying the merges stay here, never "I push to GitHub"
  const view = rules.view({ ...facts, repo: 'acme/shop', platform: 'GitHub' }, LOCAL, 'en').push;
  assert.deepEqual(view.options.map((o) => o.id), ['no']);
  assert.equal(view.options[0].line, 'Changes are merged here, on this computer.');
  assert.equal(view.recommended.reason, 'Because you cannot push to acme/shop: the ready change stays on your computer.');
});

test('#865 no push access: even a "yes" answer is saved as push_after_merge=no', () => {
  const facts = { ...FACTS, canPush: 'no' };
  const { answers } = answersOf(facts, LOCAL);
  assert.equal(rules.toSettings({ ...answers, push: 'yes' }, facts).push_after_merge, 'no');
});

test('#865 unchanged: push access and the choice to publish keep push_after_merge=yes', () => {
  const facts = { ...FACTS, canPush: 'yes' };
  const { recs, answers } = answersOf(facts, LOCAL);
  assert.equal(recs.push.option, 'yes');
  assert.equal(rules.toSettings({ ...answers, push: 'yes' }, facts).push_after_merge, 'yes');
});
