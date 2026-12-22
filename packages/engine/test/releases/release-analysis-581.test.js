// #581: what happens on the main branch: publishing a package, a deploy step, pushing an image or copying to a
// server all count as "goes to the clients" (flow per-merge, not manual), each with the file and the line as
// the reason; a schedule and release candidates can both be true.
// Contract assumed (added to analyzeReleaseProcess's { flow, pieces, findings }):
// - publishes: [{ file, line, ... }] what goes to the clients on push to the production branch: file relative to
//   the folder with '/', line 1-based, the line of the step that publishes / deploys / pushes / copies.
// - pieces.schedule: a release job runs on a schedule; pieces.releaseCandidates: the tags hold -rc.N prereleases.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { analyzeReleaseProcess } = require('../../domains/releases/release-analysis');

function folderWith(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ra-581-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const onMain = (...steps) => [
  'name: main',
  'on:',
  '  push:',
  '    branches: [main]',
  'jobs:',
  '  ship:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  ...steps,
].join('\n') + '\n';

const WF = '.github/workflows/main.yml';
const at = (out) => (out.publishes || []).map((p) => `${p.file}:${p.line}`);

test('#581 an image pushed on push to main goes to the clients: per-merge, the docker push line as the reason', async (t) => {
  const dir = folderWith(t, { [WF]: onMain('      - run: docker build -t ghcr.io/acme/app .', '      - run: docker push ghcr.io/acme/app') });
  const out = await analyzeReleaseProcess(dir, { tags: [] });
  assert.equal(out.flow, 'per-merge');
  assert.deepEqual(at(out), [`${WF}:11`]);
});

test('#581 files copied to a server on push to main go to the clients', async (t) => {
  const dir = folderWith(t, { [WF]: onMain('      - run: npm run build', '      - run: rsync -az dist/ deploy@example.com:/srv/app') });
  const out = await analyzeReleaseProcess(dir, { tags: [] });
  assert.equal(out.flow, 'per-merge');
  assert.deepEqual(at(out), [`${WF}:11`]);
});

test('#581 a deploy step on push to main goes to the clients, its line inside the deploy job', async (t) => {
  const text = [
    'name: main',
    'on:',
    '  push:',
    '    branches: [main]',
    'jobs:',
    '  deploy:',
    '    runs-on: ubuntu-latest',
    '    environment: production',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - name: Deploy to production',
    '        run: ./scripts/deploy.sh',
  ].join('\n') + '\n';
  const out = await analyzeReleaseProcess(folderWith(t, { [WF]: text }), { tags: [] });
  assert.equal(out.flow, 'per-merge');
  const found = (out.publishes || []).filter((p) => p.file === WF);
  assert.equal(found.length >= 1, true, `publishes: ${JSON.stringify(at(out))}`);
  assert.equal(found.every((p) => Number.isInteger(p.line) && p.line >= 6 && p.line <= 12), true, `lines: ${JSON.stringify(at(out))}`);
});

test('#581 a package published on push to main stays per-merge and names its line', async (t) => {
  const dir = folderWith(t, { [WF]: onMain('      - run: npm ci', '      - run: npm publish') });
  const out = await analyzeReleaseProcess(dir, { tags: [] });
  assert.equal(out.flow, 'per-merge');
  assert.deepEqual(at(out), [`${WF}:11`]);
});

test('#581 a CI that only builds and tests main publishes nothing: manual, no reason invented', async (t) => {
  const dir = folderWith(t, { [WF]: onMain('      - run: npm test', '      - run: docker build -t app .') });
  const out = await analyzeReleaseProcess(dir, { tags: [] });
  assert.equal(out.flow, 'manual');
  assert.deepEqual(at(out), []);
});

test('#581 a scheduled release with -rc.N tags: both the schedule and the release candidates are true', async (t) => {
  const text = [
    'name: train',
    'on:',
    '  schedule:',
    "    - cron: '0 9 * * 1'",
    'jobs:',
    '  release:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - run: npm publish --tag next',
  ].join('\n') + '\n';
  const out = await analyzeReleaseProcess(folderWith(t, { '.github/workflows/train.yml': text }), { tags: ['v2.0.0-rc.1', 'v2.0.0', 'v2.1.0-rc.1'] });
  assert.equal(out.flow, 'train');
  assert.equal(out.pieces.schedule, true);
  assert.equal(out.pieces.releaseCandidates, true);
});

test('#581 a schedule without candidates: schedule true, release candidates false, flow train', async (t) => {
  const text = [
    'name: train',
    'on:',
    '  schedule:',
    "    - cron: '0 9 * * 1'",
    'jobs:',
    '  release:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: npm publish',
  ].join('\n') + '\n';
  const out = await analyzeReleaseProcess(folderWith(t, { '.github/workflows/train.yml': text }), { tags: ['v1.0.0'] });
  assert.equal(out.flow, 'train');
  assert.equal(out.pieces.schedule, true);
  assert.equal(out.pieces.releaseCandidates, false);
});
