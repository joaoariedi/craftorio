// #746 epics.createIssue (packages/engine/domains/backlog/epics.js): one issue on the platform under an epic, what
// backlog:create-issue runs for a project with a remote (the Documents screen's "Create issues"). GitHub: the issue,
// then linked as the epic's sub-issue; GitLab (epics by labels): the epic's epic::<slug> label and a "Part of #<epic>"
// line ending its body. A failed link rejects with the issue made (`created`); linkToEpic is the retry's link. The
// CLI is faked (exec): no platform is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const epics = require('../../domains/backlog/epics');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epics-create-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A fake gh / glab: records each call and the body each `issue create` sent (gh's --body-file read at call time,
// glab's --description), answering the new issue's URL
function fakeCli({ url, labels = ['epic', 'plan'] }) {
  const calls = [];
  const bodies = [];
  const exec = async (cli, args) => {
    calls.push([cli, ...args].join(' '));
    if (args[0] === 'label' && args[1] === 'list') return JSON.stringify(labels.map((name) => ({ name })));
    if (args[0] === 'issue' && args[1] === 'create') {
      const file = args.indexOf('--body-file');
      const desc = args.indexOf('--description');
      if (file >= 0) bodies.push(fs.readFileSync(args[file + 1], 'utf8'));
      else if (desc >= 0) bodies.push(String(args[desc + 1]));
      return `${url}\n`;
    }
    if (args.join(' ').includes('--jq .id')) return '555';
    return '';
  };
  return { exec, calls, bodies };
}

const subIssueCalls = (calls) => calls.filter((c) => c.includes('sub_issues') && c.includes('POST'));

test('#746 createIssue on GitHub creates the issue and links it as a sub-issue of the epic', async (t) => {
  const cli = fakeCli({ url: 'https://github.com/o/r/issues/101' });
  const made = await epics.createIssue({ platform: 'github', repo: 'https://github.com/o/r', title: 'Step one', body: 'Do the first step.', labels: ['plan'], parent: 7, dir: tmp(t), exec: cli.exec });
  assert.equal(made.number, 101);
  assert.equal(made.url, 'https://github.com/o/r/issues/101');
  assert.equal(made.title, 'Step one');
  const links = subIssueCalls(cli.calls);
  assert.equal(links.length, 1);
  assert.equal(links[0].includes('issues/7/sub_issues'), true);
  assert.equal(links[0].includes('555'), true); // the new issue's id, read before the link
  assert.equal(cli.bodies.length, 1);
  assert.equal(cli.bodies[0].includes('Do the first step.'), true);
  assert.equal(cli.bodies[0].includes('Part of #7'), false);
});

test('#746 createIssue on GitHub with no parent creates the issue and links nothing', async (t) => {
  const cli = fakeCli({ url: 'https://github.com/o/r/issues/100' });
  const made = await epics.createIssue({ platform: 'github', repo: 'https://github.com/o/r', title: 'The epic', body: 'Epic.', labels: ['epic'], dir: tmp(t), exec: cli.exec });
  assert.equal(made.number, 100);
  assert.equal(subIssueCalls(cli.calls).length, 0);
});

test('#746 createIssue on GitLab ends the body with "Part of #<epic>" and makes no sub-issue call', async (t) => {
  const cli = fakeCli({ url: 'https://gitlab.com/g/r/-/issues/51' });
  const made = await epics.createIssue({ platform: 'gitlab', repo: 'https://gitlab.com/g/r', title: 'Step one', body: 'Do the first step.', labels: ['plan'], parent: 50, dir: tmp(t), exec: cli.exec });
  assert.equal(made.number, 51);
  assert.equal(cli.bodies.length, 1);
  assert.equal(cli.bodies[0].includes('Do the first step.'), true);
  assert.equal(cli.bodies[0].trimEnd().endsWith('Part of #50'), true);
  assert.equal(subIssueCalls(cli.calls).length, 0);
});

// the labels glab's `issue create` was given (`--label a,b`)
const glabLabels = (calls) => {
  const c = calls.find((x) => x.startsWith('glab issue create')) || '';
  return (/ --label (\S+)/.exec(c)?.[1] || '').split(',').filter(Boolean);
};

test('#746 createIssue on GitLab labels the issue epic::<slug> from the epic\'s title (parentTitle)', async (t) => {
  const cli = fakeCli({ url: 'https://gitlab.com/g/r/-/issues/51' });
  await epics.createIssue({ platform: 'gitlab', repo: 'https://gitlab.com/g/r', title: 'Step one', labels: ['plan'], parent: 50, parentTitle: 'Write doc', dir: tmp(t), exec: cli.exec });
  assert.deepEqual(glabLabels(cli.calls), ['plan', 'epic::write-doc']);
});

