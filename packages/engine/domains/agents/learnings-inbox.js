// @ts-check
// Workspace proposals from retrospectives, with explicit owner approval and atomic patch writes.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { isDeepStrictEqual } = require('node:util');
const { blocks } = require('@craftorio/shared/doc-model');
const { parsePatch } = require('@craftorio/shared/unified-patch');
const { insideFolder } = require('../machine/platform-paths');
const {
  writeFileAtomic,
  writeJsonSafe,
} = require('../workspace-files/atomic-state');

const stateFile = (root) => path.join(root, 'learnings-inbox.json');
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const triggerKey = ({ kind, workflow, step }) => JSON.stringify([kind, workflow, step]);

/** @typedef {{ kind: string, workflow: string, step: string, runId: string, focus: string }} Trigger */
/** @typedef {{ runId: string, lines: string[] }} Evidence */
/** @typedef {{ file: string, diff: string, evidence: Evidence }} Proposal */
/** @typedef {{ appliedBy: string, appliedAt: string }} Approval */
// state: proposed | applied | dismissed, or partial (#785: `text`, the analysis of a retrospective whose answer the
// output limit cut twice, with no file nor diff; it can only be dismissed)
/** @typedef {Proposal & { id: string, trigger: Trigger, state: string, weakensChecks: boolean, text?: string, base?: string, applying?: Approval & { result: string } } & Partial<Approval>} Item */
/** @typedef {{ key: string, runId: string, pending: boolean, cost: number, tokens: number, linked?: string[], queuedAt: number, retrospectiveRunId?: string, failure?: string }} Occurrence */
/** @typedef {{ perDay?: number, perRun?: number, nightlyRemainingUsd: number, monthlyRemainingUsd: number, estimatedCostUsd: number, estimatedTokens?: number, remainingTokens?: number, overBudget?: (next: { usd: number, tokens: number }) => unknown }} Limits */
/** @typedef {{ workflow: string, inputs: { run_id: string, focus: string }, maxModelCalls: number, trigger: Trigger }} QueueEntry */

/** @typedef {{ since: number, failures: [string, number][], unreadIds?: string[] }} RetrospectiveScan */

/** @returns {{ items: Item[], occurrences: Occurrence[], retrospectiveSince?: number, retrospectiveScan?: RetrospectiveScan, deferred?: Trigger[] }} */
function readState(root) {
  try {
    const state = JSON.parse(fs.readFileSync(stateFile(root), 'utf8'));
    const recovered = state.items.filter((item) => recoverApplication(root, item));
    if (recovered.length) writeJsonSafe(stateFile(root), state);
    return state;
  }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { items: [], occurrences: [] };
  }
}

/** @param {string} root @param {Item} item */
function recoverApplication(root, item) {
  if (!item.applying) return false;
  try {
    if (hash(fs.readFileSync(targetFile(root, item.file))) !== item.applying.result) return false;
  } catch { return false; }
  finishApplication(item, item.applying);
  return true;
}

/** @param {Item} item @param {Approval} approval */
function finishApplication(item, approval) {
  item.state = 'applied';
  item.appliedBy = approval.appliedBy;
  item.appliedAt = approval.appliedAt;
  delete item.applying;
}

const validTarget = (file) => typeof file === 'string' &&
  /^(?:skills\/[\w.-]+\/SKILL\.md|workflows\/[\w.-]+\.ya?ml)$/.test(file) &&
  !file.split('/').some((part) => part === '.' || part === '..');

function targetFile(root, file) {
  if (!validTarget(file)) throw new Error('Invalid learning target.');
  const base = fs.realpathSync(root);
  const target = path.join(base, file);
  const real = fs.realpathSync(target);
  if (!insideFolder(real, base, { strict: true }) || real !== target || !fs.statSync(real).isFile()) {
    throw new Error('Invalid learning target.');
  }
  return real;
}

