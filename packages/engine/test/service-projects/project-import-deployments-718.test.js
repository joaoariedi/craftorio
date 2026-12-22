// #718: the import uses its platform CLI boundary to read deployments and preview integrations.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeCase } = require('../fixtures/team-repos');
const { codeReadings } = require('../../service/project-onboarding-readings');
const { readDeployments } = require('../../service/project-import-deployments');

const response = (data) => ({ ok: true, out: JSON.stringify(data) });
const absent = { ok: false, out: 'Not found' };
const github = { repo: 'https://github.com/example/site.git' };

for (const production of [true, false]) {
  test(`#718 ${production ? 'production deploys and preview comments' : 'preview deploys and production checks'} can supply separate evidence`, async () => {
    const calls = [];
    const result = await readDeployments(github, 'main', async (_platform, args) => {
      const route = args.find((a) => a.startsWith('repos/example/site/'));
      calls.push(route);
      if (route?.includes('/deployments?')) return response([{ id: 1, ref: production ? 'main' : 'refs/pull/4/head', environment: production ? 'Production' : 'Preview' }]);
      if (route?.includes('/deployments/1/statuses?')) return response([{ state: 'success' }]);
      if (route?.endsWith('/main/status')) return response({ statuses: [{ state: 'success', creator: { login: 'vercel[bot]' } }] });
      if (route?.includes('/pulls?')) return response([{ number: 4, head: { sha: '123abc123abc' } }]);
      if (route?.includes('/issues/4/comments')) return response([{ body: 'Deploy Preview ready', user: { login: 'netlify[bot]' } }]);
      return absent;
    });
    assert.equal(result.production, 1);
    assert.equal(result.previews, true);
    assert.equal(result.source, production ? 'deployments' : 'checks');
    assert.equal(result.previewSource, production ? 'checks' : 'deployments');
    assert.equal(calls.some((route) => route.includes(production ? '/main/status' : '/pulls?')), false);
  });
}

test('#718 large deployment histories inspect a bounded sample of statuses', async () => {
  let statuses = 0;
  const result = await readDeployments(github, 'main', async (_platform, args) => {
    const route = args.find((a) => a.startsWith('repos/example/site/'));
    if (route?.includes('/deployments?')) {
      const page = Number(route.match(/&page=(\d+)/)[1]);
      return response(Array.from({ length: 100 }, (_, i) => ({ id: (page - 1) * 100 + i + 1, ref: 'main', environment: 'Production' })));
    }
    if (route?.includes('/statuses?')) { statuses++; return response([{ state: 'success' }]); }
    return absent;
  });
  assert.equal(statuses, 100);
  assert.equal(result.production, statuses);
  assert.equal(result.sampled, true);
});

test('#718 the deployment deadline releases the reading with the successes already confirmed', { timeout: 1500 }, async () => {
  const timeouts = [];
  const result = await readDeployments(github, 'main', async (_platform, args, { timeout }) => {
    const route = args.find((a) => a.startsWith('repos/example/site/'));
    if (route?.includes('/deployments?')) return response([
      { id: 1, ref: 'main', environment: 'Production' }, { id: 2, ref: 'main', environment: 'Production' },
    ]);
    if (route?.includes('/statuses?')) timeouts.push(timeout);
    if (route?.includes('/deployments/1/statuses?')) return response([{ state: 'success' }]);
    if (route?.includes('/deployments/2/statuses?')) return new Promise(() => {});
    return absent;
  }, { budgetMs: 80 });
  assert.equal(timeouts.length, 2);
  assert.ok(timeouts.every((value) => value > 0 && value <= 80));
  assert.equal(result.production, 1);
  assert.equal(result.sampled, true);
});

test('#718 pending and failed deployments supply neither publications nor previews', async () => {
  const creator = { login: 'vercel[bot]' };
  const result = await readDeployments(github, 'main', async (_platform, args) => {
    const route = args.find((a) => a.startsWith('repos/example/site/'));
    if (route?.includes('/deployments?')) return response([
      { id: 1, ref: 'main', environment: 'Production', creator },
      { id: 2, ref: 'main', environment: 'Production', creator },
      { id: 3, ref: 'main', environment: 'Production', creator },
      { id: 4, ref: 'refs/pull/4/head', environment: 'Preview', creator },
      { id: 5, ref: 'refs/pull/5/head', environment: 'Preview', creator },
    ]);
    const id = Number(route?.match(/\/deployments\/(\d+)\/statuses/)?.[1]);
    return id ? response([{ state: [null, 'success', 'failure', 'pending', 'error', 'queued'][id] }]) : absent;
  });
  assert.equal(result.production, 1);
  assert.equal(result.previews, false);
});