test('#746 createIssue on GitLab with no parentTitle reads the epic: its own epic:: label wins over its title', async (t) => {
  const cli = fakeCli({ url: 'https://gitlab.com/g/r/-/issues/51' });
  const exec = async (c, args) => (args[0] === 'issue' && args[1] === 'view'
    ? JSON.stringify({ iid: 50, title: 'Write doc', state: 'opened', labels: ['epic', 'epic::docs-flow'], web_url: 'https://gitlab.com/g/r/-/issues/50' })
    : cli.exec(c, args));
  await epics.createIssue({ platform: 'gitlab', repo: 'https://gitlab.com/g/r', title: 'Step one', labels: ['plan'], parent: 50, dir: tmp(t), exec });
  assert.deepEqual(glabLabels(cli.calls), ['plan', 'epic::docs-flow']);
});

test('#746 createIssue on GitLab with no parentTitle and an epic with no epic:: label: the slug of its title', async (t) => {
  const cli = fakeCli({ url: 'https://gitlab.com/g/r/-/issues/51' });
  const exec = async (c, args) => (args[0] === 'issue' && args[1] === 'view'
    ? JSON.stringify({ iid: 50, title: 'Write doc', state: 'opened', labels: ['epic'], web_url: 'https://gitlab.com/g/r/-/issues/50' })
    : cli.exec(c, args));
  await epics.createIssue({ platform: 'gitlab', repo: 'https://gitlab.com/g/r', title: 'Step one', labels: ['plan'], parent: 50, dir: tmp(t), exec });
  assert.deepEqual(glabLabels(cli.calls), ['plan', 'epic::write-doc']);
});

test('#746 createIssue on GitHub: the sub-issue link failing rejects with the issue already made (created)', async (t) => {
  const cli = fakeCli({ url: 'https://github.com/o/r/issues/101' });
  const exec = async (c, args) => {
    if (args.join(' ').includes('sub_issues')) { cli.calls.push([c, ...args].join(' ')); throw new Error('HTTP 502'); }
    return cli.exec(c, args);
  };
  let err = null;
  try { await epics.createIssue({ platform: 'github', repo: 'https://github.com/o/r', title: 'Step one', labels: ['plan'], parent: 7, dir: tmp(t), exec }); } catch (e) { err = e; }
  assert.deepEqual({ failed: !!err, created: err?.created ? { ...err.created } : null }, { failed: true, created: { number: 101, title: 'Step one', url: 'https://github.com/o/r/issues/101' } });
  assert.equal(cli.calls.filter((c) => c.startsWith('gh issue create')).length, 1);
});

test('#746 linkToEpic (the retry) links the existing issue to the epic and files no issue', async () => {
  const cli = fakeCli({ url: 'https://github.com/o/r/issues/999' });
  await epics.linkToEpic({ platform: 'github', repo: 'https://github.com/o/r', number: 101, parent: 7, exec: cli.exec });
  const links = subIssueCalls(cli.calls);
  assert.deepEqual([links.length, links[0]?.includes('issues/7/sub_issues'), cli.calls.some((c) => c.includes('issue create'))], [1, true, false]);
});

test('#746 linkToEpic does nothing on GitLab, with no parent, or for the epic itself', async () => {
  const cli = fakeCli({ url: '' });
  await epics.linkToEpic({ platform: 'gitlab', repo: 'https://gitlab.com/g/r', number: 51, parent: 50, exec: cli.exec });
  await epics.linkToEpic({ platform: 'github', repo: 'https://github.com/o/r', number: 101, parent: null, exec: cli.exec });
  await epics.linkToEpic({ platform: 'github', repo: 'https://github.com/o/r', number: 7, parent: 7, exec: cli.exec });
  assert.deepEqual(cli.calls, []);
});

test('#746 createIssue answers an error when the platform gives no issue back', async (t) => {
  const cli = fakeCli({ url: '' });
  await assert.rejects(epics.createIssue({ platform: 'github', repo: 'https://github.com/o/r', title: 'Step one', dir: tmp(t), exec: cli.exec }));
});

test('#839 a provisional GitLab issue submits its label and keeps the freshness stamp last', async (t) => {
  const cli = fakeCli({ url: 'https://gitlab.com/g/r/-/issues/51', labels: ['plan', 'epic::write-doc'] });
  const footer = 'Refined against the code on 2026-12-13 (main abc1234)';
  await epics.createIssue({
    platform: 'gitlab', repo: 'https://gitlab.com/g/r', title: 'Show the report', parent: 50, parentTitle: 'Write doc',
    body: 'Technical part provisional: refine when #49 lands (it creates the reports API).',
    labels: ['plan', 'refine-on-pull'], dir: tmp(t), exec: cli.exec, footer, requireLabels: true,
  });
  // GitLab creates missing labels as part of issue creation.
  assert.deepEqual(glabLabels(cli.calls), ['plan', 'refine-on-pull', 'epic::write-doc']);
  assert.ok(cli.bodies[0].trimEnd().endsWith(`Part of #50\n\n${footer}`));
});
