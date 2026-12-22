// @ts-check
// A retrospective reads completed visits, not a provider transcript or the workflow's theme counter.
// Only compact tool facts survive a turn. No commands, paths, raw results or session IDs are stored here.
'use strict';

const { redactBaseline } = require('../redact-baseline');
const { untrustedBlock } = require('../untrusted');

const MAX_VISITS = 8;
const MAX_TEXT = 1200;
const observations = new WeakMap();

function brief(text, limit) {
  if (typeof text !== 'string') return '';
  const clean = redactBaseline(text)
    .replace(/(?:[a-z]:[\\/]Users[\\/]|\/(?:home|Users)\/)[^\s\x60]+/gi, '[local path]')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\s+/g, ' ').trim();
  return clean.length <= limit ? clean : clean.slice(0, limit) + ' [truncated]';
}

function note(out) {
  const handoff = brief(out?.handoff_note, MAX_TEXT);
  if (handoff) return handoff;
  const fallback = brief(out?.summary, MAX_TEXT);
  return fallback ? 'Partial (summary only): ' + fallback : 'No handoff or summary recorded.';
}

// Used on local and remote returns as well as a deliberate theme boundary.
function lastDelivery(step) {
  return step?.output ? untrustedBlock(note(step.output), 'last-delivery') : '';
}

function observed(call, result) {
  if (!result.output || typeof result.output !== 'string') return [];
  const file = call.input?.file_path;
  if (!result.is_error && call.name === 'Read' && typeof file === 'string') {
    const skill = /(?:^|[/\\])skills[/\\]([a-z0-9-]{1,64})[/\\]SKILL\.md$/.exec(file);
    return skill ? ['Read returned data for ' + skill[1]] : [];
  }
  if (call.name !== 'Bash') return [];
  const facts = [];
  const command = call.input?.command;
  if (typeof command !== 'string') return [];
  if (/\brun-focused-tests\.mjs\s+--(?:unit|check)\b/.test(command)) {
    for (const m of result.output.matchAll(/^(Unit|Check): (PASS|FAIL|UNVERIFIED)\b/gm)) if (!result.is_error || m[2] !== 'PASS') facts.push(m[0]);
  }
  if (/\bgit\s+commit\b/.test(command)) {
    for (const m of result.output.matchAll(/^\[post-commit check\] ([a-f0-9]{7,40}) · (PASS|FAIL|UNVERIFIED|TIMEOUT|SKIPPED|UNKNOWN)\b/gm)) {
      facts.push('Hook ' + m[1] + ' ' + m[2]);
    }
  }
  return facts;
}

function deliveryStep(run, stepId) {
  if (stepId !== 'develop' || !run.wf?.steps?.some(s => typeof s.prompt === 'string' && /\|\s*delivery_history\b/.test(s.prompt))) return null;
  return run.ctx?.steps?.[stepId];
}

function recordDeliveryTool(step, call, result) {
  if (!step || !call || result.kind !== 'tool_result') return;
  const facts = observed(call, result);
  if (!facts.length) return;
  const visits = observations.get(step) || new Map();
  const rows = visits.get(step.visits) || [];
  visits.set(step.visits, rows.concat(facts).slice(-10));
  if (visits.size > MAX_VISITS) visits.delete(visits.keys().next().value);
  observations.set(step, visits);
}

function checks(trail) {
  const tracked = ['tests_touched', 'rule_check', 'secret_scan', 'commit_check', 'dependency_check', 'build', 'suite', 'ci'];
  if (!Array.isArray(trail)) return [];
  return trail.filter(t => tracked.includes(t?.step)).slice(-16)
    .map(t => t.step + ' ' + brief(t.status, 24));
}

function deliveryHistory(step, trail) {
  const all = Array.isArray(step?.outputs) && step.outputs.length ? step.outputs : step?.output ? [step.output] : [];
  const total = Math.max(Number(step?.visits) || 0, all.length);
  const recent = all.slice(-MAX_VISITS);
  const missing = total - recent.length;
  const lines = ['Developer visits: ' + total + '. Available here: ' + recent.length + '.'];
  if (missing) lines.push('Earlier visits omitted or unavailable: ' + missing + '.');
  if (!recent.length) lines.push('No developer output available.');
  recent.forEach((out, i) => {
    const visit = missing + i + 1;
    lines.push('Visit ' + visit + ': ' + note(out));
    const ran = brief(out?.ran, 360);
    if (ran) lines.push('Reported by developer: ' + ran);
    const facts = observations.get(step)?.get(visit);
    if (facts?.length) lines.push('Tool output markers: ' + facts.join(', '));
    else lines.push('No tool markers available for this visit. Tool use is unknown.');
  });
  const statuses = checks(trail);
  if (statuses.length) lines.push('Recent engine checks (in order): ' + statuses.join(', '));
  return untrustedBlock(lines.join('\n'), 'delivery-history');
}

module.exports = {
  deliveryHistory,
  deliveryStep,
  lastDelivery,
  recordDeliveryTool,
};
