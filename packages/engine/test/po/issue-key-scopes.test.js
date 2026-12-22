// #1047 what the issue-writing skill teaches about the keys of a translation catalog, against the real reader
// (engine/expected-files.js) and the real scheduler (roadmap.js advance, roadmap-schedule.js rebuildOrder): the skill's
// marked examples, the catalog lines of #922 and #983, and the keys a refinement returns. Calls no model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compareEdits } = require('../../engine/edit-scopes');
const { declaredEdits, declaredKeys } = require('../../engine/expected-files');
const { refreshIssue } = require('../../domains/po/issue-refresh');
const { advance } = require('../../domains/roadmap/roadmap');
const { rebuildOrder } = require('../../domains/roadmap/roadmap-schedule');

const SKILL = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'skills', 'issue-writing', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
const [EN, PT] = ['locales/en.json', 'locales/pt-BR.json'];
const section = (lines) => `## Expected files\n\n${lines}\n`;

// ---- the scheduler
const item = (id, number, body) => ({ id, workflow: 'feature.yaml', inputs: {}, mock: false, number, status: 'planned', runId: null, runs: [], error: null, body });
const plan = (first, second) => ({ state: 'running', simulated: false, error: null, pausedBy: null, scope: null, updatedAt: null,
  stages: [{ id: 's1', name: '', note: '', items: [item('first', 1, first), item('second', 2, second)] }] });

/** Whether the second issue starts beside the first one, and each shared catalog's reason. */
function together(first, second) {
  const step = advance(plan(first, second), { runOf: () => null });
  const started = step.start.map((i) => i.id);
  assert.equal(started[0], 'first');
  const { waitFiles } = step.roadmap.stages[0].items[1];
  const reasons = Object.fromEntries(declaredEdits(first).map((edit) => [edit.path, compareEdits([edit], declaredEdits(second).filter((e) => e.path === edit.path)).reason]));
  // the dispatch and the stored order say the same as the comparator
  const held = Object.entries(reasons).filter(([, reason]) => reason !== 'keys_disjoint');
  assert.deepEqual((waitFiles?.files || []).map((f) => [f.path, f.why]), held);
  const [wait] = rebuildOrder(plan(first, second)).waits;
  assert.deepEqual(wait ? wait.overlaps.map((o) => [o.path, o.reason]) : [], held.length ? Object.entries(reasons) : []);
  return { starts: started.includes('second'), reasons };
}

// ---- the skill's examples
const BLOCK = /<!-- key examples: start -->\n```\n([\s\S]*?)\n```\n<!-- key examples: end -->/;
/** The first issue's lines, and each second issue's with the reason and the outcome the skill states. */
function examplesOf(skill) {
  const [first = '', ...others] = (BLOCK.exec(skill)?.[1] || '').trim().split(/\n{2,}/);
  assert.match(first, /^first\n- /, 'the marked block of key examples, starting with the first issue');
  assert.ok(others.length, 'the block has examples');
  const examples = others.map((text) => {
    const [, lines, reason, outcome] = /^(- [\s\S]+)\n=> (\w+): (starts|waits)$/.exec(text) || [];
    assert.ok(lines, `an example says its result:\n${text}`);
    return { lines, reason, outcome };
  });
  return { first: first.replace(/^first\n/, ''), examples };
}
// the same lines with the two languages exchanged: no rule depends on which catalog is first
const swapped = (lines) => lines.replaceAll(EN, '<en>').replaceAll(PT, EN).replaceAll('<en>', PT);

function check({ first, examples }) {
  for (const { lines, reason, outcome } of examples) {
    for (const side of [(x) => x, swapped]) {
      const { starts, reasons } = together(section(side(first)), section(side(lines)));
      const holding = [...new Set(Object.values(reasons).filter((r) => r !== 'keys_disjoint'))];
      assert.deepEqual([Object.keys(reasons).sort(), holding.length ? holding : ['keys_disjoint'], starts ? 'starts' : 'waits'], [[EN, PT], [reason], outcome], side(lines));
    }
  }
}

test('#1047 each key example of the issue-writing skill gets the result it states, in both languages', () => {
  const found = examplesOf(SKILL);
  check(found);
  assert.deepEqual([...new Set(found.examples.map((e) => e.reason))].sort(), ['keys_disjoint', 'keys_missing', 'keys_overlap']);
  const perLanguage = found.examples.filter((e) => e.lines.includes('\n')).map((e) => e.reason).sort();
  assert.deepEqual(perLanguage, ['keys_missing', 'keys_overlap'], 'disjoint in one language, held by the other');
});