test('#718 the CI reading records Vercel publications and previews without a CI deploy file', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'import-deployments-718-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const folder = path.join(root, 'repo');
  fs.mkdirSync(folder);
  makeCase('alone', folder, { cfgDir: root });
  const creator = { login: 'vercel[bot]' };
  const calls = [];
  const commit = (i) => i.toString(16).padStart(40, '0');
  const reading = codeReadings({ platformCli: async (_provider, args) => {
    const route = args.find((x) => x.startsWith('repos/example/site/'));
    calls.push(route);
    if (route?.includes('/statuses?')) return response([{ state: 'success' }]);
    if (route?.includes('/commits?')) return response([37, 36, 35].map((i) => ({ sha: commit(i) })));
    if (route?.endsWith('&page=2')) return response([]);
    return response([
      ...Array.from({ length: 37 }, (_, i) => ({ id: i + 1, sha: commit(i + 1), ref: 'main', environment: 'Production', creator })),
      ...Array.from({ length: 63 }, (_, i) => ({ id: i + 38, ref: `refs/pull/${i + 1}/head`, environment: 'Preview', creator })),
    ]);
  } });
  const { facts } = await reading.ci({ folder, project: github });
  const main = facts.find((f) => f.key === 'mainPublishes');
  assert.deepEqual(calls.filter((route) => route.includes('/deployments?')), ['repos/example/site/deployments?per_page=100&page=1', 'repos/example/site/deployments?per_page=100&page=2']);
  assert.equal(main?.value, 'customers');
  assert.deepEqual(main.evidence, { branch: 'main', production: 37, provider: 'Vercel', previews: true, source: 'deployments', cadence: 'per-merge' });
  assert.equal(facts.find((f) => f.key === 'platformCadence')?.value, 'per-merge');
  assert.equal(facts.find((f) => f.key === 'previews')?.value, 'yes');
});

test('#718 GitLab environment metadata identifies production and review deployments', async () => {
  const calls = [];
  const facts = await readDeployments({ repo: 'https://gitlab.com/example/web/site.git' }, 'main', async (id, args) => {
    assert.equal(id, 'gitlab');
    const route = args.find((a) => a.startsWith('projects/example%2Fweb%2Fsite/'));
    calls.push(route);
    if (route?.includes('/deployments?')) return response([{ ref: 'main', environment: { id: 1 } },
      { ref: 'feature/example', environment: { id: 2 } }, { ref: 'staging', environment: { id: 1 } }]);
    if (route?.includes('/environments?')) return response([{ id: 1, name: 'public-site', tier: 'production' }, { id: 2, name: 'review/example', tier: 'development' }]);
    return absent;
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(facts, { production: 1, provider: null, previews: true, source: 'deployments' });
});

for (const evidence of ['check', 'comment']) {
  test(`#718 a Netlify ${evidence} is preview evidence when deployments are empty`, async () => {
    const commit = '123abc123abc';
    const facts = await readDeployments(github, 'main', async (_id, args) => {
      const route = args.find((a) => a.startsWith('repos/example/site/'));
      if (route?.includes('/deployments?')) return response([]);
      if (route?.includes('/pulls?')) return response([{ number: 3, head: { sha: commit } }]);
      if (route?.endsWith('/main/status')) return response({ statuses: [{ state: 'success', creator: { login: 'vercel[bot]' } }] });
      if (route?.endsWith(`/${commit}/check-runs`) && evidence === 'check') return response({ check_runs: [{ conclusion: 'success', app: { slug: 'netlify' } }] });
      if (route?.includes('/issues/3/comments') && evidence === 'comment') return response([{ body: 'Deploy Preview for this change is ready.', user: { login: 'netlify[bot]' } }]);
      return absent;
    });
    assert.deepEqual(facts, { production: 1, provider: 'Vercel', previews: true, source: 'checks' });
  });
}
