// Simulation-only guard for automated checks (npm test, scripts/smoke.js, CI, tests that create a
// service): with CRAFTORIO_SIMULATION_ONLY=1 nothing may call a real model. The service refuses
// real runs and CLI terminals, and providers.runTurn refuses any non-mock provider as the last line
// of defence for code paths that bypass the service.

const ENV = 'CRAFTORIO_SIMULATION_ONLY';

function simulationOnly(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env[ENV] || '').trim());
}

// Throws when simulation-only is on; `what` says what was refused ("a real run", "the claude CLI").
function refuseReal(what) {
  if (simulationOnly()) throw new Error(`Simulation only (${ENV}=1): refusing to start ${what}. Automated checks never call real models; start the run as a simulation (mock: true).`);
}

// #535: the Oracle drills (scripts/oracle-drills.js) start their engine with simulation-only on and
// CRAFTORIO_ORACLE_DRILL=1: the Oracle's own turns call its model, everything else (the runs, the Product Owner,
// the Supervisor, gh / glab) stays simulated. Alone, without simulation-only, the variable does nothing.
const DRILL_ENV = 'CRAFTORIO_ORACLE_DRILL';
const oracleDrill = (env = process.env) => simulationOnly(env) && String(env[DRILL_ENV] || '').trim() === '1';

/** Whether the Oracle answers simulated whatever it is asked: simulation-only, outside a drill. */
const oracleSimulated = (env = process.env) => simulationOnly(env) && !oracleDrill(env);

/** refuseReal for the Oracle's own turns: a drill lets them through. */
function refuseRealOracle(what) {
  if (!oracleDrill()) refuseReal(what);
}

// The ids listed in an E2E hook variable <name>=<id>[,<id>] (none outside simulation)
const idsOf = (name, env) => (simulationOnly(env) ? String(env[name] || '').split(',').map((s) => s.trim()).filter(Boolean) : []);

// #740, #49: the CLIs the E2E hook CRAFTORIO_E2E_CLI_MISSING=<id>[,<id>] makes missing (none outside
// simulation): domains/machine/simulated-clis.js for the probes, secret-scan.js for a run's gitleaks
const missingIds = (env = process.env) => idsOf('CRAFTORIO_E2E_CLI_MISSING', env);

// #97: the CLIs the E2E hooks CRAFTORIO_E2E_CLI_READY=<id>[,<id>] (installed and signed in) and
// CRAFTORIO_E2E_CLI_SIGNED_OUT=<id>[,<id>] (installed, not signed in) simulate (none outside simulation):
// domains/machine/simulated-clis.js for the probes
const readyIds = (env = process.env) => idsOf('CRAFTORIO_E2E_CLI_READY', env);
const signedOutIds = (env = process.env) => idsOf('CRAFTORIO_E2E_CLI_SIGNED_OUT', env);

