#!/usr/bin/env node
// Publishes a run's UI screenshots on its PR/MR: commits the PNGs to a dedicated branch (one folder
// per PR/MR) and posts one comment with them, original/modified side by side. The working tree, the
// index and the current branch are never touched (git plumbing with an index of its own).
//
//   node publish.js --platform gh|gl --pr-url <PR/MR URL> --dir <run_dir>/evidence
//                   [--remote origin] [--branch pr-screenshots] [--no-comment]
//   node publish.js --cleanup --platform gh|gl --pr-url <PR/MR URL> [--remote origin] [--branch pr-screenshots]
//
// --dir <run_dir>/evidence: its manifest.json (#146), whose final set is published (images marked
// `final`, a `modified` image with its `pair`, paths relative to the run folder). A run recorded
// before #146: --dir <run_dir>/screenshots with screenshots.json ([{ "path", "caption", "before" }],
// paths relative to --dir, or absolute). Folders of PRs/MRs that are no longer open are removed
// from the branch in the same commit. Prints the comment body, then `comment: posted` when posted.
// --cleanup (run by the workflow when the PR/MR merges or closes) only removes that PR/MR's folder
// and those of other PRs/MRs no longer open; it always exits 0.
// publishFiles (a module function, no CLI) stores an issue's images on the same branch (#361).
// #616 the engine reuses finalShots, updateBranch, stageImages and pruneFolders to put a run's evidence in its PR
// body (same branch, same <number>/ folder, folders of PRs no longer open pruned, so --cleanup removes it too).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const MARKER = '<!-- craftorio:screenshots -->';

/** { host, project, number } from a GitHub PR or GitLab MR URL, or throws. */
function parsePrUrl(platform, url) {
  const u = new URL(String(url));
  const re = platform === 'gl' ? /^\/(.+?)\/-\/merge_requests\/(\d+)\/?$/ : /^\/([^/]+\/[^/]+)\/pull\/(\d+)\/?$/;
  const m = re.exec(u.pathname);
  if (!m) throw new Error(`not a ${platform === 'gl' ? 'GitLab merge request' : 'GitHub pull request'} URL: ${url}`);
  return { host: u.host, project: m[1], number: Number(m[2]) };
}

/** URL that renders the file inline in a comment (private repositories included, for members). */
function fileUrl(platform, target, branch, file) {
  const base = `https://${target.host}/${target.project}`;
  return platform === 'gl' ? `${base}/-/raw/${branch}/${file}` : `${base}/blob/${branch}/${file}?raw=true`;
}

const resolver = (dir) => (p) => {
  const file = path.resolve(dir, String(p));
  if (!/\.(png|jpe?g|gif|webp)$/i.test(file)) throw new Error(`not an image: ${p}`);
  if (!fs.existsSync(file)) throw new Error(`missing screenshot: ${p}`);
  return file;
};

// The shots to publish: [{ caption, path, original }] (path: the modified image, or the original
// alone for a screen the change removes). --dir is <run_dir>/evidence with manifest.json (its final
// set; paths relative to the run folder), or a legacy folder with screenshots.json.
// The final set of an evidence manifest (#146) → [{ key, caption, path, original, removed }], each path
// through resolve (the manifest's own, relative to the run folder, by default). Also the engine's #616
// evidence in the PR body (packages/engine/engine/run/pr-evidence.js).
function finalShots(manifest, resolve = (p) => p) {
  const final = (Array.isArray(manifest?.images) ? manifest.images : []).filter((x) => x && x.final);
  const pairedOriginals = new Set(final.filter((x) => x.side === 'modified' && x.pair).map((x) => x.pair));
  // a final original paired with an earlier round's modified (the last round recaptured only the
  // original) is published with that modified; an original without a pair is a removed screen
  return final.filter((x) => x.side === 'modified' || !pairedOriginals.has(x.path)).map((x) => {
    const caption = String(x.caption || x.key || path.basename(x.path));
    const key = String(x.key || x.path);
    if (x.side === 'modified') return { key, caption, path: resolve(x.path), original: x.pair ? resolve(x.pair) : null, removed: false };
    if (x.pair) return { key, caption, path: resolve(x.pair), original: resolve(x.path), removed: false };
    return { key, caption, path: resolve(x.path), original: null, removed: true };
  });
}

