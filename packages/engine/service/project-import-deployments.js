// @ts-check
// #718: read platform deployments through the onboarding CLI boundary. For each environment missing evidence,
// read production branch checks or sample pull requests for deployment integrations. No repository is changed.

const { parseRepoUrl, projectPlatform } = require('@craftorio/shared/platforms');

const MAX_PAGES = 3;
const PER_PAGE = 100;
const SAMPLE_PULLS = 5;
const STATUS_BATCH = 12;
const STATUS_LIMIT = 100;
const CADENCE_COMMITS = 3;
const DEPLOYMENT_BUDGET_MS = 8000;
const CHECK_BUDGET_MS = 5000;
const REQUEST_TIMEOUT_MS = 5000;

/** @param {any} value @returns {any[]} */
const list = (value) => Array.isArray(value) ? value : [];
const branchOf = (/** @type {any} */ ref) => String(ref || '').replace(/^refs\/heads\//, '');

function providerOf(/** @type {any} */ actor) {
  const label = String(actor?.slug || actor?.login || actor?.username || '').toLowerCase();
  if (/^vercel(?:\[bot\]|-bot|-integration)?$/.test(label)) return 'Vercel';
  if (/^netlify(?:\[bot\]|-bot|-integration)?$/.test(label)) return 'Netlify';
  return null;
}

function publicationOf(/** @type {any} */ row, /** @type {string} */ branch, /** @type {any} */ environment) {
  const ref = branchOf(row?.ref);
  const tier = String(environment?.tier || row?.environment?.tier || '');
  const name = String(environment?.name || row?.environment?.name || row?.environment || '');
  const provider = providerOf(row?.performed_via_github_app || row?.creator || row?.user);
  if (ref === branch && ([tier, name].some((x) => /^prod(?:uction)?(?:$|[\s/_-])/i.test(x)) || row?.production_environment === true)) return { kind: 'production', provider };
  if (ref && ref !== branch && /^(preview|review)(?:$|[\s/_-])/i.test(name)) return { kind: 'preview', provider };
  return null;
}

function botCheck(/** @type {any} */ check) {
  if (!['success', 'succeeded'].includes(String(check?.conclusion || check?.state || check?.status))) return null;
  if (/\b(skipped|ignored|cancelled|canceled)\b/i.test(`${check.name || ''} ${check.description || ''}`)) return null;
  return providerOf(check.app || check.creator || check.author);
}

function botPreview(/** @type {any} */ comment) {
  if (!/\b(?:deploy preview|preview deployment|preview url|visit preview|preview ready)\b/i.test(String(comment?.body || ''))) return null;
  return providerOf(comment.user || comment.author);
}

/** @typedef {{ args: string[] }} Command */
/** @typedef {{ kind: string, provider: string|null, id: number, sha?: string }} Publication */
/** @typedef {(command: Command) => Promise<any>} Query */
/** @typedef {(provider: string, args: string[], options: { timeout: number }) => Promise<{ ok: boolean, out: string }>} PlatformCli */

/** @param {string} provider @param {PlatformCli} cli @param {number} budgetMs @returns {Query} */
function boundedQuery(provider, cli, budgetMs) {
  const deadline = performance.now() + budgetMs;
  return async (command) => {
    const timeout = Math.min(REQUEST_TIMEOUT_MS, Math.floor(deadline - performance.now()));
    if (timeout <= 0) return null;
    let timer;
    try {
      const call = cli(provider, command.args, { timeout });
      /** @type {Promise<null>} */
      const expired = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeout); });
      const answer = await Promise.race([call, expired]);
      return answer?.ok ? JSON.parse(answer.out) : null;
    } catch { return null; } finally { clearTimeout(timer); }
  };
}

/** A successful deployment can later become inactive when replaced by a newer one. */
function deployed(/** @type {any} */ result) {
  const [latest, ...earlier] = list(result);
  return latest?.state === 'success' || (latest?.state === 'inactive' && earlier.some((status) => status?.state === 'success'));
}

/** @param {Publication[]} candidates @param {(id: number) => Promise<any>} statuses */
async function confirmedDeployments(candidates, statuses) {
  const valid = candidates.filter(({ id }) => Number.isSafeInteger(id) && id > 0);
  const unique = new Map(valid.map((p) => [p.id, p]));
  const pending = [...unique.values()].slice(0, STATUS_LIMIT);
  let sampled = unique.size > STATUS_LIMIT || valid.length !== candidates.length;
  const confirmed = [];
  for (let i = 0; i < pending.length; i += STATUS_BATCH) {
    const batch = pending.slice(i, i + STATUS_BATCH);
    const results = await Promise.all(batch.map((p) => statuses(p.id)));
    if (results.some((result) => !Array.isArray(result))) sampled = true;
    confirmed.push(...batch.filter((_, index) => deployed(results[index])));
  }
  return { publications: confirmed, sampled };
}

