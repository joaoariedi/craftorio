// @ts-check
// #290 the push of a separate documents repository after sdlc-record's merge (`type: push_docs`,
// run/machine-steps.js runPushDocsStep), when the project's setting "Commit and push automatically"
// (Project Settings › Documents, docs.push, docs-location.js) is on. The product repository only in Remote
// mode (#358, pushTarget): there the documents have no other way to the repository; in Local mode its main
// keeps its own rule (the owner pushes it).
// - safeContentFindings(repoDir, files) → [{ file, line, rule }]: the content check before anything is
//   published (`files` repository-relative with `/`, `line` 1-based): 'home-folder' (a /home/<user>/ or
//   /Users/<user>/ path), 'windows-user' (<drive>:\Users\<user>\) and 'token' (the token shapes of
//   redact-baseline.js BASELINE, the one list; its `env-pair` left out: documents name variables like
//   `NPM_TOKEN=<yours>` in prose; #1000 so are `link-password` and `password-value`, for examples such as
//   `postgres://user:password@localhost`; its `bearer` only with a digit in the value, not "Bearer authentication").
//   [] for clean files; a file of the working tree that cannot be read is skipped.
// - pushDocs(repoDir, { base, files, push }) → Promise<{ kind: 'push_docs', status, pushed, findings, reason,
//   message }>, never throws, never forces (`git push origin <base>`):
//   push false → 'waiting' (the commit waits for the owner's push); a content finding → 'blocked' (the
//   message names each file:line). The check covers `files` and every file changed by the commits of <base>
//   origin lacks, read from refs/heads/<base> (an unreadable file is a finding), and #796 every line those commits
//   add (a finding gone from the tip still blocks: the message names the commit that added it and says to squash
//   it away by hand, never rewritten here); a non-fast-forward →
//   'rejected', a refusal of the remote ([remote rejected], a hook) → 'rejected' with the remote's words; any
//   other error (no remote, no network, no credentials) → 'failed'; else 'pushed'. The commit always stays in
//   the local base.
//   #358 `update`: the local base first updated on origin/<base> (base-update.js updateBase, a rebase of its own
//   commits, never forced; a conflict → 'rejected', the base as it was).
// - pushTarget({ recorded, inputs, worktree, localMerge, simulated }) → { repo, base, files, remote? } | { skip }: the
//   repository a push_docs step pushes (#303: sdlc-test's stage record, the documents checkout's docs_branch;
//   #358 `remote`: sdlc-record's product repository in Remote mode, pushed with `update` whatever docs_push says).
// #652 commitFindings(repoDir, base, files, ref?), firstLine and refusal are shared with docs-publish.js (each act of
// the Documents screen published at once); #796 describeFindings(findings), the reason's `file:line (rule) added in
// <sha>` list of both callers.
'use strict';

const fs = require('fs');
const path = require('path');
const { BASELINE } = require('./redact-baseline');
const { git } = require('./worktree');
const { updateBase } = require('./base-update'); // #358
const { classifyPushRefusal } = require('./push-refusal'); // #370

