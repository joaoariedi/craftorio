// @ts-check
// What an automatic retrospective reads in the run logs (#728), reduced in a worker thread (#975): a log of hundreds of
// MB held the engine's thread for seconds. `retrospectiveLogs` is the engine's side: one call per log, answered by
// retrospective-evidence-worker.js (a worker kept for the next calls, domains/machine/worker-client.js).
// - evidence({ root, runs, trigger })  the prompt's evidence as JSON text: the log's excerpts around the trigger and the
//   workspace's workflow and skills the run used (`runs`: <workspace>/runs)
// - history({ dir, tools })            the events the detectors read, without their text (tools: the commands too)
// - outcome({ dir })                   what a retrospective's own log says it reached: { dispatched, finished, started }
// An error keeps its code and path (a source run that is gone closes its finding, night-watch.js queueRetrospectives).

const fs = require('fs');
const path = require('path');
const night = require('./night-watch');
const { targetFile } = require('../agents/learnings-inbox');
const { eachEventNow } = require('../../engine/run-log');
const { workerClient } = require('../machine/worker-client');

function retrospectiveEvent(event, includeTools) {
  const { type, ts } = event;
  if (type === 'workflow.started') return { type, ts, workflow: event.workflow, mock: event.mock };
  if (type === 'workflow.finished') return { type, ts, status: event.status };
  if (type === 'step.started') return { type, ts, step_id: event.step_id, step_type: event.step_type, visit: event.visit };
  if (type === 'step.finished') return {
    type, ts, step_id: event.step_id, visit: event.visit, iteration: event.iteration, error: event.error,
    output: { ...night.selfHealingEvent(event)?.event.output, status: event.output?.status, round: event.output?.round },
  };
  return includeTools ? night.selfHealingEvent(event)?.event : null;
}

// Keep the step's original position so that an excerpt can produce a diff against the full file.
function workflowExcerpt(text, step, limit) {
  const lines = text.split(/\r?\n/);
  const steps = lines.findIndex((line) => /^steps:\s*(?:#.*)?$/.test(line));
  if (steps < 0) return undefined;
  const start = lines.findIndex((line, index) => index > steps && /^\s*-\s+id:\s*/.test(line) &&
    line.replace(/^\s*-\s+id:\s*/, '').replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '') === step);
  if (start < 0) return undefined;
  const indent = lines[start].indexOf('-');
  let end = start + 1;
  let bytes = Buffer.byteLength(lines[start]) + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line.trim() && line.search(/\S/) <= indent) break;
    bytes += Buffer.byteLength(JSON.stringify(line));
    if (bytes > limit) break;
    end++;
  }
  return { startLine: start + 1, text: lines.slice(start, end).join('\n') };
}

function sourceLog(runsDir, runId) {
  const source = path.join(fs.realpathSync(runsDir), runId);
  const log = path.join(source, 'events.jsonl');
  if (fs.realpathSync(log) !== log || !fs.statSync(log).isFile()) {
    throw Object.assign(new Error('Invalid retrospective source log.'), { code: 'RETROSPECTIVE_SOURCE_GONE' });
  }
  return log;
}

function evidence({ root, runs, trigger }) {
  const { step, focus } = trigger;
  const found = [];
  const skills = new Set();
  let workflow;
  const correlate = night.correlateCommands();
  eachEventNow(sourceLog(runs, trigger.runId), (event) => {
    const { type, ts, status, error, message, output, item } = event;
    if (type === 'workflow.started') workflow ??= event.file || event.workflow;
    const { command, step: eventStep } = correlate(event);
    const skill = type === 'log' && /^skill "([\w.-]+)" loaded from /.exec(message || '');
    if (skill) skills.add(`skills/${skill[1]}/SKILL.md`);
    const tool = type === 'session.stream' && (item?.is_error || (item?.kind === 'tool_call' && command));
    if (type?.startsWith('step.') || type === 'workflow.finished' || type === 'process.killed' ||
        (type === 'log' && ['warn', 'error'].includes(event.level)) || tool) {
      found.push({
        ts, type, step_id: eventStep, status: status ?? output?.status,
        command: command?.trim().slice(0, 299),
        detail: String(error || message || (item?.is_error && command ? `${command}: ${item.output || ''}` :
          command || item?.output) || '').slice(0, 600),
        duration_ms: event.duration_ms,
      });
    }
  });
  const stepEvents = found.filter((event) => event.step_id === step);
  const triggerEvents = stepEvents.filter((event) => event.command && focus.includes(event.command));
  const selected = new Set([...triggerEvents.slice(-32), ...stepEvents.slice(0, 32), ...stepEvents.slice(-32), ...found.slice(-64)]);
  const files = [...(typeof workflow === 'string' ? [`workflows/${/\.ya?ml$/.test(workflow) ? workflow : `${workflow}.yaml`}`] : []), ...skills];
  return JSON.stringify({ events: found.filter((event) => selected.has(event)), files: workspaceFiles(root, files, step) });
}

function workspaceFiles(root, candidates, step) {
  const files = {};
  let remaining = 120_000;
  for (const candidate of candidates) {
    try {
      const file = targetFile(root, candidate);
      const text = fs.readFileSync(file, 'utf8');
      let contents;
      if (Buffer.byteLength(JSON.stringify(text)) <= remaining) contents = text;
      else if (candidate.startsWith('workflows/') && remaining > 0) {
        const excerpt = workflowExcerpt(text, step, Math.min(remaining, 80_000));
        if (excerpt) contents = excerpt;
      }
      if (contents && Buffer.byteLength(JSON.stringify(contents)) <= remaining) {
        files[candidate] = contents;
        remaining -= Buffer.byteLength(JSON.stringify(contents));
      }
    } catch { /* only current regular workspace files are eligible */ }
  }
  return files;
}

// [] for a log that cannot be read: its run is tried again at the next check
function history({ dir, tools }) {
  const events = [];
  try {
    eachEventNow(path.join(dir, 'events.jsonl'), (event) => {
      const kept = !tools && event.type === 'session.stream' ? null : retrospectiveEvent(event, tools);
      if (kept) events.push(kept);
    });
  } catch { return []; }
  return events;
}

function outcome({ dir }) {
  const seen = { dispatched: false, finished: false, started: false };
  eachEventNow(path.join(dir, 'events.jsonl'), ({ type }) => {
    if (type === 'retrospective.dispatched') seen.dispatched = true;
    else if (type === 'workflow.finished') seen.finished = true;
    else if (type === 'workflow.started') seen.started = true;
  });
  return seen;
}

const JOBS = { evidence, history, outcome };

/** What the worker runs for one message: { value }, or { error: { message, code, path } }. */
function answer({ job, arg }) {
  try { return { value: JOBS[job](arg) }; } catch (e) {
    return { error: { message: e.message, code: e.code, path: e.path } };
  }
}

const call = workerClient(path.join(__dirname, 'retrospective-evidence-worker.js'));
const ask = (job) => async (arg) => {
  const { value, error } = await call({ job, arg });
  if (error) throw Object.assign(new Error(error.message), { code: error.code, path: error.path });
  return value;
};
const retrospectiveLogs = { evidence: ask('evidence'), history: ask('history'), outcome: ask('outcome') };

module.exports = {
  answer,
  retrospectiveLogs,
};
