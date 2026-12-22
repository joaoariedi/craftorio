// @ts-check
// #107: an import refused before anything is created (areas/project-onboarding.js start), moved here by #721 (the area's
// size): accessReason(access), the reason of an access check that did not reach the repository (also the Projects
// channel's, channels/projects.js), and refusedImport(access, cli, jobs), the answer the wizard words. #721: a folder
// holding other git repositories (folder-import.js, cause nested-repository) answers them in `nested`, so the wizard
// says the refusal in the interface language.

// the reason of an access check that did not reach the repository: git's own last fatal: / remote: / ERROR: line
// (not the hint lines "Please make sure…" / "and the repository exists." under it), else its last line; no-git and no-network
// (no message of their own in the wizard) lead with a sentence. #107: the three causes (repo-not-found |
// repo-no-access | not-a-git-repo) are worded by the wizard in the interface language, git's line is the detail
/** @type {Record<string, string>} */
const ACCESS_LEADS = {
  'no-git': 'Git is not installed, so the repository cannot be cloned. Install git and retry.',
  'no-network': 'The repository could not be reached: check the network connection and retry.',
};

/** @param {{ status?: string, message?: string }} access @returns {string | undefined} */
function accessReason(access) {
  const lines = String(access.message || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const detail = lines.filter((l) => /^(fatal|remote|error):/i.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '';
  const lead = ACCESS_LEADS[String(access.status)];
  if (!lead) return detail || undefined;
  return detail ? `${lead} (${detail})` : lead;
}

/**
 * #107: the answer to an import refused before anything is created (no project, no folder in repos/): no projectId, its
 * cause as the code (repo-not-found | repo-no-access | not-a-git-repo | no-network | no-git | folder-too-large |
 * nested-repository…), every job waiting but the clone (skipped), and `cli` the check of gh / glab for the URL's
 * provider (the wizard's warning shows next to the error); #721: `nested`, the repositories a refused folder holds.
 * @param {any} access @param {object | null} cli @param {string[]} jobs
 */
function refusedImport(access, cli, jobs) {
  return {
    status: 'failed',
    code: access.cause || access.status,
    reason: accessReason(access),
    ...(Array.isArray(access.nested) ? { nested: access.nested.map(String) } : {}),
    jobs: { ...Object.fromEntries(jobs.map((j) => [j, { status: 'waiting' }])), clone: { status: 'skipped' } },
    cli,
  };
}

module.exports = { accessReason, refusedImport };
