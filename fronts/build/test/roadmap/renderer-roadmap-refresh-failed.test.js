// #956 an item whose refinement was rejected says how many problems it has and names each one, with the rejected
// proposal closed behind its disclosure. Seam and helpers as renderer-roadmap-files-question-698.test.js
// (backlog-roadmap.js evaluated whole in a vm sandbox, test/roadmap-status-helpers.js).
// Contract: item.issueRefresh = { state, error, proposal?, problems?: [{ rule, path?, section? }], turnError? }.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const H = require('../roadmap-status-helpers');

const LONG = `src/${'deep/'.repeat(30)}report.js`;
const REJECTED = {
  state: 'failed', key: 'k', issueKey: 412, sha: 'a'.repeat(40), error: 'The refinement was rejected, problems: 3.',
  problems: [{ rule: 'protected', section: 'Depends on' }, { rule: 'missing', path: LONG }, { rule: 'new_exists', path: 'src/<b>.js' }],
  proposal: '## Technical part\n\n<img src=x onerror=alert(1)>\n\n- [ ] One',
};
const RULES = ['heading', 'protected', 'stamp', 'tasks', 'no_files', 'new_exists', 'missing'];

const planned = (issueRefresh) => H.item('b', 'planned', 412, 'Make the card greener', { runId: null, runs: [], error: null, issueRefresh });
const rowOf = (R, issueRefresh) => H.itemEl(String(R.html(H.roadmapOf([{ id: 'st1', name: '', note: '', items: [planned(issueRefresh)] }], {}), () => {}, { showAll: true, since: 'total' })), 'b').outer;
const load = () => H.loadRoadmap({ runTitle: (r) => r?.runId || 'workflow' });
const row = (issueRefresh) => rowOf(load().R, issueRefresh);
const byId = (html, id) => H.findAll(html, (e) => e.attrs['data-testid'] === id);
const textOf = (e) => H.decode(e.inner.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

test.afterEach(() => I18n.setLanguage('en'));

test('#956 the item leads with the rejection and its count, then one line per problem with its path and reason', () => {
  const html = row(REJECTED);
  assert.equal(textOf(byId(html, 'rm-refresh-rejected')[0]), 'Refinement rejected: 3 problems');
  const lines = byId(html, 'rm-refresh-problem');
  assert.deepEqual(lines.map(textOf), [
    'Depends on protected section inside the text',
    `${LONG} cited as existing but missing on the base`,
    'src/<b>.js marked (new) but already on the base',
  ]);
  assert.equal(H.decode(lines[1].attrs.title), LONG, 'the whole path on hover');
  assert.deepEqual(lines.map((l) => H.findAll(l.inner, (c) => c.name === 'code').length), [1, 1, 1]);
  assert.equal(textOf(byId(row({ ...REJECTED, problems: [{ rule: 'tasks' }] }), 'rm-refresh-rejected')[0]), 'Refinement rejected: 1 problem');
});

test('#956 the rejected proposal is closed, read-only and escaped, and both buttons stay', () => {
  const html = row(REJECTED);
  const [proposal] = byId(html, 'rm-refresh-proposal');
  assert.equal(proposal.name, 'details');
  assert.equal('open' in proposal.attrs, false);
  assert.match(proposal.inner, /View rejected proposal<\/summary>/);
  assert.match(proposal.inner, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x|<b>\.js/);
  assert.equal(byId(html, 'rm-refresh-retry').length, 1);
  assert.equal(byId(html, 'rm-refresh-as_is').length, 1);
});

test('#956 a proposal someone opened stays open over a redraw, until it is closed', async () => {
  const { R, sandbox } = load();
  const click = (open) => sandbox.window.RoadmapFiles.refreshClick({ ctx: {} }, { dataset: { rmRefresh: 'proposal', item: 'b' }, parentElement: { open } });
  const open = () => 'open' in byId(rowOf(R, REJECTED), 'rm-refresh-proposal')[0].attrs;
  await click(false);
  assert.equal(open(), true);
  await click(true);
  assert.equal(open(), false);
});

test('#956 a correction turn that failed says why, beside the problems', () => {
  const html = row({ ...REJECTED, turnError: 'The base <moved>.' });
  assert.equal(textOf(byId(html, 'rm-refresh-turn-error')[0]), 'The correction did not finish: The base <moved>.');
  assert.equal(byId(html, 'rm-refresh-problem').length, 3);
});

test('#956 a failure without a proposal shows its message as before', () => {
  const html = row({ state: 'failed', key: 'k', issueKey: 412, error: 'The base moved during refinement.' });
  assert.match(html, /The base moved during refinement\./);
  assert.equal(byId(html, 'rm-refresh-rejected').length + byId(html, 'rm-refresh-proposal').length, 0);
  assert.equal(byId(html, 'rm-refresh-retry').length, 1);
});

test('#956 the busy badge says when the refinement is being corrected', () => {
  assert.match(row({ state: 'correcting', key: 'k' }), /<span class="badge">Correcting refinement…<\/span>/);
  assert.match(row({ state: 'refreshing', key: 'k' }), /<span class="badge">Refining issue…<\/span>/);
});

test('#956 pt-BR: the count, every reason, the disclosure and the badge are in Portuguese', () => {
  const english = RULES.map((rule) => I18n.t(`backlog_roadmap.refresh.problem.${rule}`));
  I18n.setLanguage('pt-BR');
  const html = row({ ...REJECTED, problems: RULES.map((rule) => ({ rule })) });
  assert.equal(textOf(byId(html, 'rm-refresh-rejected')[0]), 'Refinamento rejeitado: 7 problemas');
  const lines = byId(html, 'rm-refresh-problem').map(textOf);
  assert.equal(lines.length, RULES.length);
  lines.forEach((line, i) => assert.ok(line && line !== english[i] && !line.includes('backlog_roadmap'), line));
  assert.match(html, /Ver a proposta rejeitada/);
  assert.doesNotMatch(html, /View rejected|Refinement rejected/);
  assert.match(row({ state: 'correcting', key: 'k' }), /Corrigindo o refinamento…/);
});
