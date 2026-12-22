// @ts-check
// Creates an issue under an epic using the same persistent key for Documents and Backlog.
const { randomUUID } = require('crypto');
const { writeJsonSafe } = require('../workspace-files/atomic-state');
const fs = require('fs');
const path = require('path');
const epics = require('./epics');
const { adapterOf, execCli, runCommand } = require('./issues');
const { issueSaveCommand, readBacklog } = require('./backlog');
const local = require('./local-backlog');

const withFooter = (body, footer) => [body, footer].filter(Boolean).join('\n\n');

async function create({ dir, projectId, target, remote, title, body = '', labels, parent, key, footer, requireLabels }) {
  const data = readBacklog(dir, projectId);
  if (!remote) {
    const known = key ? (local.readLocalIssues(dir, projectId) || []).find((issue) => issue.key === String(key)) : null;
    const taken = (data?.issues || []).map((issue) => issue.number);
    const issue = local.createLocalIssue(dir, projectId, { title, body: withFooter(body, footer), labels, parent, key, taken });
    return { known, created: { number: issue.number, title: issue.title, url: null, local: true } };
  }
  const file = path.join(dir, `${projectId}.created-keys.json`);
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
  const keys = read();
  const known = key ? keys[key] : null;
  function keep(issue) {
    if (!key) return;
    writeJsonSafe(file, { ...read(), [key]: issue });
  }
  if (known?.linkPending) {
    await epics.linkToEpic({ ...target, number: known.number, parent: known.linkPending });
    const { linkPending, ...created } = known;
    keep(created);
    return { known: null, created };
  }
  if (known) return { known, created: known };
  const epicNumber = Number(parent) || null;
  const existingParent = epicNumber && [...Object.values(keys), ...(data?.issues || [])].find((issue) => issue?.number === epicNumber && !issue.local);
  let created;
  try {
    created = await epics.createIssue({ ...target, title, body, labels: labels || [], parent, parentTitle: existingParent?.title, dir, footer, requireLabels });
  } catch (error) {
    if (error.created) keep({ ...error.created, linkPending: epicNumber });
    throw error;
  }
  keep(created);
  return { known: null, created };
}

// The parent line goes above the freshness stamp for GitLab's label epics.
async function replaceBody({ dir, projectId, target, issue, body, parent, footer }) {
  if (issue.local) return local.updateLocalIssue(dir, projectId, issue.number, { body: withFooter(body, footer) });
  const parentLine = parent && adapterOf(target.platform)?.epics !== 'sub-issues' ? `Part of #${parent}` : '';
  const text = withFooter(withFooter(body, parentLine), footer);
  const file = path.join(dir, `issue-${randomUUID()}.md`);
  fs.writeFileSync(file, `${text}\n`);
  try {
    await runCommand(target.exec || execCli, issueSaveCommand({ ...target, number: issue.number, mode: 'replace', file, text }));
  } finally { fs.rmSync(file, { force: true }); }
}

module.exports = { create, replaceBody };
