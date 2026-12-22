// #833 the size labels a plan's issues are filed with (complexity:n, impact:n, area:*, docs-signoff.js "Create
// issues" through backlog:create-issue): epics.createIssue creates each one the repository lacks first, with the look
// issues.js triageLabel gives it (the same as the Product Owner's complexity labels, po-labels.js); a local issue keeps
// them as given, and a second call with the same key answers the issue already there, its labels unchanged.
// The CLI is faked (exec): no platform is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const epics = require('../../domains/backlog/epics');
const { triageLabel } = require('../../domains/backlog/issues');
const localBacklog = require('../../domains/backlog/local-backlog');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-labels-833-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// a fake gh: the repository's labels `labels`, each call recorded
function fakeGh(labels) {
  const calls = [];
  const exec = async (cli, args) => {
    calls.push([cli, ...args]);
    if (args[0] === 'label' && args[1] === 'list') return JSON.stringify(labels.map((name) => ({ name })));
    if (args[0] === 'label' && args[1] === 'create') {
      const colorAt = args.indexOf('--color');
      if (colorAt >= 0 && !/^[a-f0-9]{6}$/i.test(args[colorAt + 1])) throw new Error('HTTP 422: Label.color is invalid');
    }
    if (args[0] === 'issue' && args[1] === 'create') return 'https://github.com/o/r/issues/101\n';
    if (args.join(' ').includes('--jq .id')) return '555';
    return '';
  };
  return { exec, calls };
}

const created = (calls) => calls.filter((c) => c[1] === 'label' && c[2] === 'create').map((c) => [c[3], c[c.indexOf('--color') + 1]]);
const filedLabels = (calls) => {
  const c = calls.find((x) => x[1] === 'issue' && x[2] === 'create') || [];
  return c.flatMap((x, i) => (x === '--label' ? String(c[i + 1]).split(',') : []));
};

test('#833 createIssue creates the missing complexity, impact and area labels with their color, then files the issue with them', async (t) => {
  const gh = fakeGh(['enhancement', 'epic', 'impact:3']);
  await epics.createIssue({ platform: 'github', repo: 'https://github.com/o/r', title: 'Cart: client', labels: ['enhancement', 'complexity:4', 'impact:3', 'area:engine'], parent: 7, dir: tmp(t), exec: gh.exec });
  assert.deepEqual(created(gh.calls), [['complexity:4', 'c5def5'], ['area:engine', 'bfd4f2']]);
  assert.deepEqual(filedLabels(gh.calls).sort(), ['area:engine', 'complexity:4', 'enhancement', 'impact:3']);
});

test('#833 triageLabel: complexity, impact and area get a color and a description; another label its name only', () => {
  assert.deepEqual([triageLabel('complexity:2').color, triageLabel('impact:5').color, triageLabel('area:docs').color, triageLabel('enhancement')],
    ['c5def5', 'fbca04', 'bfd4f2', { name: 'enhancement' }]);
});

test('#833 a local plan issue keeps its size labels; the second "Create issues" (same key) does not relabel it', (t) => {
  const dir = tmp(t);
  const first = localBacklog.createLocalIssue(dir, 'p1', { title: 'Cart: client', labels: ['enhancement', 'complexity:4', 'impact:3'], key: 'cart/2' });
  const again = localBacklog.createLocalIssue(dir, 'p1', { title: 'Cart: client', labels: ['enhancement', 'complexity:2', 'impact:2'], key: 'cart/2' });
  const all = localBacklog.readLocalIssues(dir, 'p1');
  const names = all[0].labels.map((l) => String(l?.name ?? l));
  assert.deepEqual([again.number, all.length, names], [first.number, 1, ['enhancement', 'complexity:4', 'impact:3']]);
});

test('#839 a provisional GitHub issue creates its missing label first', async (t) => {
  const gh = fakeGh([]);
  await epics.createIssue({
    platform: 'github', repo: 'https://github.com/o/r', title: 'Show the report',
    labels: ['refine-on-pull'], dir: tmp(t), exec: gh.exec, requireLabels: true,
  });
  assert.deepEqual(created(gh.calls), [['refine-on-pull', 'fef2c0']]);
  assert.deepEqual(filedLabels(gh.calls), ['refine-on-pull']);
  assert.ok(gh.calls.findIndex((call) => call[1] === 'label' && call[2] === 'create') < gh.calls.findIndex((call) => call[1] === 'issue' && call[2] === 'create'));
});

for (const kind of ['type:feat', 'type:docs']) {
  test(`#839 strict filing creates the missing ${kind} label without an explicit color`, async (t) => {
    const gh = fakeGh(['impact:3']);
    const labels = [kind, 'complexity:2', 'impact:3'];
    const issue = await epics.createIssue({
      platform: 'github', repo: 'https://github.com/o/r', title: 'Show monthly reports', parent: 7,
      labels, dir: tmp(t), exec: gh.exec, requireLabels: true,
    });

    const kindCreate = gh.calls.find((call) => call[1] === 'label' && call[2] === 'create' && call[3] === kind);
    assert.deepEqual(kindCreate, ['gh', 'label', 'create', kind, '--repo', 'o/r', '--force']);
    const sizeCreate = gh.calls.find((call) => call[1] === 'label' && call[2] === 'create' && call[3] === 'complexity:2');
    assert.equal(sizeCreate[sizeCreate.indexOf('--color') + 1], 'c5def5');
    assert.deepEqual(filedLabels(gh.calls), labels);
    assert.equal(issue.number, 101);
    assert.ok(gh.calls.some((call) => call.includes('repos/o/r/issues/7/sub_issues')));
  });
}
