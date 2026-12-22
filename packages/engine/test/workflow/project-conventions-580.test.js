// #580: the bundled workflows follow the conventions of the project they run on, never Craftorio's own. Acceptance
// tests, written before the code.
//
// Seam: a bundled workflow loaded with loadWorkflow and its prompts rendered as a run renders them, for a small
// project in a temp folder. The contract: what a prompt says of the project is decided at render time from its
// checkout (`worktree_dir`, the same folder as inputs.repo_path / inputs.project_path here) or from the inputs; a
// project that has none of a convention is never told about it. Also workflowRequirements (the default reviewer's
// CLI) and commitConvention (the commit style of a project that declares none).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
require('../../domains/run').useRunComposition(); // the filters the domains add to the prompts' templates
const { loadWorkflow, render } = require('../../engine/workflow');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const load = (name) => loadWorkflow(path.join(ROOT, 'workflows', `${name}.yaml`));
const skill = (rel) => fs.readFileSync(path.join(ROOT, 'skills', rel), 'utf8').replace(/\r\n/g, '\n');

function project(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conventions-580-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries({ 'README.md': '# Notes\n', ...files })) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
const declares = (language) => ({ '.craftorio/project.yaml': `version: 1\nlanguage: ${language}\n` });

// what a run hands to a template, for the project in `dir`: the workflow's defaults, then the inputs given
function scope(wf, dir, inputs = {}, steps = {}) {
  const defaults = Object.fromEntries(Object.entries(wf.inputs || {}).filter(([, d]) => d?.default !== undefined).map(([k, d]) => [k, d.default]));
  return {
    inputs: { ...defaults, repo_path: dir, project_path: dir, task: 'Add a search box', ...inputs },
    steps, vars: {}, feedback: [], output: {}, run_id: 'r580', run_dir: dir, worktree_dir: dir, commit_prefix: (kind) => kind || 'chore',
  };
}
const promptOf = (wf, id, ctx) => render(String(wf.steps.find((s) => s.id === id).prompt), ctx);
const systemOf = (wf, name, ctx) => render(String(wf.agents[name].system_prompt), ctx);

// ---- Language ------------------------------------------------------------------------------------------

const LANGUAGE_NAME = /\bEnglish\b|Portugu[eê]s|\bpt-BR\b/i;
const reviewPrompt = (dir) => {
  const wf = load('pr-review');
  return promptOf(wf, 'code_review', scope(wf, dir, { pr_url: 'https://github.com/o/r/pull/7', pr_title: 'Busca', pr_body: 'Nova busca.' }));
};

test('#580 a PR review asks for no language when the repository declares none', (t) => {
  assert.doesNotMatch(reviewPrompt(project(t)), LANGUAGE_NAME);
});

test('#580 a PR review asks for Portuguese, not English, when the repository declares pt-BR', (t) => {
  const prompt = reviewPrompt(project(t, declares('pt-BR')));
  assert.match(prompt, /Portugu[eê]s|\bpt-BR\b/i);
  assert.doesNotMatch(prompt, /\bEnglish\b/);
});

test('#580 a PR review still asks for English when the repository declares en', (t) => {
  assert.match(reviewPrompt(project(t, declares('en'))), /\bEnglish\b/);
});

// every text the writer of a document reads: its role, the draft, and the reviewer's request
function documentPrompts(dir) {
  const wf = load('write-doc');
  const ctx = scope(wf, dir, { item: '2026-12-11-search', document: 'intent' }, { scope: { visits: 1, output: { summary: 'A search box.', screenshots: [] } }, review: { visits: 1 } });
  return [systemOf(wf, 'writer', ctx), ...['compete', 'draft', 'review'].map((id) => promptOf(wf, id, ctx))].join('\n');
}

test('#580 write-doc asks for no pt-BR copy of a document in a project written in English only', (t) => {
  assert.doesNotMatch(documentPrompts(project(t, declares('en'))), /Portugu[eê]s|\bpt-BR\b/i);
});

test('#580 write-doc asks for no English document in a project that declares pt-BR', (t) => {
  assert.doesNotMatch(documentPrompts(project(t, declares('pt-BR'))), /\bEnglish\b/);
});

test('#580 write-doc accepts a writer\'s answer without a translation', () => {
  const wf = load('write-doc');
  const required = ['draft', 'edit'].map((id) => [id, (wf.steps.find((s) => s.id === id).output_schema.required || []).includes('translation_text')]);
  assert.deepEqual(required, [['draft', false], ['edit', false]]);
});

test('#580 the document skills ask for no pt-BR translation of their own', () => {
  const asking = ['intent-writing', 'spec-writing', 'plan-writing'].filter((n) => /\bpt-BR\b|Portugu[eê]s/i.test(skill(`${n}/SKILL.md`)));
  assert.deepEqual(asking, []);
});

test('#580 the release notes writer is not asked for a Portuguese translation in a project with one changelog', (t) => {
  const wf = load('release');
  const dir = project(t, { ...declares('en'), 'CHANGELOG.md': '# Changelog\n' });
  assert.doesNotMatch(systemOf(wf, 'notes_writer', scope(wf, dir)), /Portugu[eê]s|\bpt-BR\b/i);
});

// ---- The default reviewer ------------------------------------------------------------------------------
// (which provider a started run gives it: test/service-runs/reviewer-connected-580.test.js)

