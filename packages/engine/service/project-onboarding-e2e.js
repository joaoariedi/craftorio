// @ts-check
// The E2E hooks of a simulated onboarding (areas/project-onboarding.js), moved out of the area to keep it under the
// file-size cap (#600). Each one acts only in a simulated run (engine/simulation.js), from the environment variables the
// E2E steps set (features/steps/onboarding.steps.js, project-wizard-101-102-103.steps.js); outside one they do nothing.

const simulation = require('../engine/simulation');
const { clientError } = require('./common');

// an E2E hook's comma-separated list of names (the environment variable named)
const listed = (/** @type {string} */ name) => String(process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean);

// #719: in a simulated run a tool is installed unless CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS names it, so the
// machine's PATH never decides a test; outside one → null (the caller looks at PATH)
const e2eToolInstalled = (/** @type {string} */ tool) => (simulation.simulationOnly() ? !listed('CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS').includes(tool) : null);

// #725: the jobs named in CRAFTORIO_E2E_ONBOARDING_HOLD never end, those in CRAFTORIO_E2E_ONBOARDING_FAIL throw
function e2eJobs(/** @type {Record<string, (input: any) => Promise<any>>} */ jobs) {
  if (!simulation.simulationOnly()) return jobs;
  const hold = listed('CRAFTORIO_E2E_ONBOARDING_HOLD');
  const fail = listed('CRAFTORIO_E2E_ONBOARDING_FAIL');
  if (!hold.length && !fail.length) return jobs;
  return Object.fromEntries(Object.entries(jobs).map(([name, run]) => [name, async (/** @type {any} */ input) => {
    if (hold.includes(name)) return new Promise(() => {});
    if (fail.includes(name)) throw new Error(`The simulated ${name} failed (e2e).`);
    return run(input);
  }]));
}

// #74: (simulation.js e2eOnboardingCosts) a job named there acts as a paid one with that cost, the profile as one the
// Oracle completes only once the analysis is asked for
function e2eCosts(/** @type {Record<string, (input: any) => Promise<any>>} */ jobs) {
  const costs = simulation.e2eOnboardingCosts();
  if (!costs) return jobs;
  return Object.fromEntries(Object.entries(jobs).map(([name, run]) => [name, async (/** @type {any} */ input) => {
    const result = await run(input);
    if (!Number.isFinite(costs[name])) return result;
    const paid = { ...result, simulated: false };
    return name === 'profile' && !input.oracle ? { ...paid, needsOracle: true } : { ...paid, costUsd: costs[name], cost_usd: costs[name] };
  }]));
}

// #731: CRAFTORIO_E2E_CITY_PLAN_FAIL=1 makes the projectMap job's city plan throw before the Oracle's report
function e2eCityPlan() {
  if (simulation.simulationOnly() && process.env.CRAFTORIO_E2E_CITY_PLAN_FAIL === '1') throw new Error('The simulated city plan failed (e2e).');
}

// #101: CRAFTORIO_E2E_ONBOARDING_ANALYZE_REFUSE=1 makes analyze() refuse before starting anything
function e2eAnalyzeRefuse() {
  if (simulation.simulationOnly() && process.env.CRAFTORIO_E2E_ONBOARDING_ANALYZE_REFUSE === '1') throw clientError('The simulated analysis was refused (e2e).');
}

// #724 #743: the clone is not one of those jobs (follow() awaits projects.cloneJob): CRAFTORIO_E2E_ONBOARDING_HOLD=clone
// keeps it cloning, CRAFTORIO_E2E_ONBOARDING_CLONE_DELAY_MS slows it
function e2eCloneWait() {
  if (!simulation.simulationOnly()) return null;
  if (listed('CRAFTORIO_E2E_ONBOARDING_HOLD').includes('clone')) return new Promise(() => {});
  const ms = Number(process.env.CRAFTORIO_E2E_ONBOARDING_CLONE_DELAY_MS);
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : null;
}

// #718: a site's integration publishes without CI files. The E2E uses the same deployment API response as the reader.
function e2eImportDeployments(/** @type {string[]} */ args) {
  if (!simulation.simulationOnly() || process.env.CRAFTORIO_E2E_IMPORT_DEPLOYMENTS !== '1') return null;
  const route = args.find((arg) => arg.startsWith('repos/e2e-owner/deployed-site/'))?.split('/').slice(3).join('/');
  const commit = (/** @type {number} */ i) => i.toString(16).padStart(40, '0');
  const response = (/** @type {any} */ data) => ({ ok: true, out: JSON.stringify(data) });
  if (route === 'commits?sha=main&per_page=3') return response([37, 36, 35].map((i) => ({ sha: commit(i) })));
  if (/^deployments\/\d+\/statuses\?/.test(route || '')) return response([{ state: 'success' }]);
  if (route !== 'deployments?per_page=100&page=1') return null;
  const creator = { login: 'vercel[bot]' };
  return response([
    ...Array.from({ length: 37 }, (_, i) => ({ id: i + 1, sha: commit(i + 1), ref: 'main', environment: 'Production', creator })),
    { id: 38, ref: 'refs/pull/1/head', environment: 'Preview', creator },
  ]);
}

module.exports = {
  e2eAnalyzeRefuse,
  e2eCityPlan,
  e2eCloneWait,
  e2eCosts,
  e2eImportDeployments,
  e2eJobs,
  e2eToolInstalled,
};
