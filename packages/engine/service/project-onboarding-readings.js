// @ts-check
// #599 (craftorio-docs intents/2026-12-10-project-import/): the import's readings of an onboarding
// (areas/project-onboarding.js). From the clone on, the readings by code (domains/project/import-readings.js READINGS,
// or the onboarding's given `readings`) run in the background, each on its own, before the free and the paid jobs and
// without waiting for a wizard step: the state's `readings: { <id>: { status: waiting | running | done | failed |
// skipped, facts? (done: [{ key, value, where }]), turn? (#582, the docs reading's AI turn: { status, costUsd, … },
// domains/project/project-says-turn.js), error? } }`, each change pushed; `questions: { <import-rules-data.js
// QUESTIONS id>: { ready, readings } }` (questionsOf, import-readings.js waitsFor) says what each question still waits
// for. #582 + #74: the docs reading's AI turn is paid only once the analysis is asked for (askDocs, from
// project-onboarding.js startPaid): before, the docs are read by code alone. A reading done is saved on the project's record (`importReadings`, projects.js): a restart answers it done and
// reads again, by itself, the readings that were not (cut by the restart). A new project (create) has nothing to read:
// its readings are skipped. The AI failing changes nothing of them.
// The readings start with the free jobs (project-onboarding.js startFree: after the clone, on a restart, on a retry),
// only those not done nor running. createReadings({ projectsDir, projects, readings, states, change, projectOf }) → { readingsOf, startReadings }:
// `projects` the projects.js record functions (readProject, updateProject), `change(id, patch)` the onboarding's own
// state change (pushed), `projectOf(id)` the project or null.

const { QUESTIONS } = require('@craftorio/shared/import-rules-data');
const fs = require('node:fs');
const path = require('node:path');
const { importReadings } = require('../domains/project');
const { programOnPath } = require('../engine/command-missing');
const { e2eToolInstalled } = require('./project-onboarding-e2e');
const { readDeployments } = require('./project-import-deployments');

const { READINGS } = importReadings;

/**
 * The default readings: each read by code from the clone. #582 `ask`: the docs reading's one short AI turn
 * (domains/project/project-says-turn.js askPurpose with the service's Oracle); none: the code alone.
 * @param {{ ask?: (input: { folder: string, says: any }) => Promise<any>, platformCli?: Parameters<typeof readDeployments>[2] }} [options]
 */
const codeReadings = ({ ask, platformCli } = {}) => Object.fromEntries(READINGS.map((r) => [r, (/** @type {{ folder: string, fromFiles?: boolean, paid?: boolean, project?: any }} */ { folder, fromFiles, paid, project }) => importReadings.read(r, {
  folder,
  fromFiles,
  ...(r === 'history' ? { importUpstream: project?.importUpstream || project?.fork?.upstream } : {}),
  ...(r === 'docs' && ask && paid ? { ask } : {}),
  ...(r === 'ci' && platformCli && project?.repo ? { deployments: (/** @type {string} */ branch) => readDeployments(project, branch, platformCli) } : {}),
})]));

/** What each import question still waits for → { <question id>: { ready, readings } }. */
const questionsOf = (/** @type {any} */ readings) => Object.fromEntries(QUESTIONS.map((/** @type {any} */ q) => [q.id, importReadings.waitsFor(q.id, readings)]));

/** An onboarding's state with its `questions`, when it has readings. */
const withQuestions = (/** @type {any} */ snap) => (snap.readings ? { ...snap, questions: questionsOf(snap.readings) } : snap);

/** A new project's readings: nothing to read, no question waits. */
const skippedReadings = () => Object.fromEntries(READINGS.map((r) => [r, { status: 'skipped' }]));

const missingTools = (/** @type {any} */ project, /** @type {any} */ readings) => importReadings.missingTools(project, readings, {
  installed: (tool) => e2eToolInstalled(tool) ?? programOnPath(tool),
});
/** #773: one missing tool's line: what is missing, the exact command and the folder of the project's copy to run it in. */
function toolLine(/** @type {any} */ { tool, install, folder, runtime, setup, dependencies }) {
  if (runtime) return `${runtime} is missing (${tool}): install it${install ? ` (${install})` : ''}, then run \`${setup}\` in ${folder}`;
  if (dependencies) return `${tool}: run \`${install}\` in ${folder}`;
  return `${tool}: ${install || 'install it and add it to PATH'}${folder ? ` (needed in ${folder})` : ''}`;
}
/** What keeps an import inactive (one line per missing tool, with how to install it and where), else ''. */
const missingToolsError = (/** @type {any} */ project, /** @type {any} */ readings) => missingTools(project, readings).map(toolLine).join('\n');
// Base the decision on an imported checkout that is present, including a Git worktree.
function skipPaid(/** @type {any} */ project) {
  if (!project?.folder || (!project.source && !project.repo)) return false;
  const gitDir = path.join(project.folder, '.git');
  const checkout = fs.existsSync(path.join(gitDir, 'HEAD')) || fs.statSync(gitDir, { throwIfNoEntry: false })?.isFile();
  return !!checkout && importReadings.nearEmpty(project.folder);
}