const stale = () => { throw new Error('Stale learning: the diff no longer applies.'); };

function patchHunks(file, diff) {
  const lines = diff.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] === `diff --git a/${file} b/${file}`) lines.shift();
  if (lines[0]?.match(/^index [a-f0-9]+\.\.[a-f0-9]+(?: \d+)?$/)) lines.shift();
  if (lines.shift() !== `--- a/${file}` || lines.shift() !== `+++ b/${file}`) stale();
  if (lines.at(-1) === '') lines.pop();
  const { hunks, binary } = parsePatch(lines.join('\n'));
  if (binary || !hunks.length) stale();
  return { lines, hunks };
}

// the file's lines without the final newline's empty one: { eol, source, finalNewline }
function sourceLines(original) {
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const source = original.split(eol);
  const finalNewline = source.at(-1) === '';
  if (finalNewline) source.pop();
  return { eol, source, finalNewline };
}

// #785: where a hunk's old lines are: at their header's line, else the one place after `cursor` they appear; -1 if none
function blockAt(source, old, hint, cursor) {
  const matches = (at) => old.every((text, i) => source[at + i] === text);
  if (hint >= cursor && matches(hint)) return hint;
  let found = -1;
  for (let at = cursor; at + old.length <= source.length; at++) {
    if (!matches(at)) continue;
    if (found >= 0) return -1;
    found = at;
  }
  return found;
}

// #785: a model often miscounts its hunks (`@@ -52,13 +52,22 @@` over 13 old and 20 new lines): the diff with each
// header recomputed from its hunk's lines, a hunk whose old lines are not at its line moved to the one place they
// appear; null when it cannot be repaired (a hunk's old lines are not in the file: the file changed)
function repairedDiff(original, file, diff) {
  if (/\n\\ /.test(diff)) return null;
  let hunks;
  try { ({ hunks } = patchHunks(file, diff)); } catch { return null; }
  const { source } = sourceLines(original);
  const out = [`--- a/${file}`, `+++ b/${file}`];
  let cursor = 0;
  let delta = 0;
  for (const hunk of hunks) {
    const old = hunk.lines.filter((line) => line.type !== '+').map((line) => line.text);
    const newLines = hunk.lines.length - hunk.lines.filter((line) => line.type === '-').length;
    // the lines before the hunk (a pure insertion's header names the line it follows)
    const at = old.length ? blockAt(source, old, hunk.oldStart - 1, cursor) : hunk.oldStart;
    if (at < cursor || at > source.length) return null;
    out.push(`@@ -${at + (old.length ? 1 : 0)},${old.length} +${at + delta + (newLines ? 1 : 0)},${newLines} @@${hunk.section ? ` ${hunk.section}` : ''}`,
      ...hunk.lines.map((line) => line.type + line.text));
    cursor = at + old.length;
    delta += newLines - old.length;
  }
  return `${out.join('\n')}\n`;
}

// #785: { diff, after }: the diff applied to `before`, repaired first when its hunk headers are wrong (repairedDiff)
function patchedWithRepair(before, file, diff) {
  try {
    return { diff, after: patchedText(before, file, diff) };
  } catch (error) {
    const repaired = repairedDiff(before, file, diff);
    if (!repaired) throw error;
    return { diff: repaired, after: patchedText(before, file, repaired) };
  }
}