function readManifest(dir) {
  const evidence = path.join(dir, 'manifest.json');
  if (fs.existsSync(evidence)) {
    const m = JSON.parse(fs.readFileSync(evidence, 'utf8'));
    const shots = finalShots(m, resolver(path.dirname(path.resolve(dir))));
    if (!shots.length) throw new Error('manifest.json has no final screenshots');
    return shots;
  }
  const list = JSON.parse(fs.readFileSync(path.join(dir, 'screenshots.json'), 'utf8'));
  if (!Array.isArray(list) || !list.length) throw new Error('screenshots.json has no screenshots');
  const resolve = resolver(dir);
  return list.map((s) => ({ caption: String(s.caption || path.basename(s.path)), path: resolve(s.path), original: s.before ? resolve(s.before) : null }));
}

/** The comment body: one section per screenshot, an Original | Modified table for a pair. */
function commentBody(shots, urlOf) {
  const img = (file, alt) => `<img src="${urlOf(file)}" alt="${alt.replace(/"/g, '&quot;').replace(/\|/g, '&#124;')}" width="480">`;
  const parts = [MARKER, '### UI screenshots', ''];
  for (const s of shots) {
    parts.push(`**${s.caption}**${s.removed ? ' (original only: the change removes this screen)' : ''}`, '');
    if (s.original) parts.push('| Original | Modified |', '|---|---|', `| ${img(s.original, `${s.caption} (original)`)} | ${img(s.path, `${s.caption} (modified)`)} |`);
    else parts.push(img(s.path, s.caption));
    parts.push('');
  }
  parts.push('<sub>Captured in simulation by the test step. Stored on the `pr-screenshots` branch; removed once the PR/MR is closed.</sub>');
  return parts.join('\n');
}

// Stable, cache-busting names: <name>-<content hash>.png (a new capture never shows an old image).
function storedName(file) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 8);
  const ext = path.extname(file).toLowerCase();
  return `${path.basename(file, path.extname(file)).replace(/[^\w.-]+/g, '-')}-${hash}${ext}`;
}

/**
 * Stages images under `<folder>/` with their stored names (git: updateBranch's) → Map(file → path in the
 * branch); a file listed twice is stored once. Also the engine's #616 evidence (pr-evidence.js).
 */
function stageImages(git, folder, files) {
  const stored = new Map();
  for (const file of files) {
    if (stored.has(file)) continue;
    const rel = `${folder}/${storedName(file)}`;
    const blob = git(['hash-object', '-w', '--no-filters', '--', file]);
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},${rel}`]);
    stored.set(file, rel);
  }
  return stored;
}

// The command that lists the open PRs/MRs ({ cmd, args }): pruneFolders keeps their folders.
function openListCommand(platform, target) {
  return platform === 'gl'
    ? { cmd: 'glab', args: ['mr', 'list', '--repo', `https://${target.host}/${target.project}`, '--per-page', '100', '--output', 'json'] }
    : { cmd: 'gh', args: ['pr', 'list', '--repo', `${target.host}/${target.project}`, '--state', 'open', '--limit', '1000', '--json', 'number'] };
}

function openNumbers(platform, target, cli) {
  const c = openListCommand(platform, target);
  const out = cli(c.cmd, c.args);
  return new Set(JSON.parse(out || '[]').map((x) => Number(platform === 'gl' ? x.iid : x.number)));
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...opts });
const defaultCli = (cmd, args, input) => run(cmd, args, { input });