/**
 * @param {{ projectsDir: string, projects: { readProject: Function, updateProject: Function }, readings: Record<string, Function>,
 *   states: Map<string, any>, change: (id: string, patch: any, jobPatch?: any, options?: { quiet?: boolean }) => void, projectOf: (id: string) => any }} options
 */
function createReadings({ projectsDir, projects, readings, states, change, projectOf }) {
  // the readings of an onboarding that starts (all waiting), with the ones the record already saved done
  function readingsOf(/** @type {any} */ p) {
    const saved = p?.importReadings || {};
    return Object.fromEntries(READINGS.map((r) => [r, saved[r]?.status === 'done' ? { status: 'done', facts: saved[r].facts || [], ...(saved[r].turn ? { turn: saved[r].turn } : {}) } : { status: 'waiting' }]));
  }

  // one reading's state, pushed (quiet: kept in the state, not broadcast; a finished project's readings)
  function setReading(/** @type {string} */ id, /** @type {string} */ reading, /** @type {any} */ value, quiet = false) {
    const s = states.get(id);
    if (s) change(id, { readings: { ...s.readings, [reading]: value } }, {}, { quiet });
  }

  // a reading done is saved on the project's record (a restart does not read it again), with its AI turn (#582)
  function saveReading(/** @type {string} */ id, /** @type {string} */ reading, /** @type {any} */ done) {
    try {
      const p = projects.readProject(projectsDir, id);
      projects.updateProject(projectsDir, id, { importReadings: { ...(p.importReadings || {}), [reading]: done } });
    } catch { /* the project was removed */ }
  }

  // #582 + #74: the projects whose analysis was asked for: only their docs reading may pay its AI turn
  const paid = new Set();
  const paysDocs = (/** @type {string} */ id, /** @type {string} */ reading) => reading === 'docs' && paid.has(id);

  // one reading in the background: running, then done with its facts (saved) or failed; never rejects. A docs reading
  // that ended by code while the analysis was asked for reads again with its AI turn.
  async function runReading(/** @type {string} */ id, /** @type {string} */ reading, /** @type {string} */ folder, quiet = false) {
    setReading(id, reading, { status: 'running' }, quiet);
    const paying = paysDocs(id, reading);
    try {
      const project = projectOf(id);
      const out = await readings[reading]({ projectId: id, folder, fromFiles: project?.fromFiles === true, paid: paying, project });
      const facts = Array.isArray(out?.facts) ? out.facts : [];
      if (!states.get(id)) return;
      const done = { status: 'done', facts, ...(out?.turn ? { turn: out.turn } : {}) };
      saveReading(id, reading, done);
      setReading(id, reading, done, quiet);
      if (!paying && paysDocs(id, reading)) await runReading(id, reading, folder, quiet);
    } catch (e) {
      setReading(id, reading, { status: 'failed', error: e instanceof Error ? e.message : String(e) }, quiet);
    }
  }

  // #582 + #74: the analysis was asked for: the docs reading's AI turn runs once (a reading done by code reads again,
  // one running or not started yet pays when it runs; a turn kept on the record is not paid twice)
  function askDocs(/** @type {string} */ id) {
    const s = states.get(id);
    const p = projectOf(id);
    if (!s || !p || paid.has(id)) return;
    paid.add(id);
    const docs = s.readings?.docs;
    if (docs?.status === 'done' && !docs.turn) runReading(id, 'docs', p.folder);
  }

  // every reading not done yet starts, each on its own (none waits for another, a wizard step or analyze());
  // quiet: a finished project restored at startup reads without telling an onboarding screen nobody has open (#198)
  function startReadings(/** @type {string} */ id, /** @type {{ quiet?: boolean }} */ { quiet = false } = {}) {
    const s = states.get(id);
    const p = projectOf(id);
    if (!s || !p) return;
    for (const r of READINGS) {
      if (!['done', 'running'].includes(s.readings?.[r]?.status)) runReading(id, r, p.folder, quiet);
    }
  }

  return { askDocs, readingsOf, startReadings };
}

module.exports = {
  codeReadings,
  createReadings,
  missingTools,
  missingToolsError,
  questionsOf,
  skipPaid,
  skippedReadings,
  withQuestions,
};
