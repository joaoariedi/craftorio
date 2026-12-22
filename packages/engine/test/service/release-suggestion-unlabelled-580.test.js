// #580: in a repository without `type:` labels the release suggestion's issue is filed without type:ci. After a sync
// it is still recognised by its title: releases:analysis marks the finding filed and a second Apply files nothing.
// The e2e step's selection command passes `--` only to a package script (#580: `npx playwright test -- --grep`
// would make --grep a file filter).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fixture } = require('../worktree-helpers');
const { makeService } = require('./helpers');
const { loadWorkflow, render } = require('../../engine/workflow');

const ROOT = path.join(__dirname, '..', '..', '..', '..');

async function project(t) {
  const f = fixture(t, 'canonical');
  if (!f) return null;
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const p = await api['projects:create']({ name: 'untyped', folder: f.repo });
  const file = path.join(ws.projects, `${p.id}.json`);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), repo: 'https://github.com/o/untyped', platform: 'github' }));
  return { ws, api, id: p.id };
}

test('#580 an unlabelled release suggestion issue, after a sync, is the one already filed: no second issue', async (t) => {
  const s = await project(t);
  if (!s) return t.skip('no canonical path spelling on this machine');
  const fresh = await s.api['releases:analysis']({ projectId: s.id });
  const finding = fresh.findings.find((f) => f.id === 'no-tag-build');
  assert.ok(finding, JSON.stringify(fresh.findings.map((f) => f.id)));
  fs.mkdirSync(s.ws.backlog, { recursive: true });
  const synced = { number: 7, title: finding.suggestion.title, state: 'OPEN', labels: [], url: 'https://github.com/o/untyped/issues/7' };
  fs.writeFileSync(path.join(s.ws.backlog, `${s.id}.json`), JSON.stringify({ repo: 'https://github.com/o/untyped', platform: 'github', syncedAt: '2026-12-11T00:00:00.000Z', issues: [synced] }));
  const again = await s.api['releases:analysis']({ projectId: s.id });
  assert.equal(again.findings.find((f) => f.id === 'no-tag-build').filed?.number, 7);
  const { issue } = await s.api['releases:apply-suggestion']({ projectId: s.id, finding: 'no-tag-build' });
  assert.equal(issue.number, 7);
  assert.equal((await s.api['backlog:get']({ projectId: s.id })).issues.length, 1, 'no duplicate filed');
});

const e2eCommand = (inputs, workflow = 'feature') => {
  const step = loadWorkflow(path.join(ROOT, `workflows/${workflow}.yaml`)).steps.find((x) => x.id === 'e2e');
  return render(String(step.command), { inputs: { issue: 'https://github.com/o/r/issues/83', e2e_tests: 'write_and_run', ...inputs } });
};

test('#580 the e2e selection of a framework command passes --grep without `--` and without --changed', () => {
  for (const selection of ['smoke', 'changed']) {
    const command = e2eCommand({ e2e_command: 'npx playwright test', e2e_selection: selection });
    assert.match(command, /^npx playwright test --grep "@issue-83\(\?!\[0-9\]\)\|@smoke"$/, command);
  }
});

test('#580 the e2e selection of a package script keeps `--` and --changed', () => {
  assert.equal(e2eCommand({ e2e_selection: 'changed', base_branch: 'main' }), 'npm run test:e2e -- --changed "main" --grep "@issue-83(?![0-9])|@smoke"');
  assert.equal(e2eCommand({ e2e_command: 'npm run e2e', e2e_selection: 'smoke' }), 'npm run e2e -- --grep "@issue-83(?![0-9])|@smoke"');
  assert.equal(e2eCommand({ e2e_command: 'npx playwright test', e2e_selection: 'full' }), 'npx playwright test');
});

// fragments/dev-pipeline.yaml's e2e step, shared by the workflows that change code other than feature
for (const workflow of ['fix', 'chore']) {
  test(`#580 ${workflow}: the e2e selection of a framework command passes --grep without \`--\` and without --changed`, () => {
    for (const selection of ['smoke', 'changed']) {
      const command = e2eCommand({ e2e_command: 'npx playwright test', e2e_selection: selection }, workflow);
      assert.match(command, /^npx playwright test --grep "@issue-83\(\?!\[0-9\]\)\|@smoke"$/, command);
    }
  });

  test(`#580 ${workflow}: the e2e selection of a package script keeps \`--\` and --changed`, () => {
    assert.equal(e2eCommand({ e2e_selection: 'changed', base_branch: 'main' }, workflow), 'npm run test:e2e -- --changed "main" --grep "@issue-83(?![0-9])|@smoke"');
  });
}