/**
 * Rewrites `branch` from its remote head with git plumbing (an index of its own) and pushes it.
 * edit({ git, parent }) stages the change and returns { message, ...extra }, or null for nothing to
 * commit. Returns { commit, ...extra } (commit null when nothing was pushed).
 */
function updateBranch({ cwd, remote, branch, requireBranch = false }, edit) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-screenshots-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
  const git = (args, input) => run('git', args, { cwd, env, input }).trim();
  const hasIdentity = (() => { try { return !!git(['config', 'user.email']); } catch { return false; } })();
  const id = hasIdentity ? [] : ['-c', 'user.name=craftorio', '-c', 'user.email=craftorio@users.noreply.github.com'];
  try {
    for (let attempt = 1; ; attempt++) {
      let parent = null;
      try {
        git(['fetch', '--quiet', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`]);
        parent = git(['rev-parse', '--verify', `refs/remotes/${remote}/${branch}^{commit}`]);
      } catch { /* first publish: the branch does not exist yet */ }
      if (!parent && requireBranch) return { commit: null };
      if (parent) git(['read-tree', parent]);
      else git(['read-tree', '--empty']);
      const change = edit({ git });
      if (!change) return { commit: null };
      const { message, ...extra } = change;
      const tree = git(['write-tree']);
      const commit = git([...id, 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message]);
      try {
        git(['push', '--quiet', remote, `${commit}:refs/heads/${branch}`]);
      } catch (e) {
        if (attempt < 3) continue; // someone else pushed in between: start again from their commit
        throw e;
      }
      return { commit, ...extra };
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Unstages this PR's folder and the folders of PRs/MRs that are no longer open (none of those when
 * the open list can't be read). Returns the removed folder names.
 */
function pruneFolders(git, platform, target, cli) {
  let open = null;
  try { open = openNumbers(platform, target, cli); } catch (e) { process.stderr.write(`could not list open PRs/MRs, only #${target.number} pruned: ${e.message}\n`); }
  const folders = new Set(git(['ls-files']).split('\n').filter(Boolean).map((f) => f.split('/')[0]));
  const removed = [...folders].filter((f) => f === String(target.number) || (open && /^\d+$/.test(f) && !open.has(Number(f))));
  for (const f of removed) git(['rm', '--cached', '-r', '--quiet', '--ignore-unmatch', '--', f]);
  return removed;
}

/**
 * Commits the screenshots to `<branch>:<number>/` and pushes it; returns { body, commit, urls }.
 * cli(cmd, args, input?) runs gh/glab (injectable for tests); comment: false skips the comment.
 */
function publish({ platform, prUrl, dir, cwd = process.cwd(), remote = 'origin', branch = 'pr-screenshots', comment = true, cli = defaultCli }) {
  if (!['gh', 'gl'].includes(platform)) throw new Error('--platform takes gh or gl');
  const target = parsePrUrl(platform, prUrl);
  const shots = readManifest(dir);
  const r = updateBranch({ cwd, remote, branch }, ({ git }) => {
    // this PR's folder is replaced; folders of PRs that are no longer open go away
    pruneFolders(git, platform, target, cli);
    const stored = stageImages(git, String(target.number), shots.flatMap((s) => [s.path, s.original]).filter(Boolean));
    return { message: `Screenshots for #${target.number}`, stored };
  });
  const urls = Object.fromEntries([...r.stored].map(([file, rel]) => [file, fileUrl(platform, target, branch, rel)]));
  const body = commentBody(shots, (file) => urls[file]);
  if (comment) {
    if (platform === 'gl') cli('glab', ['mr', 'note', String(target.number), '--repo', `https://${target.host}/${target.project}`, '-m', body]);
    else cli('gh', ['pr', 'comment', prUrl, '--body-file', '-'], body);
  }
  return { body, commit: r.commit, urls };
}

/**
 * Commits images to `<branch>:<folder>/` and pushes it, with no comment and no pruning (a non-numeric
 * folder is never pruned): an issue's images, e.g. a finding's marked screenshot (#361, findings/<id>).
 * repoUrl: the repository's web URL. Returns { commit, urls } (urls: file → the URL that renders it).
 */
function publishFiles({ platform, repoUrl, folder, files, cwd = process.cwd(), remote = 'origin', branch = 'pr-screenshots' }) {
  if (!['gh', 'gl'].includes(platform)) throw new Error('--platform takes gh or gl');
  const u = new URL(String(repoUrl));
  const target = { host: u.host, project: u.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '') };
  const r = updateBranch({ cwd, remote, branch }, ({ git }) => {
    const abs = files.map((file) => resolver(cwd)(file));
    const staged = stageImages(git, folder, abs);
    const stored = new Map(files.map((file, i) => [file, staged.get(abs[i])]));
    return { message: `Images for ${folder}`, stored };
  });
  return { commit: r.commit, urls: Object.fromEntries([...r.stored].map(([file, rel]) => [file, fileUrl(platform, target, branch, rel)])) };
}

/**
 * Run when a PR/MR merges or closes: removes its folder (and those of other PRs/MRs no longer open)
 * from the branch. No branch or nothing to remove: no commit. Returns { commit, removed }.
 */
function cleanup({ platform, prUrl, cwd = process.cwd(), remote = 'origin', branch = 'pr-screenshots', cli = defaultCli }) {
  if (!['gh', 'gl'].includes(platform)) throw new Error('--platform takes gh or gl');
  const target = parsePrUrl(platform, prUrl);
  let removed = [];
  const r = updateBranch({ cwd, remote, branch, requireBranch: true }, ({ git }) => {
    removed = pruneFolders(git, platform, target, cli);
    return removed.length ? { message: `Remove screenshots of #${removed.join(', #')}` } : null;
  });
  return { commit: r.commit, removed: r.commit ? removed : [] };
}

function parseArgs(argv) {
  const a = { comment: true };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${k} needs a value`); return v; };
    if (k === '--platform') a.platform = next();
    else if (k === '--pr-url') a.prUrl = next();
    else if (k === '--dir') a.dir = next();
    else if (k === '--remote') a.remote = next();
    else if (k === '--branch') a.branch = next();
    else if (k === '--no-comment') a.comment = false;
    else if (k === '--cleanup') a.cleanup = true;
    else throw new Error(`Unknown argument: ${k}`);
  }
  for (const k of ['platform', 'prUrl', ...(a.cleanup ? [] : ['dir'])]) if (!a[k]) throw new Error(`missing --${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`);
  return a;
}

if (require.main === module && process.argv.includes('--cleanup')) {
  // runs as a workflow action right after a merge/close: best effort, never fails the step
  try {
    const r = cleanup(parseArgs(process.argv.slice(2)));
    console.log(r.commit ? `removed: ${r.removed.join(', ')}\ncommit: ${r.commit}` : 'nothing to remove');
  } catch (e) {
    console.log(`cleanup skipped: ${(e.stderr || e.message || String(e)).toString().trim()}`);
  }
} else if (require.main === module) {
  try {
    const r = publish(parseArgs(process.argv.slice(2)));
    console.log(r.body);
    console.log(`commit: ${r.commit}`);
    console.log(process.argv.includes('--no-comment') ? 'comment: skipped' : 'comment: posted');
  } catch (e) {
    console.error(`publish: ${(e.stderr || e.message || String(e)).toString().trim()}`);
    process.exit(1);
  }
}

// finalShots / openListCommand / pruneFolders / stageImages / updateBranch: also the engine's #616 evidence in the
// PR body (packages/engine/engine/run/pr-evidence.js)
module.exports = {
  cleanup,
  commentBody,
  fileUrl,
  finalShots,
  openListCommand,
  parseArgs,
  parsePrUrl,
  pruneFolders,
  publish,
  publishFiles,
  stageImages,
  storedName,
  updateBranch,
};