/** @param {Publication[]} production @param {() => Promise<any>} commits */
async function deploysEachCommit(production, commits) {
  const deployedShas = new Set(production.map((p) => p.sha).filter(Boolean));
  if (deployedShas.size < CADENCE_COMMITS) return false;
  const newest = new Set(list(await commits()).slice(0, CADENCE_COMMITS).map((c) => c?.sha || c?.id).filter(Boolean));
  return newest.size === CADENCE_COMMITS && [...newest].every((sha) => deployedShas.has(sha));
}

/** @param {any} platform @param {NonNullable<ReturnType<typeof parseRepoUrl>>} target @param {string} branch @param {Query} query */
async function deploymentRecords(platform, target, branch, query) {
  const rows = [];
  let sampled = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await query(platform.deploymentCommand(target, page));
    if (!Array.isArray(batch)) { sampled = true; break; }
    rows.push(...batch);
    if (batch.length < PER_PAGE) break;
    if (page === MAX_PAGES) sampled = true;
  }
  const environments = rows.length && platform.deploymentEnvironmentsCommand ? await query(platform.deploymentEnvironmentsCommand(target)) : [];
  if (!Array.isArray(environments)) sampled = true;
  const byId = new Map(list(environments).map((env) => [env.id, env]));
  const candidates = rows.flatMap((row) => {
    const publication = publicationOf(row, branch, byId.get(row?.environment?.id));
    return publication ? [{ ...publication, id: row.id, sha: row.sha }] : [];
  });
  // GitLab filters successful deployments in its list request. GitHub needs each record's status history.
  if (!platform.deploymentStatusesCommand) return { publications: candidates, sampled };
  const checked = await confirmedDeployments(candidates, (id) => query(platform.deploymentStatusesCommand(target, id)));
  return { publications: checked.publications, sampled: sampled || checked.sampled };
}

/** @param {any} platform @param {NonNullable<ReturnType<typeof parseRepoUrl>>} target @param {(ref: string) => Promise<any[]>} checks @param {Query} query */
async function hasBotPreviews(platform, target, checks, query) {
  const requests = await query(platform.deploymentPullsCommand(target));
  const previews = await Promise.all(list(requests).slice(0, SAMPLE_PULLS).map(async (pull) => {
    const number = Number(pull?.number ?? pull?.iid);
    const sha = pull?.head?.sha || pull?.sha;
    if (!Number.isSafeInteger(number) || number <= 0 || typeof sha !== 'string' || !/^[a-f0-9]{7,64}$/i.test(sha)) return false;
    const [runs, comments] = await Promise.all([checks(sha), query(platform.deploymentCommentsCommand(target, number))]);
    return runs.some(botCheck) || list(comments).some(botPreview);
  }));
  return previews.some(Boolean);
}

/** @param {{ repo?: string, platform?: string }} project @param {string} branch @param {PlatformCli} cli @param {{ budgetMs?: number }} [options] */
async function readDeployments(project, branch, cli, { budgetMs = DEPLOYMENT_BUDGET_MS } = {}) {
  const target = parseRepoUrl(project.repo);
  const platform = projectPlatform(project);
  if (!target || !platform?.deploymentCommand || !/^[\w.-]+(?:\/[\w.-]+)+$/.test(target.path)) return null;
  const query = boundedQuery(platform.id, cli, budgetMs);
  const { publications, sampled } = await deploymentRecords(platform, target, branch, query);
  const production = publications.filter((p) => p.kind === 'production');
  const hasPreviews = publications.some((p) => p.kind === 'preview');
  const providers = new Set(production.map((p) => p.provider));

  const checkQuery = boundedQuery(platform.id, cli, CHECK_BUDGET_MS);
  const checks = async (/** @type {string} */ ref) => (await Promise.all(platform.deploymentChecksCommands(target, ref).map(checkQuery)))
    .flatMap((result) => list(result?.check_runs || result?.statuses || result));
  const [perMerge, mainChecks, botPreviews] = await Promise.all([
    deploysEachCommit(production, () => query(platform.deploymentCommitsCommand(target, branch, CADENCE_COMMITS))),
    production.length ? [] : checks(branch),
    !hasPreviews && hasBotPreviews(platform, target, checks, checkQuery),
  ]);
  const mainBot = mainChecks.filter((c) => !/\bpreview\b/i.test(String(c?.name || c?.context || ''))).map(botCheck).find(Boolean);
  const count = production.length || (mainBot ? 1 : 0);
  const previews = hasPreviews || botPreviews;
  if (!count && !previews) return null;
  const previewSource = hasPreviews ? 'deployments' : 'checks';
  const source = production.length ? 'deployments' : mainBot ? 'checks' : previewSource;
  return {
    production: count, provider: production.length ? (providers.size === 1 ? production[0].provider : null) : mainBot || null, previews, source,
    ...(previews && previewSource !== source ? { previewSource } : {}),
    ...(production.length && sampled ? { sampled: true } : {}),
    ...(perMerge ? { cadence: 'per-merge' } : {}),
  };
}

module.exports = { readDeployments };
