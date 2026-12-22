// #616 acceptance tests (written before the code): the platform adapters' side of the run's evidence in the PR/MR
// body. Where the images live:
// - GitHub has no endpoint to attach an image to a PR: the images go to a branch of their own in the same repository,
//   never merged, and the body links them by commit (`evidenceImageUrl(t, { commit, file })`), a link that shows to
//   a signed-in person on a private repository too (never raw.githubusercontent.com, which needs a token there),
//   GitHub Enterprise included (its own host);
// - GitLab uploads each image to the project (`evidenceUploadCommand(t, { file, form, boundary })`, `glab api` POST
//   projects/<path>/uploads, the company's GitLab through --hostname) and links what the upload answered
//   (`parseEvidenceUpload(out, t)`, null for an answer without a link).
// t is the request's target, as requestBodySaveCommand's: { host, repo }.
const test = require('node:test');
const assert = require('node:assert/strict');

const github = () => require('../platforms/github');
const gitlab = () => require('../platforms/gitlab');

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

test('#616 GitHub links an evidence image by its commit, in the repository, viewable on a private repository', () => {
  const url = github().evidenceImageUrl({ host: 'github.com', repo: 'acme/app' }, { commit: SHA, file: '7/settings-general.modified.png' });
  assert.equal(typeof url, 'string');
  assert.equal(url.startsWith('https://github.com/acme/app/'), true, url);
  assert.equal(url.includes(SHA), true, url);
  assert.equal(url.includes('7/settings-general.modified.png'), true, url);
  assert.equal(url.includes('raw.githubusercontent.com'), false, url);
});

test('#616 GitHub Enterprise links an evidence image on its own host', () => {
  const url = github().evidenceImageUrl({ host: 'ghe.acme.com', repo: 'team/app' }, { commit: SHA, file: '12/a.png' });
  assert.equal(url.startsWith('https://ghe.acme.com/team/app/'), true, url);
  assert.equal(url.includes(SHA), true, url);
});

// the upload endpoint takes a multipart file: the caller writes the multipart/form-data body (`form`) with its
// `boundary`, and the command sends that body (--input) with the matching Content-Type
test('#616 GitLab uploads an evidence image to the project with glab api, as a multipart body', () => {
  const c = gitlab().evidenceUploadCommand({ host: 'gitlab.com', repo: 'acme/app' }, { file: '/run/evidence/x.modified.png', form: '/run/pr/x.modified.png.form', boundary: 'b-616-xyz' });
  assert.equal(c.cli, 'glab');
  assert.equal(c.args[0], 'api');
  assert.equal(c.args.includes(`projects/${encodeURIComponent('acme/app')}/uploads`), true, c.args.join(' '));
  assert.equal(c.args.some((a) => /POST/.test(a)), true, c.args.join(' '));
  const input = c.args.indexOf('--input');
  assert.notEqual(input, -1, c.args.join(' '));
  assert.equal(c.args[input + 1], '/run/pr/x.modified.png.form');
  assert.equal(c.args.some((a) => /^Content-Type: multipart\/form-data; boundary=b-616-xyz$/.test(a)), true, c.args.join(' '));
  assert.equal(c.args.includes('--hostname'), false, 'gitlab.com needs no host');
});

test('#616 a company GitLab uploads to its own host', () => {
  const c = gitlab().evidenceUploadCommand({ host: 'gitlab.acme.com', repo: 'team/app' }, { file: '/run/a.png', form: '/run/pr/a.png.form', boundary: 'b-acme' });
  const at = c.args.indexOf('--hostname');
  assert.notEqual(at, -1, c.args.join(' '));
  assert.equal(c.args[at + 1], 'gitlab.acme.com');
  assert.equal(c.args[c.args.indexOf('--input') + 1], '/run/pr/a.png.form');
  assert.equal(c.args.some((a) => a.endsWith('boundary=b-acme')), true, c.args.join(' '));
});

