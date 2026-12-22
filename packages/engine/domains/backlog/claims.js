// @ts-check
// Claims on a shared issues pool: several tools (or teams) pick from one repository's issues, and each marks
// the issues it works with a `claimed:<who>` label and an assignee, so two never take the same one. Off by
// default (settings.backlogClaims.enabled). When on:
//   - the live roadmap's picker leaves out an issue another claim holds (a `claimed:*` label not ours);
//   - right before a roadmap item starts, an issue another claim holds is left out of it (it may have been
//     claimed since the item was planned), and each issue that starts gets our label and the signed-in account as
//     assignee, BEFORE the run starts: a claim that cannot be made stops the start (the roadmap pauses on it).
// GitLab gets the label only (no assignee).

const { adapterOf, cliTarget } = require('./issues');
const { isLocalRef } = require('@craftorio/shared/roadmap-model');

const CLAIM_PREFIX = 'claimed:';
const DEFAULT_LABEL = 'claimed:craftorio';

const labelName = (l) => String(l?.name ?? l);

/** The `backlogClaims` setting with its defaults: { enabled, label }. */
function claimSettings(settings) {
  const s = settings?.backlogClaims || {};
  const label = typeof s.label === 'string' && s.label.startsWith(CLAIM_PREFIX) && s.label.length > CLAIM_PREFIX.length
    ? s.label : DEFAULT_LABEL;
  return { enabled: s.enabled === true, label };
}

/** True when the issue carries a claim label that is not `ours`. */
function claimedElsewhere(issue, ours = DEFAULT_LABEL) {
  return (issue?.labels || []).map(labelName)
    .some((l) => l.toLowerCase().startsWith(CLAIM_PREFIX) && l.toLowerCase() !== String(ours).toLowerCase());
}

/**
 * Splits the issues an item would start with: `keep` the ones it may start, `taken` the ones another claim holds
 * (with a warning each). With claims off, every issue is kept.
 * @returns {{ keep: object[], taken: object[], warnings: string[] }}
 */
function claimableIssues(issues, claims) {
  if (!claims?.enabled) return { keep: [...issues], taken: [], warnings: [] };
  const keep = [];
  const taken = [];
  for (const i of issues) (claimedElsewhere(i, claims.label) ? taken : keep).push(i);
  const warnings = taken.map((i) => `Issue #${i.number} left out: another claim holds it (${(i.labels || [])
    .map(labelName).filter((l) => l.toLowerCase().startsWith(CLAIM_PREFIX)).join(', ')}).`);
  return { keep, taken, warnings };
}

/**
 * Claims `issues` on the platform: our label, then (GitHub) the signed-in account as assignee. Runs before the
 * run starts; the first failure throws, naming the issue, so nothing starts on an unclaimed issue.
 * `exec(cli, args)` resolves to stdout (issues.execCli).
 */
async function claimIssues({ issues, platform, repo, label = DEFAULT_LABEL, exec }) {
  const adapter = adapterOf(platform);
  if (!adapter) throw new Error(`Claim: no issue platform "${platform}" to claim on.`);
  const target = cliTarget(platform, repo);
  let login = null;
  if (platform === 'github') {
    login = String(await exec('gh', ['api', 'user', '--jq', '.login'])).trim();
    if (!/^[A-Za-z0-9-]+$/.test(login)) throw new Error(`Claim: the signed-in GitHub account could not be read (got "${login}").`);
  }
  for (const i of issues) {
    const n = String(Number(i.number));
    try {
      const add = adapter.issueLabelCommand({ target, n, label, add: true });
      await exec(add.cli, add.args);
      if (login) {
        const assign = adapter.issueApiCommand(target, n, ['--method', 'POST'], '/assignees', ['-f', `assignees[]=${login}`]);
        await exec(assign.cli, assign.args);
      }
    } catch (e) {
      throw new Error(`Claim of issue #${n} failed, the run was not started: ${e.message}`);
    }
  }
  return { login, claimed: issues.map((i) => i.number) };
}

/**
 * The claim a roadmap start makes, after its split (claimableIssues): only with claims on, for a real run on a
 * repository's platform, and never for a local issue. Throws like claimIssues.
 * @returns {Promise<{ login: string | null, claimed: number[] } | null>} null when nothing was claimed
 */
async function claimForStart({ issues, claims, mock, fromPlatform, platform, repo, exec }) {
  if (!claims?.enabled || mock || !fromPlatform || !repo) return null;
  const onPlatform = issues.filter((i) => !isLocalRef(i));
  if (!onPlatform.length) return null;
  return claimIssues({ issues: onPlatform, platform, repo, label: claims.label, exec });
}

module.exports = {
  CLAIM_PREFIX,
  claimableIssues,
  claimedElsewhere,
  claimForStart,
  claimIssues,
  claimSettings,
  DEFAULT_LABEL,
};