function patchedText(original, file, diff) {
  const { lines, hunks } = patchHunks(file, diff);
  const { eol, source, finalNewline } = sourceLines(original);
  const result = [];
  let cursor = 0;
  let lineIndex = 0;
  let newNoNewline = false;
  for (const hunk of hunks) {
    if (lines[lineIndex++] !== hunk.header || newNoNewline) stale();
    const start = hunk.oldStart - (hunk.oldLines ? 1 : 0);
    if (start < cursor || start > source.length) stale();
    result.push(...source.slice(cursor, start));
    if (result.length !== hunk.newStart - (hunk.newLines ? 1 : 0)) stale();
    cursor = start;
    let oldCount = 0;
    let newCount = 0;
    for (const line of hunk.lines) {
      if (newNoNewline || lines[lineIndex++] !== line.type + line.text) stale();
      const noNewline = lines[lineIndex] === '\\ No newline at end of file';
      if (noNewline) lineIndex++;
      if (line.type !== '+') {
        validatePatchLine(source, cursor, line.text, noNewline, finalNewline);
        cursor++;
        oldCount++;
      }
      if (line.type !== '-') {
        result.push(line.text);
        newCount++;
        newNoNewline = noNewline;
      }
    }
    if (oldCount !== hunk.oldLines || newCount !== hunk.newLines) stale();
  }
  if (lineIndex !== lines.length || (newNoNewline && cursor < source.length)) stale();
  const tail = source.slice(cursor);
  result.push(...tail);
  const endsWithNewline = tail.length ? finalNewline : !newNoNewline;
  return result.join(eol) + (result.length && endsWithNewline ? eol : '');
}

function validatePatchLine(source, cursor, text, noNewline, finalNewline) {
  if (source[cursor] !== text || noNewline !== (cursor === source.length - 1 && !finalNewline)) stale();
}

// Graph and mandatory-check changes need a normal reviewed workflow change.
function checkInstructions(text) {
  const checks = /\b(?:suites?|tests?|checks?|e2e|lint(?:er)?|actionlint|clippy|typecheck|validate|verify|pytest|unittest|jest|vitest|mocha|tox|rspec|phpunit|audit|govulncheck|osv-scanner|dependency-check)\b/i;
  const report = /^\s*(?:[-*]\s+)?(?:report|quote|cite|record|summarize|describe|list)\b/i;
  const execution = /\b(?:run(?:ning)?|execut(?:e|ing)|skip(?:ping)?|omit(?:ting)?|shorten|must|required|mandatory|before merge)\b/i;
  const markdown = String(text || '');
  const lines = markdown.split(/\r?\n/);
  const sections = [];
  const body = blocks(markdown);
  const preambleEnd = (body[0]?.start ?? lines.length + 1) - 1;
  if (preambleEnd > 0) body.unshift({ start: 1, end: preambleEnd, heading: null });
  return body.flatMap(({ start, end, heading }) => {
    const paragraph = lines.slice(start - 1, end);
    if (heading !== null) {
      const depth = paragraph[0].indexOf(' ');
      sections.length = Math.min(sections.length, depth - 1);
      // A document title may name the skill without classifying its sections.
      sections[depth - 1] = depth > 1 && checks.test(heading);
    }
    // Keep command arguments and nested subsections under their verification heading.
    const protectedParagraph = sections.some(Boolean) ||
      paragraph.some((line) => checks.test(line) && (!report.test(line) || execution.test(line)));
    return protectedParagraph ? [paragraph.join('\n').trimEnd()] : [];
  });
}

function weakensChecks(file, before, after) {
  if (!file.startsWith('workflows/')) {
    return !isDeepStrictEqual(checkInstructions(before), checkInstructions(after));
  }
  const protectedFields = (text) => {
    const { metadata, groups, observability, steps, ...workflow } = yaml.load(text);
    return {
      ...workflow,
      steps: (steps || []).map(({ prompt, description, label, ...step }) => ({
        ...step,
        prompt: checkInstructions(prompt),
      })),
    };
  };
  try {
    const original = protectedFields(before);
    const proposed = protectedFields(after);
    return !isDeepStrictEqual(original, proposed);
  }
  catch { return true; }
}

// The workspace sidecar serializes the JSON transactions across the CLI and service.
// SQLite releases the write lock if either process exits mid-transaction.
function withInboxLock(root, operation) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(root, 'learnings-inbox.lock.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('BEGIN IMMEDIATE');
    return operation();
  } finally {
    db.close();
  }
}