// #795: the E2E hook of a simulated run (fronts/build/features/steps/run-chat-orchestrator.steps.js):
// CRAFTORIO_E2E_SUITE_DELAY_MS with CRAFTORIO_E2E_SUITE_DELAY_STEP=<step id> keeps that suite step's
// simulated round running that long (suite-step.js runSuite, its log header written); null otherwise
function e2eSuiteDelay(stepId, signal, env = process.env) {
  const ms = Number(env.CRAFTORIO_E2E_SUITE_DELAY_MS);
  if (!stepId || !(ms > 0) || env.CRAFTORIO_E2E_SUITE_DELAY_STEP !== stepId || !simulationOnly(env)) return null;
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; } // the run stopped before the step began
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener?.('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

// #344: the E2E hooks of the simulated mockup designer (fronts/plan/features/steps/mockups.steps.js, its turn in
// packages/engine/fronts/plan/domains/mockup-designer.js): CRAFTORIO_E2E_DESIGNER_DELAY_MS=<ms>, how long each
// simulated turn takes (0 otherwise); CRAFTORIO_E2E_DESIGNER_FAIL=<n>, how many first simulated turns of the
// process' life fail (0 otherwise)
function e2eDesignerDelayMs(env = process.env) {
  const ms = Number(env.CRAFTORIO_E2E_DESIGNER_DELAY_MS);
  return ms > 0 && simulationOnly(env) ? ms : 0;
}
function e2eDesignerFail(env = process.env) {
  const n = Number.parseInt(String(env.CRAFTORIO_E2E_DESIGNER_FAIL || ''), 10);
  return n > 0 && simulationOnly(env) ? n : 0;
}

// #74: the E2E hook of a simulated onboarding (features/steps/onboarding.steps.js):
// CRAFTORIO_E2E_ONBOARDING_COSTS=<JSON { profile, projectMap }>, what each analysis is estimated at and records as
// its cost, with no model call (areas/project-onboarding.js, areas/workflow-interview.js, architecture:estimate); null otherwise
function e2eOnboardingCosts(env = process.env) {
  if (!simulationOnly(env) || !env.CRAFTORIO_E2E_ONBOARDING_COSTS) return null;
  try {
    const costs = JSON.parse(env.CRAFTORIO_E2E_ONBOARDING_COSTS);
    return costs && typeof costs === 'object' ? costs : null;
  } catch { return null; }
}

// #166: the E2E hook of a simulated run's dependency check (fronts/build/features/steps/run-dependency-guard.steps.js):
// CRAFTORIO_E2E_DEPENDENCY_CHANGES=<JSON [{ name, version, from, direct, reason, registry: { publishedDaysAgo,
// weeklyDownloads, maintainerChangedDaysAgo, signatures, advisories, installScript }, alternatives }]>, what the
// simulated developer changed and what the registry and OSV answer, with no network (machine-actions.js
// simulated().dependencyCheckInputs); null otherwise (the simulated step is skipped)
function e2eDependencyChanges(env = process.env) {
  if (!simulationOnly(env) || !env.CRAFTORIO_E2E_DEPENDENCY_CHANGES) return null;
  try {
    const changes = JSON.parse(env.CRAFTORIO_E2E_DEPENDENCY_CHANGES);
    return Array.isArray(changes) ? changes.filter((c) => c && typeof c.name === 'string' && c.version) : null;
  } catch { return null; }
}

// #171: the E2E hook of the stable release check (features/steps/release-update.steps.js):
// CRAFTORIO_E2E_RELEASE_CHECK=<JSON { branch, version, changelog }>, the checkout's branch and what origin/stable
// carries, answered with no git (domains/workspace/release-check.js checkSimulated); null otherwise
function e2eReleaseCheck(env = process.env) {
  if (!simulationOnly(env) || !env.CRAFTORIO_E2E_RELEASE_CHECK) return null;
  try {
    const answer = JSON.parse(env.CRAFTORIO_E2E_RELEASE_CHECK);
    return answer && typeof answer === 'object' ? answer : null;
  } catch { return null; }
}

// #79: the E2E hook of a simulated run (features/steps/79-84-import-push-and-kind.steps.js):
// CRAFTORIO_E2E_CI_NO_PR=<reason> makes the CI step (fragments/pr-pipeline.yaml `ci`) answer that it opened no
// pull request, failed for an infra reason with <reason> as its log (providers.js mockAnswer); null otherwise
function e2eCiNoPr(env = process.env) {
  const reason = String(env.CRAFTORIO_E2E_CI_NO_PR || '').trim();
  if (!reason || !simulationOnly(env)) return null;
  return { pr_url: '', pr_number: 0, ci_status: 'failed', failure_class: 'infra', failure_log: reason };
}

// #79: the E2E hook of a simulated import: CRAFTORIO_E2E_GIT_PUSH=0 makes the clone's push check fail as git does
// without credentials, until the simulated `gh auth setup-git` (areas/project-onboarding.js); null otherwise
function e2eGitPush(env = process.env) {
  const hook = env.CRAFTORIO_E2E_GIT_PUSH;
  return simulationOnly(env) && (hook === '0' || hook === '1') ? hook === '1' : null;
}

// #198: the E2E hook of a simulated import: CRAFTORIO_E2E_GIT_SSH=1 says this computer has an SSH key the git host
// accepts (the push check's SSH probe works, the clone reads SSH); '0': no SSH key (HTTPS); null otherwise (unset,
// outside simulation: SSH is not simulated, a push check's probe is refused)
function e2eGitSsh(env = process.env) {
  const hook = env.CRAFTORIO_E2E_GIT_SSH;
  return simulationOnly(env) && (hook === '0' || hook === '1') ? hook === '1' : null;
}

// #196: the E2E hook CRAFTORIO_E2E_PLATFORM=<linux|darwin|win32> makes the engine answer as that platform for the
// install methods (fronts/analyser/channels/security.js), whatever machine runs the suite; process.platform otherwise
/** @returns {NodeJS.Platform} */
function e2ePlatform(env = process.env) {
  const hook = /** @type {NodeJS.Platform} */ (String(env.CRAFTORIO_E2E_PLATFORM || '').trim());
  return simulationOnly(env) && ['darwin', 'linux', 'win32'].includes(hook) ? hook : process.platform;
}

// #196: the E2E hook CRAFTORIO_E2E_TOOL_DOWNLOAD_ERROR=<message> makes the simulated tool download fail with it; null otherwise
function e2eDownloadError(env = process.env) {
  const message = String(env.CRAFTORIO_E2E_TOOL_DOWNLOAD_ERROR || '').trim();
  return message && simulationOnly(env) ? message : null;
}

module.exports = {
  DRILL_ENV,
  e2eCiNoPr,
  e2eDependencyChanges,
  e2eDesignerDelayMs,
  e2eDesignerFail,
  e2eDownloadError,
  e2eGitPush,
  e2eGitSsh,
  e2eOnboardingCosts,
  e2ePlatform,
  e2eReleaseCheck,
  e2eSuiteDelay,
  ENV,
  missingIds,
  oracleDrill,
  oracleSimulated,
  readyIds,
  refuseReal,
  refuseRealOracle,
  signedOutIds,
  simulationOnly,
};
