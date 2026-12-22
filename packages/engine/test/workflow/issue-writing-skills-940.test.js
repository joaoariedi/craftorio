// #940 Every bundled workflow agent that writes issue text loads the same skills: issue-writing (the format) and,
// when it creates issues, issue-triage (the scores). The rule reads each agent's own `skills:` list, so the skills
// an agent writes issues from are visible in its workflow.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadWorkflow } = require('../../engine/workflow');

const WORKFLOWS = path.resolve(__dirname, '..', '..', '..', '..', 'workflows');

// Agents that load issue-creator-<platform> and write no issue text. A new one needs its reason here.
const WRITES_NO_TEXT = {
  'issue.yaml/code_analyzer': 'searches issues, creates none',
  'issue.yaml/issue_filer': 'files the drafts of issue_writer as they are',
  'write-doc.yaml/issue_filer': 'files the text of the accepted plan\'s steps',
};

function missingSkills(id, skills = []) {
  const loads = (name) => skills.some((skill) => skill.startsWith(name));
  const creates = loads('plan-to-issues') || (loads('issue-creator-') && !WRITES_NO_TEXT[id]);
  const needed = creates ? ['issue-writing', 'issue-triage'] : loads('backlog-refresh') ? ['issue-writing'] : [];
  return needed.filter((name) => !skills.includes(name));
}

const agents = fs.readdirSync(WORKFLOWS).filter((file) => file.endsWith('.yaml')).flatMap((file) =>
  Object.entries(loadWorkflow(path.join(WORKFLOWS, file)).agents || {}).map(([name, agent]) => ({ id: `${file}/${name}`, skills: agent.skills })));

test('#940 every workflow agent that writes issues loads issue-writing, and issue-triage when it creates them', () => {
  const missing = agents.map(({ id, skills }) => [id, missingSkills(id, skills)]).filter(([, names]) => names.length);
  assert.deepEqual(missing, []);
});

test('#940 each exception names an agent that still loads issue-creator', () => {
  const filers = agents.filter(({ skills }) => (skills || []).some((skill) => skill.startsWith('issue-creator-'))).map(({ id }) => id);
  assert.deepEqual(Object.keys(WRITES_NO_TEXT).filter((id) => !filers.includes(id)), []);
});

test('#940 the rule names the skills a new agent lacks', () => {
  assert.deepEqual(missingSkills('new.yaml/a', ['plan-to-issues']), ['issue-writing', 'issue-triage']);
  assert.deepEqual(missingSkills('new.yaml/b', ['issue-writing', 'issue-creator-{{ inputs.git_platform }}']), ['issue-triage']);
  assert.deepEqual(missingSkills('new.yaml/c', ['backlog-refresh-gh']), ['issue-writing']);
  assert.deepEqual(missingSkills('new.yaml/d', ['code-review']), []);
});

test('#940 the skills that define an issue require the technical heading the refresh replaces', () => {
  for (const name of ['issue-writing', 'plan-to-issues']) {
    const text = fs.readFileSync(path.join(WORKFLOWS, '..', 'skills', name, 'SKILL.md'), 'utf8');
    assert.ok(text.includes('## Technical part') && text.includes('## Parte técnica'), name);
  }
});

test('external proof in the issue-writing template stays outside the roadmap checklist', () => {
  const { parentTasks } = require('../../domains/po/po-split');
  const skill = fs.readFileSync(path.join(WORKFLOWS, '..', 'skills/issue-writing/SKILL.md'), 'utf8');
  const sample = skill.match(/^## Tasks$[\s\S]*?(?=^## Depends on)/m)?.[0];
  assert.ok(sample);
  const split = sample.indexOf('## External validation');
  assert.ok(split > 0);
  const tasks = parentTasks(sample.slice(0, split));
  assert.ok(tasks.length > 0);
  assert.deepEqual(parentTasks(sample), tasks);
  assert.deepEqual(parentTasks(sample + '\nOwner records live scores before release.\n## Tasks\n- [ ] Keep deterministic coverage.').map(t => t.text).slice(-1), ['Keep deterministic coverage.']);
});