test('#616 GitLab reads the link of an uploaded image, and nothing from an answer without one', () => {
  const out = JSON.stringify({ alt: 'x', url: '/uploads/0a1b2c/x.modified.png', full_path: '/-/project/42/uploads/0a1b2c/x.modified.png', markdown: '![x](/uploads/0a1b2c/x.modified.png)' });
  const link = gitlab().parseEvidenceUpload(out, { host: 'gitlab.acme.com', repo: 'team/app' });
  assert.equal(typeof link, 'string');
  assert.equal(link.includes('uploads/0a1b2c/x.modified.png'), true, link);
  assert.equal(gitlab().parseEvidenceUpload('{}', { host: 'gitlab.com', repo: 'acme/app' }), null);
  assert.equal(gitlab().parseEvidenceUpload('not json', { host: 'gitlab.com', repo: 'acme/app' }), null);
});

// #938: the link of a mockup at a commit, and a file's link read back
test('#938 a file at a commit: GitHub and GitLab, self-hosted included, the name encoded', () => {
  const pin = { commit: SHA, file: 'intents/x/images/Tela (1) #2.png' };
  const encoded = 'intents/x/images/Tela%20%281%29%20%232.png';
  const links = [
    [github(), { host: 'github.com', path: 'acme/docs' }, `https://github.com/acme/docs/blob/${SHA}/${encoded}?raw=true`],
    [github(), { host: 'ghe.acme.com', path: 'acme/docs' }, `https://ghe.acme.com/acme/docs/blob/${SHA}/${encoded}?raw=true`],
    [gitlab(), { host: 'gitlab.com', path: 'acme/team/docs' }, `https://gitlab.com/acme/team/docs/-/raw/${SHA}/${encoded}`],
    [gitlab(), { host: 'git.acme.com:8443', path: 'acme/docs' }, `https://git.acme.com:8443/acme/docs/-/raw/${SHA}/${encoded}`],
  ];
  for (const [platform, repo, url] of links) {
    assert.equal(platform.pinnedFileUrl(repo, pin), url);
    assert.deepEqual(platform.parseFileUrl(url), { ...repo, ref: SHA, file: encoded });
  }
});

test('#938 a file link of each platform is read only by its own adapter, an issue or a page by none', () => {
  const read = (platform, url) => { const link = platform.parseFileUrl(url); return link && [link.host, link.path, link.ref, link.file]; };
  assert.deepEqual(read(github(), 'https://raw.githubusercontent.com/acme/docs/refs/heads/main/a/b.png'), ['github.com', 'acme/docs', 'main', 'a/b.png']);
  assert.deepEqual(read(github(), 'https://github.com/acme/docs/raw/main/a.png#top'), ['github.com', 'acme/docs', 'main', 'a.png']);
  assert.deepEqual(read(gitlab(), 'https://gitlab.com/acme/docs/-/blob/main/a.png?ref_type=heads'), ['gitlab.com', 'acme/docs', 'main', 'a.png']);
  assert.equal(read(github(), 'https://gitlab.com/acme/docs/-/raw/main/a.png'), null);
  assert.equal(read(gitlab(), 'https://github.com/acme/docs/blob/main/a.png'), null);
  for (const url of ['https://github.com/acme/docs/issues/3', 'https://example.com/a.png', '']) assert.deepEqual([read(github(), url), read(gitlab(), url)], [null, null]);
});

test('#938 an unknown host gets GitLab\'s form, as its raw files do', () => {
  const { pinnedFileUrl } = require('../platforms');
  assert.equal(pinnedFileUrl(null, { host: 'git.acme.com', path: 'a/b' }, { commit: SHA, file: 'x.png' }), `https://git.acme.com/a/b/-/raw/${SHA}/x.png`);
  assert.equal(pinnedFileUrl('github', { host: 'ghe.acme.com', path: 'a/b' }, { commit: SHA, file: 'x.png' }), `https://ghe.acme.com/a/b/blob/${SHA}/x.png?raw=true`);
});
