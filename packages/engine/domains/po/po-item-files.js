// @ts-check
// #698 "Which files will this change?": the Product Owner's one question about a planned roadmap item whose issues name
// no path at all (no `## Expected files`, no path on the base anywhere in their text). One read-only Claude Code turn
// in the project's folder (FILES_SCHEMA): a guess from a quick look at the code, recorded with the Product Owner's
// usage and refused past its budget (product-owner.js recordUsage, checkBudget); `mock` answers null (no call, no
// cost). The guess is written back into the issue as `## Expected files` (expectedFilesBody, saveExpectedFiles: the
// platform's CLI, or the local backlog for a local issue), so the next check reads it like any other issue.
// The service's roadmap file check (packages/engine/service/roadmap-files.js) asks it in the background, once per item,
// never during a dispatch, never in a simulation. The turn is po-split-files.js poFileTurn (budget, readOnlyTurn, usage).

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  expectedEntries,
  norm,
} = require('../../engine/expected-files');
const { readLocalIssues } = require('../backlog/local-backlog');
const {
  issuesData,
  poFileTurn,
} = require('./po-split-files');

const STEP_ID = 'product-owner-item-files';

const FILES_SCHEMA = {
  type: 'object',
  required: ['files', 'reason'],
  properties: {
    files: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path'],
        properties: { path: { type: 'string', minLength: 1 }, new: { type: 'boolean' } },
      },
    },
    reason: { type: 'string' },
  },
};

const RULES = `## Which files will this change?
The planned issue below (or the issues planned together) names no file it changes, so the Roadmap cannot tell which other work it may run beside.
Take a quick look at the repository's code and answer the files (or folders, with their trailing slash) the issue's change will most likely touch, as repository paths; mark with "new": true a file the change creates.
Keep it short: the few files that matter, not every test. Answer an empty list when you cannot tell. Never change a file.`;

/**
 * The valid answer's entries: repository paths, each once, `isNew` when marked new.
 * @returns {Array<{ path: string, isNew: boolean }>}
 */
function answeredFiles(raw) {
  const out = [];
  for (const f of Array.isArray(raw?.files) ? raw.files : []) {
    const p = norm(f?.path);
    if (!p || p.startsWith('/') || p.split('/').includes('..') || /\s/.test(p) || out.some((e) => e.path === p)) continue;
    out.push({ path: p, isNew: f?.new === true });
  }
  return out;
}

/**
 * The Product Owner's guess of an item's files (null: no answer).
 * @param {{ issues: Array<{ number?: number, title?: string, body?: string }>, mock?: boolean, backlogDir?: string,
 *   projectId?: string, folder?: string, agent?: any, skillsDirs?: string[], resolveCommand?: (c: string) => any,
 *   budget?: any, language?: string | null }} options the roadmap item's issues, all of them
 * @returns {Promise<Array<{ path: string, isNew: boolean }> | null>}
 */
async function askItemFiles({ issues, ...options }) {
  const raw = await poFileTurn({ ...options, data: issuesData(issues), rules: RULES, schema: FILES_SCHEMA, stepId: STEP_ID });
  return raw ? answeredFiles(raw) : null;
}

/**
 * The `## Expected files` section of the files.
 * @param {Array<{ path: string, isNew: boolean }>} files
 */
function expectedFilesSection(files) {
  const lines = files.map((f) => `- \`${f.path}\`${f.isNew ? ' (new)' : ''}`);
  return ['## Expected files', '', '_Answered by the Product Owner from a quick look at the code: "Which files will this change?"_', '', ...lines, ''].join('\n');
}

/**
 * The issue's body with the files appended as its `## Expected files` section.
 * @param {string} body
 * @param {Array<{ path: string, isNew: boolean }>} files
 */
function expectedFilesBody(body, files) {
  const section = expectedFilesSection(files);
  const current = String(body || '').replace(/\r\n/g, '\n').trimEnd();
  return current ? `${current}\n\n${section}` : section;
}

/**
 * Writes the files back into the issue as its `## Expected files` (the platform's issue read again first, so its
 * current text is kept; a local issue read again from the local backlog and the section added at the end of its body
 * as it is when written), then refreshes the backlog's cache.
 * @param {{ issue: { number: number, local?: boolean, body?: string }, files: Array<{ path: string, isNew: boolean }>,
 *   platform: string, repo?: string | null, backlogDir: string, projectId: string, exec?: any }} options
 */
async function saveExpectedFiles({ issue, files, platform, repo, backlogDir, projectId, exec }) {
  const backlog = require('../backlog/backlog');
  const run = exec || backlog.execCli;
  const remote = !!repo && !issue.local;
  const original = remote
    ? (await backlog.fetchIssue({ platform, repo, number: issue.number, exec: run })).body
    : (readLocalIssues(backlogDir, projectId) || []).find((i) => Number(i?.number) === Number(issue.number))?.body ?? issue.body;
  // read again just now: an issue that got its section meanwhile (the owner wrote it) is left as it is
  if (expectedEntries(original).length) return null;
  const text = expectedFilesBody(original, files);
  if (!remote) {
    // `comment`: the section added to the local body as it is at the write, never a copy taken earlier
    await backlog.localSaveCommand({ dir: backlogDir, projectId, number: issue.number, mode: 'comment', text: expectedFilesSection(files) }).run();
    return text;
  }
  // the body file gh reads (--body-file), as issue-links.js writes it
  const file = path.join(os.tmpdir(), `craftorio-expected-files-${process.pid}-${issue.number}.md`);
  fs.writeFileSync(file, text);
  try {
    const command = backlog.issueSaveCommand({ platform, repo, number: issue.number, mode: 'replace', file, text });
    await run(command.cli, command.args);
  } finally {
    fs.rmSync(file, { force: true });
  }
  backlog.updateCachedIssue(backlogDir, projectId, await backlog.fetchIssue({ platform, repo, number: issue.number, exec: run }));
  return text;
}

module.exports = {
  answeredFiles,
  askItemFiles,
  expectedFilesBody,
  FILES_SCHEMA,
  saveExpectedFiles,
};