test('#580 write-doc and retrospective need no Codex by default when Claude Code is the person\'s AI', () => {
  const { workflowRequirements } = require('../../domains/workflow/workflow-requirements');
  const clis = ['write-doc', 'retrospective'].map((n) => [n, workflowRequirements(load(n), {}, { orchestrator: 'claude' }).clis]);
  assert.deepEqual(clis, [['write-doc', ['claude', 'git']], ['retrospective', ['claude', 'git']]]);
});

// ---- Craftorio's commands and paths --------------------------------------------------------------------

const WORKFLOWS = ['chore', 'ci', 'deps', 'feature', 'fix', 'security'];
for (const name of WORKFLOWS) {
  test(`#580 ${name}: the agents of a project without docs/work/ or .changeset/ are never told about them`, (t) => {
    const wf = load(name);
    const ctx = scope(wf, project(t));
    const told = Object.keys(wf.agents).filter((a) => /docs\/work\b|\.changeset\b/.test(systemOf(wf, a, ctx)));
    assert.deepEqual(told, []);
  });
}

const developPrompt = (t, files) => {
  const wf = load('feature');
  const ctx = scope(wf, project(t, files), { screenshots: 'changed', ui_folders: ['web/'] });
  return promptOf(wf, 'develop', ctx);
};
const PAGE = { 'web/index.html': '<!doctype html><h1>Notes</h1>\n' };

test('#580 feature: the developer of a project with no screenshot script is not told to use npm run screenshot', (t) => {
  assert.doesNotMatch(developPrompt(t, { ...PAGE, 'package.json': '{"name":"notes","scripts":{"test":"node --test"}}' }), /npm run screenshot/);
});

test('#580 feature: the developer of a project with a screenshot script is told its command', (t) => {
  assert.match(developPrompt(t, { ...PAGE, 'package.json': '{"name":"notes","scripts":{"screenshot":"node shot.js"}}' }), /npm run screenshot/);
});

// ---- Labels, test ids and commit style -----------------------------------------------------------------

test('#580 the issue workflow creates no type: label in a repository that does not use them', (t) => {
  const wf = load('issue');
  const steps = {
    analyze: { visits: 1, output: { repo: 'o/r', labels_missing: [] } },
    review: { visits: 1, output: { choice: 'create' } },
    write: { visits: 1, output: { issues: [{ title: 'Search', body: 'Add it.', labels: ['bug'] }] } },
  };
  const prompt = promptOf(wf, 'file', scope(wf, project(t), {}, steps));
  assert.doesNotMatch(prompt, /`type:<t>` label is created/);
});

test('#580 the issue creator skills create no type: label on their own', () => {
  const creating = ['issue-creator-gh', 'issue-creator-gl'].filter((n) => /label create\s+(--name\s+)?"?type:|create it without asking|even when missing/.test(skill(`${n}/SKILL.md`)));
  assert.deepEqual(creating, []);
});

// the list items (or paragraphs) of a skill file that name data-testid
const testIdRules = (rel) => skill(rel).split(/\n(?=\s*- |\s*\n)/).filter((b) => b.includes('data-testid')).map((b) => b.replace(/\s+/g, ' ').trim());

test('#580 a missing data-testid is a finding only in a project that already uses test ids', () => {
  const rules = [...testIdRules('code-review/rules/javascript-typescript.md'), ...testIdRules('ui-conventions/SKILL.md')];
  const unconditional = rules.filter((r) => !/\b(when|where|if|only)\b[^.]*\b(project|repository|codebase)\b|\b(project|repository|codebase)\b[^.]*\b(already|uses?|has)\b/i.test(r));
  assert.deepEqual(unconditional, []);
});

// a repository with these commit subjects and no .craftorio/project.yaml
function history(t, subjects) {
  const dir = project(t);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(dir, 'none'), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, env, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  for (const s of subjects) git('commit', '-q', '--allow-empty', '-m', s);
  return dir;
}
const THINGS = ['search', 'login', 'export', 'menu', 'colours', 'cache', 'footer', 'header', 'tags', 'filters', 'dates', 'icons'];

test('#580 a project whose history is not Conventional Commits keeps its own commit style', (t) => {
  const { commitConvention } = require('../../engine/conventional-commits');
  assert.equal(commitConvention(history(t, THINGS.map((x) => `Improve the ${x}`))), 'free');
});

test('#580 a project whose history is Conventional Commits is still asked for them', (t) => {
  const { commitConvention } = require('../../engine/conventional-commits');
  assert.equal(commitConvention(history(t, THINGS.map((x) => `feat(app): improve the ${x}`))), 'conventional');
});

// the feature developer's role, rendered in a checkout with this history
const developerRole = (dir) => {
  const wf = load('feature');
  return systemOf(wf, 'developer', scope(wf, dir, { issue: 'https://github.com/o/r/issues/9' }));
};

test('#580 feature: the developer of a project with a free commit history follows its style, no Conventional prefix', (t) => {
  const role = developerRole(history(t, THINGS.map((x) => `Improve the ${x}`)));
  assert.match(role, /style of the project's recent commits/);
  assert.doesNotMatch(role, /Commit messages: `feature: <imperative subject>/);
});

test('#580 feature: the developer of a project with a Conventional history is given the commit prefix', (t) => {
  const role = developerRole(history(t, THINGS.map((x) => `feat(app): improve the ${x}`)));
  assert.match(role, /Commit messages: `feature: <imperative subject> \(#<n>\)`/);
  assert.doesNotMatch(role, /style of the project's recent commits/);
});