// Durable scan horizon. The run history remains the source of pending work until it is reserved.
function retrospectiveSince(root, startedAt) {
  return withInboxLock(root, () => {
    const state = readState(root);
    if (state.retrospectiveSince !== undefined) return state.retrospectiveSince;
    state.retrospectiveSince = startedAt;
    writeJsonSafe(stateFile(root), state);
    return startedAt;
  });
}

function deferredRetrospectives(root) {
  if (!fs.existsSync(stateFile(root))) return [];
  return withInboxLock(root, () => {
    const state = readState(root);
    return (state.deferred || []).filter((trigger) => !occurrenceExists(state, triggerKey(trigger), trigger.runId));
  });
}

function readRetrospectiveScan(root) {
  return withInboxLock(root, () => readState(root).retrospectiveScan);
}

function saveRetrospectiveScan(root, previous, scan, candidates) {
  return withInboxLock(root, () => {
    const state = readState(root);
    if (!isDeepStrictEqual(state.retrospectiveScan, previous)) return false;
    const deferred = new Map((state.deferred || []).map((trigger) => [triggerKey(trigger), trigger]));
    for (const trigger of candidates) {
      const key = triggerKey(trigger);
      if (!occurrenceExists(state, key, trigger.runId)) deferred.set(key, trigger);
    }
    state.deferred = [...deferred.values()];
    state.retrospectiveScan = scan;
    writeJsonSafe(stateFile(root), state);
    return true;
  });
}

/** @param {string} root @param {{ trigger: Trigger, proposals: Proposal[] }} batch */
function recordProposals(root, batch) {
  return withInboxLock(root, () => storeProposals(root, batch));
}

const pendingDirectory = (root) => path.join(root, 'learnings-pending');

