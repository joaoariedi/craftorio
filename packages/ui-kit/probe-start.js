/* global api, esc, fmtDur, fmtUsd, state, t */
// @ts-check
// #627 Starting a probe (workflows/probe.yaml), shared by the offer after "Activate project"
// (fronts/build/views/projects/project-probe-offer.js) and the Probe screen
// (fronts/analyser/views/project/project-probe.js): the same words, the same choice, the same start. The launch that
// follows is the live runs' (run-queue.js RunQueue.launch). Its look: probe-start.css.
// - limitsText(limits): the last probe's time and cost (probe:report's `limits`), or that they are not known yet: a probe
//   that cost nothing was simulated, so its figures say nothing of a real one (never "$0");
// - pitchHtml(titleHtml): what the probe does, under the caller's title: it runs the project's tests, so never "read only";
// - choiceHtml(project, { checked, testid, compact }): the test pull request, off by default, in the platform's own
//   words; '' for a project without a remote repository, where none can be opened;
// - start({ project, openPr }) → the started run's id; throws the reason when nothing started (a refusal, or an answer
//   that asks for a confirmation). Simulated in simulation-only mode.

(function () {
  const FILE = 'probe.yaml';

  /** @param {{ known?: boolean, duration_ms?: number, cost_usd?: number } | null | undefined} limits */
  function limitsText(limits) {
    if (!limits?.known || !(Number(limits.cost_usd) > 0)) return t('probe_start.limits_unknown');
    return t('probe_start.limits', { time: fmtDur(limits.duration_ms), cost: fmtUsd(limits.cost_usd) });
  }

  const pitchHtml = (/** @type {string} */ titleHtml) => `${titleHtml}
    <p class="probe-what">${esc(t('probe_start.what'))}</p>
    <p class="probe-strong">${esc(t('probe_start.nothing_changed'))}</p>`;

  /** @param {any} project @param {{ checked?: boolean, testid: string, compact?: boolean }} options */
  function choiceHtml(project, { checked = false, testid, compact = false }) {
    if (!project?.repo) return '';
    const label = window.ImportRules.platformWords(t('probe_start.open_pr'), project.platform, project.repo);
    return `<label class="probe-choice${compact ? ' compact' : ''}">
      <input type="checkbox" data-testid="${esc(testid)}"${checked ? ' checked' : ''}>
      <span><span class="probe-choice-label">${esc(label)}</span><span class="probe-choice-note">${esc(t('probe_start.open_pr_note'))}</span></span></label>`;
  }

  /** @param {{ project: any, openPr?: boolean }} options @returns {Promise<string>} */
  async function start({ project, openPr = false }) {
    const inputs = { repo_path: project.folder, open_pr: !!project.repo && openPr };
    const out = await api.startRun({ file: FILE, projectId: project.id, mock: !!state.simulationOnly, inputs });
    // a question's answer may name a run (the one that kept its work): it is not a start
    if (out?.confirm || !out?.runId) throw new Error(out?.confirm || out?.error || t('probe_start.not_started'));
    return out.runId;
  }

  window.ProbeStart = {
    choiceHtml,
    limitsText,
    pitchHtml,
    start,
  };
})();