test('#1047 a missing or empty block of key examples, or a wrong result, is an error', () => {
  const block = BLOCK.exec(SKILL)[0];
  const { first, examples } = examplesOf(SKILL);
  for (const broken of ['', block.replace(/```\n[\s\S]*\n```/, '```\n\n```'), block.replace(/\n\n[\s\S]*\n```/, '\n```')]) {
    assert.throws(() => examplesOf(SKILL.replace(block, broken)), assert.AssertionError);
  }
  for (const e of examples) {
    const wrong = e.reason === 'keys_missing' ? 'keys_overlap' : 'keys_missing';
    assert.throws(() => check({ first, examples: [{ ...e, reason: wrong }] }), assert.AssertionError);
    assert.throws(() => check({ first, examples: [{ ...e, outcome: e.outcome === 'waits' ? 'starts' : 'waits' }] }), assert.AssertionError);
  }
});

// ---- the real case: the catalog lines of the two issues, copied on 2026-12-17
const REAL = ['packages/shared/i18n/en.json', 'packages/shared/i18n/pt-BR.json'];
const USAGE_KEYS = [
  'toggle', 'window', 'weekly', 'span', 'span_unknown', 'percent_unknown', 'outdated', 'total', 'total_at_least',
  'total_unknown', 'models', 'none', 'own_use', 'since', 'zone',
].map((name) => `settings.accounts_v2.usage.${name}`);
const ISSUE_922 = section(`- \`${REAL[0]}\`, \`${REAL[1]}\`: keys ${USAGE_KEYS.map((key) => `\`${key}\``).join(', ')}`);
const ISSUE_983 = section(REAL.map((file) => `- \`${file}\`: the new text`).join('\n'));

test('#1047 #922 waits for #983, which declares no keys; with a key of its own on #983 both may run', () => {
  assert.equal(USAGE_KEYS.length, 15);
  assert.deepEqual([...declaredKeys(ISSUE_922)], REAL.map((file) => [file, USAGE_KEYS]));
  assert.deepEqual([...declaredKeys(ISSUE_983)], REAL.map((file) => [file, null]));
  assert.deepEqual(together(ISSUE_983, ISSUE_922), { starts: false, reasons: Object.fromEntries(REAL.map((file) => [file, 'keys_missing'])) });
  // an illustration: #983 never decided this key
  const declared = ISSUE_983.replaceAll('the new text', 'keys `settings.retrospective_note`');
  assert.deepEqual(together(declared, ISSUE_922), { starts: true, reasons: Object.fromEntries(REAL.map((file) => [file, 'keys_disjoint'])) });
});

// ---- the refinement
const keysLine = (keys) => `- \`${EN}\`, \`${PT}\`${keys ? `: keys ${keys.map((key) => `\`${key}\``).join(', ')}` : ': the texts'}`;
const technical = (keys, file = 'src/report.js') => `## Technical part\n\nShow the report.\n\n${section(`- \`${file}\`: the screen\n${keysLine(keys)}`)}\n## Tasks\n\n- [ ] Show the report.`;
const OLD = ['report.title', 'report.empty'];
const refresh = (ask, keys = OLD) => refreshIssue({
  issue: { number: 7, title: 'Show the report', labels: ['refine-on-pull'], body: `## Product\n\nReaders open a report.\n\n${technical(keys)}` },
  tree: new Set(['src/report.js', EN, PT]), base: 'main', sha: '0123456789abcdef0123456789abcdef01234567', ask,
});
const catalogKeys = (body) => [EN, PT].map((file) => declaredKeys(body).get(file));

for (const [what, before, after] of [
  ['kept', OLD, OLD],
  ['added', OLD, [...OLD, 'report.filter']],
  ['removed', OLD, ['report.title']],
  ['left undecided', OLD, null],
  ['declared for the first time', null, OLD],
]) {
  test(`#1047 a refinement on pull files exactly the keys of its answer: ${what}`, async () => {
    const result = await refresh(async ({ issue }) => {
      assert.deepEqual(catalogKeys(issue.body), [before, before], 'the writer reads the keys declared before');
      return { technical: technical(after) };
    }, before);
    assert.equal(result.state, 'updated', result.error);
    assert.deepEqual(catalogKeys(result.issue.body), [after, after]);
  });
}

test('#1047 the keys of a rejected refinement survive its correction', async () => {
  const keys = ['report.title', 'report.filter'];
  const asked = [];
  const result = await refresh(async ({ correction }) => {
    asked.push(correction?.problems);
    return { technical: correction ? correction.proposal.replace('src/gone.js', 'src/report.js') : technical(keys, 'src/gone.js') };
  });
  assert.deepEqual(asked, [undefined, [{ rule: 'missing', path: 'src/gone.js' }]]);
  assert.equal(result.state, 'updated', result.error);
  assert.deepEqual(catalogKeys(result.issue.body), [keys, keys]);
});