/** Save the run's output before publishing it, so a retry needs no model call. */
function publishProposals(root, runId, batch) {
  const directory = pendingDirectory(root);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${hash(runId)}.json`);
  writeJsonSafe(file, batch);
  recordProposals(root, batch);
  fs.rmSync(file, { force: true });
}

function recoverProposals(root) {
  const directory = pendingDirectory(root);
  if (!fs.existsSync(directory)) return;
  withInboxLock(root, () => {
    for (const name of fs.readdirSync(directory)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = path.join(directory, name);
      let contents;
      try { contents = fs.readFileSync(file, 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      storeProposals(root, JSON.parse(contents));
      fs.rmSync(file, { force: true });
    }
  });
}

// #785: the most of a partial analysis the inbox keeps
const PARTIAL_CHARS = 20_000;

/** @param {string} root @param {{ trigger: Trigger, proposals: Proposal[], partial?: string }} batch */
function storeProposals(root, { trigger, proposals, partial }) {
  const state = readState(root);
  const recorded = [];
  const linked = [];
  const text = typeof partial === 'string' ? partial.trim().slice(0, PARTIAL_CHARS) : '';
  if (text) {
    const id = hash(JSON.stringify(['partial', trigger.runId, text]));
    if (!state.items.some((item) => item.id === id)) {
      const item = { id, file: '', diff: '', text, evidence: { runId: trigger.runId, lines: [] }, trigger, state: 'partial', weakensChecks: false };
      state.items.push(item);
      recorded.push(item);
    }
    linked.push(id);
  }
  for (const proposal of proposals) {
    if (!proposal) continue;
    const { file, diff, evidence } = proposal;
    if (typeof file !== 'string' || typeof diff !== 'string' || typeof evidence?.runId !== 'string' ||
        !Array.isArray(evidence.lines) || !evidence.lines.every((line) => typeof line === 'string')) continue;
    const id = hash(JSON.stringify([file, diff]));
    const known = state.items.find((item) => item.id === id);
    if (known) { linked.push(id); continue; }
    if (!validTarget(file)) continue;
    let weakens = false;
    let filed = diff;
    // #785: the file the diff was written for (its hash): a diff that does not apply to it is wrong, not stale
    let base;
    try {
      const before = fs.readFileSync(targetFile(root, file), 'utf8');
      base = hash(before);
      // #785: the dry run before filing; a diff with wrong hunk headers is filed repaired
      const patched = patchedWithRepair(before, file, diff);
      filed = patched.diff;
      weakens = weakensChecks(file, before, patched.after);
    }
    catch { /* stale proposals can still be reviewed and dismissed */ }
    const item = { id, file, diff: filed, evidence, trigger, state: 'proposed', weakensChecks: weakens, ...(base ? { base } : {}) };
    state.items.push(item);
    recorded.push(item);
    linked.push(id);
  }
  const occurrence = state.occurrences.find((entry) => entry.key === triggerKey(trigger) && entry.runId === trigger.runId);
  if (occurrence) {
    Object.assign(occurrence, { pending: false, linked: [...new Set([...(occurrence.linked || []), ...linked])] });
    state.deferred = state.deferred?.filter((entry) => triggerKey(entry) !== occurrence.key || entry.runId !== occurrence.runId);
  }
  writeJsonSafe(stateFile(root), state);
  return recorded;
}

function listLearnings(root) {
  recoverProposals(root);
  if (!fs.existsSync(stateFile(root))) return [];
  return withInboxLock(root, () => readState(root).items.map(({ applying, ...item }) => {
    if (item.state !== 'proposed') return item;
    let before;
    try {
      before = fs.readFileSync(targetFile(root, item.file), 'utf8');
      return { ...item, weakensChecks: weakensChecks(item.file, before, patchedWithRepair(before, item.file, item.diff).after) };
    } catch {
      // #785: stale only when the file changed since the diff was filed; else the diff itself is wrong
      return { ...item, ...(neverApplied(item, before) ? { invalid: true } : { stale: true }) };
    }
  }));
}

// #785: true when `before`, the target's text, is the one the item's diff was filed for (so a failure is the diff's)
const neverApplied = (item, before) => typeof before === 'string' && typeof item.base === 'string' && item.base === hash(before);

function transition(root, id, appliedBy) {
  const state = readState(root);
  const item = state.items.find((entry) => entry.id === id && (entry.state === 'proposed' || (!appliedBy && entry.state === 'partial')));
  if (!item) throw new Error('This learning is no longer proposed.');
  if (appliedBy) {
    let file;
    try { file = targetFile(root, item.file); }
    catch { throw new Error('Stale learning: the target file is no longer available.'); }
    const bytes = fs.readFileSync(file);
    const before = bytes.toString('utf8');
    if (!bytes.equals(Buffer.from(before))) throw new Error('Stale learning: the target is not UTF-8.');
    let after;
    try { after = patchedWithRepair(before, item.file, item.diff).after; }
    catch (error) {
      if (neverApplied(item, before)) throw new Error('Invalid learning: the diff does not apply to the file it was written for.');
      throw error;
    }
    if (weakensChecks(item.file, before, after)) throw new Error('This learning changes mandatory checks or workflow routing.');
    item.applying = { result: hash(after), appliedBy, appliedAt: new Date().toISOString() };
    writeJsonSafe(stateFile(root), state);
    writeFileAtomic(file, after, { mode: fs.statSync(file).mode });
    finishApplication(item, item.applying);
  } else {
    item.state = 'dismissed';
  }
  delete item.applying;
  writeJsonSafe(stateFile(root), state);
  return item;
}

function applyLearning(root, id) {
  return withInboxLock(root, () => transition(root, id, 'owner'));
}

function dismissLearning(root, id) {
  return withInboxLock(root, () => transition(root, id, null));
}

// #785: the automatic retrospectives the inbox reserved, newest first (Skills › Self-improvement, the note on the run
// they analysed): [{ kind, workflow, step, runId (the analysed run), retrospectiveRunId, queuedAt, pending,
// estimatedUsd, proposals (how many it filed), partial (it filed a partial analysis), focus }]
function retrospectiveHistory(root) {
  if (!fs.existsSync(stateFile(root))) return [];
  return withInboxLock(root, () => {
    const state = readState(root);
    return state.occurrences.filter((entry) => !entry.failure).map((entry) => {
      const [kind, workflow, step] = JSON.parse(entry.key);
      const items = state.items.filter((item) => (entry.linked || []).includes(item.id));
      return {
        kind, workflow, step, runId: entry.runId, retrospectiveRunId: entry.retrospectiveRunId || null,
        queuedAt: entry.queuedAt, pending: !!entry.pending, estimatedUsd: entry.cost,
        proposals: items.filter((item) => item.state !== 'partial').length, partial: items.some((item) => item.state === 'partial'),
        focus: items[0]?.trigger?.focus || '',
      };
    }).sort((a, b) => b.queuedAt - a.queuedAt);
  });
}

function releaseRetrospective(root, trigger) {
  withInboxLock(root, () => {
    const state = readState(root);
    const key = triggerKey(trigger);
    state.occurrences = state.occurrences.filter((entry) => entry.key !== key || entry.runId !== trigger.runId || !entry.pending);
    writeJsonSafe(stateFile(root), state);
  });
}

function closeRetrospective(root, trigger, failure) {
  withInboxLock(root, () => {
    const state = readState(root);
    const key = triggerKey(trigger);
    const occurrence = state.occurrences.find((entry) => entry.key === key && entry.runId === trigger.runId);
    if (occurrence?.pending) return;
    if (!occurrence) state.occurrences.push({ key, runId: trigger.runId, pending: false, cost: 0, tokens: 0, queuedAt: Date.now(), failure });
    state.deferred = state.deferred?.filter((entry) => triggerKey(entry) !== key || entry.runId !== trigger.runId);
    writeJsonSafe(stateFile(root), state);
  });
}

function reservedUsage(state) {
  return state.occurrences.reduce((sum, entry) => entry.pending ?
    { usd: sum.usd + entry.cost, tokens: sum.tokens + (entry.tokens || 0) } : sum, { usd: 0, tokens: 0 });
}

/** @param {Limits} limits @param {{ usd: number, tokens: number }} reserved */
function fits(limits, { usd, tokens }) {
  return usd <= Math.min(limits.nightlyRemainingUsd, limits.monthlyRemainingUsd) &&
    tokens <= (limits.remainingTokens ?? Infinity) && !limits.overBudget?.({ usd, tokens });
}

/** @param {string} root @param {Limits} limits @param {Trigger} trigger */
function retrospectiveFits(root, limits, trigger) {
  return withInboxLock(root, () => {
    const state = readState(root);
    const key = triggerKey(trigger);
    const entry = state.occurrences.find((item) => item.key === key && item.runId === trigger.runId && item.pending);
    if (!entry) return false;
    const reserved = reservedUsage(state);
    const cost = limits.estimatedCostUsd;
    const tokens = limits.estimatedTokens ?? 0;
    if (!Number.isFinite(cost) || cost < 0 || !fits(limits, {
      usd: reserved.usd - entry.cost + cost,
      tokens: reserved.tokens - entry.tokens + tokens,
    })) return false;
    if (cost !== entry.cost || tokens !== entry.tokens) {
      Object.assign(entry, { cost, tokens });
      writeJsonSafe(stateFile(root), state);
    }
    return true;
  });
}

/**
 * Recover reservations that outlived the process that queued them. The caller supplies the
 * recorded outcome, leaving a running or not-yet-indexed retrospective alone.
 * @param {string} root
 * @param {(runId: string) => 'dispatched' | 'unstarted' | undefined} outcome
 */
function reconcileRetrospectives(root, outcome) {
  recoverProposals(root);
  if (fs.existsSync(stateFile(root))) withInboxLock(root, () => reconcileReservations(root, outcome));
}

// what reconcileRetrospectives asks the outcome of: a reservation still pending after RECONCILE_MS
const RECONCILE_MS = 5 * 60_000;
const toReconcile = (entry) => entry.pending && Date.now() - entry.queuedAt >= RECONCILE_MS;

/** The retrospectives' runs reconcileRetrospectives asks the outcome of now (#975: their logs are read before). */
function unreconciledRuns(root) {
  if (!fs.existsSync(stateFile(root))) return [];
  return withInboxLock(root, () => readState(root).occurrences.filter((entry) => toReconcile(entry) && entry.retrospectiveRunId).map((entry) => entry.retrospectiveRunId));
}

function reconcileReservations(root, outcome) {
  const state = readState(root);
  let changed = false;
  state.occurrences = state.occurrences.filter((entry) => {
    if (!toReconcile(entry)) return true;
    const status = entry.retrospectiveRunId ? outcome(entry.retrospectiveRunId) : 'unstarted';
    if (!status) return true;
    changed = true;
    entry.pending = false;
    if (status === 'dispatched') {
      state.deferred = state.deferred?.filter((trigger) => triggerKey(trigger) !== entry.key || trigger.runId !== entry.runId);
    }
    return status === 'dispatched';
  });
  if (changed) writeJsonSafe(stateFile(root), state);
}

/** @param {string} root @param {Trigger} trigger @param {Limits} limits @param {(entry: QueueEntry) => unknown} enqueue */
async function reserveRetrospective(root, trigger, limits, enqueue) {
  const key = triggerKey(trigger);
  if (!withInboxLock(root, () => reserveOccurrence(root, trigger, key, limits))) return false;
  try {
    const started = await enqueue({
      workflow: 'retrospective.yaml',
      inputs: { run_id: trigger.runId, focus: trigger.focus },
      maxModelCalls: 1,
      trigger,
    });
    if (started && typeof started === 'object' && 'runId' in started && typeof started.runId === 'string') {
      const retrospectiveRunId = started.runId;
      withInboxLock(root, () => {
        const current = readState(root);
        const pending = current.occurrences.find((entry) => entry.pending && entry.key === key && entry.runId === trigger.runId);
        if (pending) {
          pending.retrospectiveRunId = retrospectiveRunId;
          writeJsonSafe(stateFile(root), current);
        }
      });
    }
    return true;
  } catch (error) {
    releaseRetrospective(root, trigger);
    throw error;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

// #785: the owner's caps (Skills › Self-improvement, settings `retrospectives`): 'day' when perDay retrospectives
// started in the last 24 h (the trigger waits, deferred), 'run' when perRun started for its finished run (dropped),
// else null. An occurrence closed with a failure (its source gone) never started.
function overCaps(state, trigger, limits) {
  const started = state.occurrences.filter((entry) => !entry.failure);
  if (Number.isInteger(limits.perRun) && started.filter((entry) => entry.runId === trigger.runId).length >= limits.perRun) return 'run';
  return dayIsFull(state, limits.perDay) ? 'day' : null;
}

// the daily cap counts a rolling day: a place frees 24 h after each start
const dayIsFull = (state, perDay) => Number.isInteger(perDay) &&
  state.occurrences.filter((entry) => !entry.failure && Date.now() - entry.queuedAt < DAY_MS).length >= perDay;

/**
 * #983: whether findings wait, and what of the inbox itself can keep them waiting (`holds`): those whose retrospective
 * is pending or whose proposals are open, what the pending ones reserve, and whether the daily cap is reached.
 * @param {string} root @param {{ perDay?: number }} caps
 */
function waitingRetrospectives(root, { perDay }) {
  if (!fs.existsSync(stateFile(root))) return { waits: false, holds: null };
  return withInboxLock(root, () => {
    const state = readState(root);
    const waiting = state.deferred || [];
    const blocked = waiting.filter((trigger) => occurrenceExists(state, triggerKey(trigger), trigger.runId));
    return {
      waits: waiting.length > 0,
      holds: { blocked: blocked.map((trigger) => [triggerKey(trigger), trigger.runId]), reserved: reservedUsage(state), dayIsFull: dayIsFull(state, perDay) },
    };
  });
}

function occurrenceExists(state, key, runId) {
  return state.occurrences.some((entry) => entry.key === key && (entry.runId === runId || entry.pending ||
    entry.linked?.some((id) => state.items.some((item) => item.id === id && item.state === 'proposed'))));
}

/**
 * Whether a finding could start now by the owner's caps, asked before its run's log is read (#975): over a cap it is
 * kept or dropped as its reservation would (#785). With the `limits` of the least it can cost, by the budgets too.
 * @param {string} root @param {Trigger} trigger @param {Pick<Limits, 'perDay' | 'perRun'> & Partial<Limits>} limits
 */
function mayReserve(root, trigger, limits) {
  const key = triggerKey(trigger);
  return withInboxLock(root, () => {
    const state = readState(root);
    if (occurrenceExists(state, key, trigger.runId)) return false;
    const { over, changed } = keepDeferred(state, trigger, key, limits);
    if (changed) writeJsonSafe(stateFile(root), state);
    return !over && (limits.estimatedCostUsd === undefined || affordable(state, /** @type {Limits} */ (limits)));
  });
}

/** @param {{ occurrences: Occurrence[] }} state @param {Limits} limits */
function affordable(state, limits) {
  const cost = limits.estimatedCostUsd;
  const reserved = reservedUsage(state);
  return Number.isFinite(cost) && cost >= 0 && fits(limits, { usd: cost + reserved.usd, tokens: (limits.estimatedTokens ?? 0) + reserved.tokens });
}

// The finding among the deferred ones, or dropped when its finished run had its share (#785: not kept for later)
// → { over: the cap that stops it or null, changed: the state is to be written }
function keepDeferred(state, trigger, key, limits) {
  // Retain the finding even if the baseline changes or the dispatcher has no free slot.
  const deferred = state.deferred || [];
  const changed = !deferred.some((entry) => triggerKey(entry) === key && entry.runId === trigger.runId);
  if (changed) state.deferred = [...deferred.filter((entry) => triggerKey(entry) !== key), trigger];
  const over = overCaps(state, trigger, limits);
  if (over !== 'run') return { over, changed };
  state.deferred = (state.deferred || []).filter((entry) => triggerKey(entry) !== key || entry.runId !== trigger.runId);
  return { over, changed: true };
}

/** @param {string} root @param {Trigger} trigger @param {string} key @param {Limits} limits */
function reserveOccurrence(root, trigger, key, limits) {
  const state = readState(root);
  if (occurrenceExists(state, key, trigger.runId)) return false;
  const { over, changed } = keepDeferred(state, trigger, key, limits);
  if (over || !affordable(state, limits)) {
    if (changed) writeJsonSafe(stateFile(root), state);
    return false;
  }
  const occurrence = { key, runId: trigger.runId, pending: true, cost: limits.estimatedCostUsd, tokens: limits.estimatedTokens ?? 0, queuedAt: Date.now() };
  state.occurrences.push(occurrence);
  writeJsonSafe(stateFile(root), state);
  return true;
}

module.exports = {
  applyLearning,
  closeRetrospective,
  deferredRetrospectives,
  dismissLearning,
  listLearnings,
  mayReserve,
  publishProposals,
  readRetrospectiveScan,
  reconcileRetrospectives,
  recordProposals,
  releaseRetrospective,
  reserveRetrospective,
  retrospectiveFits,
  retrospectiveHistory,
  retrospectiveSince,
  saveRetrospectiveScan,
  targetFile,
  triggerKey,
  unreconciledRuns,
  waitingRetrospectives,
};