const PUSH_TIMEOUT_MS = 120e3;
// the BASELINE patterns a document's prose and examples match without holding a secret
const PROSE_PATTERNS = [
  'bearer',
  'env-pair',
  'link-password',
  'password-value',
];
const RULES = [
  { rule: 'home-folder', re: /(?:^|[^\w.-])\/(?:home|Users)\/[^/\s]+\//g },
  { rule: 'windows-user', re: /\b[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s]+[\\/]/gi },
  ...BASELINE.filter((b) => !PROSE_PATTERNS.includes(b.name)).map((b) => ({ rule: 'token', re: b.re })),
  // BASELINE's bearer with a digit in the value: prose ("Bearer authentication") is no token
  { rule: 'token', re: /\bBearer\s+(?=[^\s"'\\]*\d)[^\s"'\\]{8,}/gi },
];

/** the rules one line breaks, each once @param {string} l */
const lineRules = (l) => [...new Set(RULES.filter(({ re }) => new RegExp(re.source, re.flags.replace('g', '')).test(l)).map((r) => r.rule))];

// the findings of one file's text (an image, with a NUL byte, has no text to check)
function textFindings(file, text) {
  const findings = [];
  if (text.includes('\u0000')) return findings;
  text.split('\n').forEach((l, i) => {
    for (const rule of lineRules(l)) findings.push({ file: String(file), line: i + 1, rule });
  });
  return findings;
}

function safeContentFindings(repoDir, files) {
  const findings = [];
  for (const file of Array.isArray(files) ? files : []) {
    let text;
    try { text = fs.readFileSync(path.join(repoDir, ...String(file).split('/')), 'utf8'); } catch { continue; }
    findings.push(...textFindings(file, text));
  }
  return findings;
}

// The check of what the push publishes: `files` and every file the commits of <base> origin lacks changed
// (all of the base's files without an origin/<base>), read from refs/heads/<base> (the base may not be checked
// out in repoDir, mergeLocally moves it by update-ref). A deleted file publishes nothing; any other file that
// cannot be read is a finding ('unreadable'), never skipped. #652 `ref`: the commit to publish (docs-publish.js'
// acts replayed on origin/<base>), the local base by default.
// #796 The push sends every commit of origin/<base>..<ref>, not only the files at <ref>: a line one of them added
// (against its first parent, so a merge brings only what it adds itself) and a later one removed still reaches the
// remote's history. Each finding of the tip gains `commit` (the first commit that added that line) when the range
// added it; a line the range added that the tip no longer has is a finding of its own, `{ file, line, rule, commit,
// history: true }` (its line number at that commit). A line already on the remote is not added by the range, so not
// flagged again. No origin/<base> known: the whole history of <ref>. One `git log -p` pass, never one per commit.
/** @param {string} repoDir @param {string} base @param {string[]} files @param {string} [ref] */
async function commitFindings(repoDir, base, files, ref = `refs/heads/${base}`) {
  const ahead = await git(['-c', 'core.quotepath=off', 'diff', '--name-only', '--diff-filter=d', `refs/remotes/origin/${base}`, ref, '--'], repoDir)
    .catch(() => git(['ls-tree', '-r', '--name-only', ref], repoDir));
  const all = [...new Set([...(Array.isArray(files) ? files : []).map(String), ...ahead.split('\n').map((l) => l.trim()).filter(Boolean)])];
  const findings = [];
  const texts = new Map(); // `${file}|${rule}|${line's text}` → the tip's finding
  for (const file of all) {
    let text;
    try { text = await git(['show', `${ref}:${file}`], repoDir); } catch (e) {
      if (/does not exist in|exists on disk, but not in/i.test(String(e.message))) continue;
      findings.push({ file, line: 0, rule: 'unreadable' });
      continue;
    }
    const lines = text.split('\n');
    for (const f of textFindings(file, text)) {
      findings.push(f);
      texts.set(`${f.file}|${f.rule}|${lines[f.line - 1].trimEnd()}`, f);
    }
  }
  const added = await addedFindings(repoDir, base, ref);
  if (added === null) return [...findings, { file: `the commits of ${ref} origin lacks`, line: 0, rule: 'unreadable' }];
  for (const a of added) {
    const atTip = texts.get(`${a.file}|${a.rule}|${a.text}`);
    if (atTip) { if (!atTip.commit) atTip.commit = a.commit; continue; }
    findings.push({ file: a.file, line: a.line, rule: a.rule, commit: a.commit, history: true });
  }
  return findings;
}

const LOG_MAX_BUFFER = 256 * 1024 * 1024;

/**
 * the lines the commits of origin/<base>..<ref> add that break a rule, oldest commit first, each line once (its first
 * commit); null when the history cannot be read
 * @param {string} repoDir @param {string} base @param {string} ref
 * @returns {Promise<{ file: string, line: number, rule: string, commit: string, text: string }[]|null>}
 */
async function addedFindings(repoDir, base, ref) {
  const tracking = `refs/remotes/origin/${base}`;
  const known = await git(['rev-parse', '--verify', '--quiet', `${tracking}^{commit}`], repoDir).then(() => true, () => false);
  const range = known ? [`${tracking}..${ref}`] : [ref];
  const out = await git(['-c', 'core.quotepath=off', 'log', '--reverse', '--format=%x01%H', '-p', '--unified=0', '--no-renames',
    '--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '--diff-merges=first-parent', ...range, '--'],
  repoDir, { maxBuffer: LOG_MAX_BUFFER, timeout: PUSH_TIMEOUT_MS }).catch(() => null);
  if (out === null) return null;
  const seen = new Set();
  const found = [];
  for (const a of addedLines(String(out))) {
    for (const rule of lineRules(a.text)) {
      const key = `${a.file}|${rule}|${a.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ ...a, rule });
    }
  }
  return found;
}

/** a path of a diff header, unquoted (git quotes a name with a quote, a backslash or a control character) @param {string} p */
const unquote = (p) => (p.startsWith('"') && p.endsWith('"') ? p.slice(1, -1).replace(/\\(["\\])/g, '$1') : p);

/**
 * the added lines of `git log -p --unified=0 --format=%x01%H`: { commit, file, line (new side, 1-based), text }; a
 * binary file has no hunk, a deleted one no new side
 * @param {string} out
 */
function addedLines(out) {
  const lines = [];
  let commit = '';
  let file = null;
  let at = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of out.split('\n')) {
    const l = raw.replace(/\r$/, '');
    if (l.startsWith('\u0001')) { commit = l.slice(1).trim(); file = null; oldLeft = 0; newLeft = 0; continue; }
    if (oldLeft > 0 || newLeft > 0) {
      if (l.startsWith('+')) { if (file) lines.push({ commit, file, line: at, text: l.slice(1).trimEnd() }); at += 1; newLeft -= 1; }
      else if (l.startsWith('-')) oldLeft -= 1;
      else if (l.startsWith(' ')) { at += 1; oldLeft -= 1; newLeft -= 1; }
      continue;
    }
    if (l.startsWith('diff --git ')) { file = null; continue; }
    if (l.startsWith('+++ ')) { const p = unquote(l.slice(4)); file = p === '/dev/null' ? null : p.replace(/^b\//, ''); continue; }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (hunk) { oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]); at = Number(hunk[2]); newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]); }
  }
  return lines;
}

/** one finding as the reasons name it: `file:line (rule)`, ` added in <short sha>` when a commit sent added it @param {{ file: string, line: number, rule: string, commit?: string }} f */
const findingText = (f) => `${f.line ? `${f.file}:${f.line}` : f.file} (${f.rule})${f.commit ? ` added in ${String(f.commit).slice(0, 7)}` : ''}`;
/** @param {{ file: string, line: number, rule: string, commit?: string }[]} findings */
const describeFindings = (findings) => findings.map(findingText).join(', ');

const firstLine = (s) => String(s || '').split('\n').map((l) => l.trim()).find(Boolean) || '';

// why git refused the push (#370 push-refusal.js, the rule local-push.js uses too): a non-fast-forward (origin
// ahead) apart, the remote's own words (git's `! [remote rejected] … (reason)` line and the remote's `remote:`
// lines, e.g. a pre-receive hook or a protected branch); null when git never reached origin's answer
function refusal(said, base) {
  const why = classifyPushRefusal(said);
  if (why.moved) return `origin/${base} has commits the local ${base} lacks (non-fast-forward); never forced`;
  if (!why.refused) return null;
  return [why.line, ...why.remote].filter(Boolean).join('; ') || 'the remote rejected the push';
}

/** @param {string} repoDir @param {{ base?: string, files?: string[], push?: boolean, update?: boolean }} [opts] */
async function pushDocs(repoDir, { base = '', files = [], push = false, update = false } = {}) {
  const out = (status, message, extra = {}) => ({ kind: 'push_docs', status, pushed: status === 'pushed', findings: [], reason: status === 'pushed' ? '' : message, message, ...extra });
  try {
    if (!push) return out('waiting', `The documents commit is in the local ${base}, waiting for the owner's push (Project Settings › Documents › Commit and push automatically is off).`);
    // #358 Remote mode: the PR merged on origin, so the local base is behind it; its own commits (the documents)
    // go on top of origin/<base> first, never a force push. A conflict leaves the base as it was.
    if (update) {
      const updated = await updateBase({ repo: repoDir, base });
      if (updated.conflict) return out('rejected', `Not pushed: ${updated.error} Push it from the Roadmap once resolved.`, { reason: updated.error });
    }
    const findings = await commitFindings(repoDir, base, files);
    if (findings.length) {
      // #796 never rewritten here (the local base the owner pushes, product work merged in Remote mode): said how
      const how = findings.some((f) => f.commit)
        ? 'remove it in a new commit and squash the commits that held it, then push by hand'
        : 'fix it and push by hand';
      return out('blocked', `Not pushed: the content check found what must not be published in ${describeFindings(findings)}. The commit stays in the local ${base}: ${how}.`, { findings });
    }
    try {
      await git(['push', 'origin', `refs/heads/${base}:refs/heads/${base}`], repoDir, { timeout: PUSH_TIMEOUT_MS, auth: true });
    } catch (e) {
      const said = String(e.message || e);
      const refused = refusal(said, base);
      const why = refused || firstLine(said.replace(/^git push failed:\s*/, '')) || 'git push failed';
      return out(refused ? 'rejected' : 'failed', `Not pushed: ${why}. The commit stays in the local ${base}.`, { reason: why });
    }
    return out('pushed', `Pushed the documents repository's ${base} to origin.`);
  } catch (e) {
    return out('failed', `Not pushed: ${firstLine(e.message)}. The commit stays in the local ${base}.`);
  }
}

// #303 what a push_docs step pushes: { repo, base, files } or { skip: why nothing is pushed }. sdlc-record merged
// its worktree into the documents repository's local base (worktree.repo / .base, after `merge: local`);
// sdlc-test's stage record (recordStage's output carries `status_set`) committed in the documents checkout
// itself, whose `docs_branch` is pushed with the record's files. The product (no docs_repo) only in Remote mode
// (#358: the Code & Build run opened a PR, `pr_url`): its local base, merged into by the record, holds the item's
// documents (the writer's and the record's commits) and nothing else reaches the repository; `remote: true`
// pushes it whatever docs_push says, after updating it on origin/<base>. In Local mode: skip, the owner pushes.
/** @param {{ recorded?: any, inputs?: any, worktree?: any, localMerge?: any, simulated?: boolean }} run */
function pushTarget({ recorded = {}, inputs = {}, worktree = null, localMerge = null, simulated = false }) {
  const docsRepo = String(inputs.docs_repo || '').trim();
  const files = recorded.files || [];
  if (!docsRepo && !String(inputs.pr_url || '').trim()) return { skip: 'Nothing pushed: the documents live in the product repository, whose local base the owner pushes (Local mode).' };
  if (Object.hasOwn(recorded, 'status_set')) {
    if (!docsRepo) return { skip: 'Nothing pushed: a Test stage record in the product repository stays in its local base.' };
    if (!files.length) return { skip: 'Nothing pushed: the run recorded nothing in the documents repository.' };
    return { repo: docsRepo, base: String(inputs.docs_branch || '').trim() || 'main', files };
  }
  if (!localMerge || !worktree?.repo) return { skip: `Nothing pushed: ${simulated ? 'a simulated run merges nothing locally' : 'the run did not merge into the documents repository\'s local base'}.` };
  return docsRepo ? { repo: worktree.repo, base: worktree.base, files } : { repo: worktree.repo, base: worktree.base, files, remote: true };
}

module.exports = {
  commitFindings,
  describeFindings,
  firstLine,
  pushDocs,
  pushTarget,
  refusal,
  safeContentFindings,
};
