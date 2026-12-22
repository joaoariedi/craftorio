// @ts-check
// The light path of a Feature run (#148): a small issue without screens skips warm_up,
// developer_screenshots, build and evidence, and keeps the tests, the rule check, the secret scan, the
// review, the suite and verify_change. One rule for the `light_path` template filter (the `when:`
// of workflows/feature.yaml and the AI Development heroes) and the run's notices (run/setup.js).
// - lightPath(inputs, vars, files, dir) -> { light, reason }: the `route` input decides (full | light | auto,
//   auto when absent); auto takes the light path for an issue of complexity 1 or 2 (the `complexity`
//   input, 0: unknown, the full path) whose change touches no UI folder: neither the issue's
//   `## Expected files` (inputs.task, expected-files.js) nor `files` (an agent step's files_changed) are
//   UI files of `dir` (project-pages.js changedUiFiles: under inputs.ui_folders, or a script or stylesheet that a
//   page loads, #576; `dir`: the run's worktree, else the project's folder). #576: in doubt, the full path: auto
//   with no UI folder known never takes the light one (a back end too). A change that turns out to touch a UI
//   folder goes back to the full path for good: run/setup.js decideAfterStep sets `vars.light_path:
//   full`, which this rule reads (the filter and the log read the same source, and a resume or a
//   recovery restores it with the run's vars).
// - skippedSteps(inputs), internal: the steps the light path skips, as the notice says them (warm_up only when
//   the run starts with the tests: a code-first run starts at warm_up).

'use strict';

const { uiFolders } = require('@craftorio/shared/ui-files');
const { parseExpectedFiles } = require('./expected-files');
const { changedUiFiles } = require('./project-pages');

/**
 * The steps the light path skips, said in the run's notice.
 * @param {any} inputs
 * @returns {string}
 */
function skippedSteps(inputs) {
  const steps = inputs?.test_order === 'code_first' ? 'developer_screenshots' : 'warm_up, developer_screenshots';
  return `${steps}, build and evidence are skipped`;
}

/**
 * Whether the run takes the light path, and why (said in the run's log).
 * @param {any} inputs the run's inputs (route, complexity, ui_folders, repo_path, task, test_order)
 * @param {any} [vars] the run's vars (`light_path: full` once a change touched a UI folder)
 * @param {string[]} [files] the files an agent step changed, checked too
 * @param {string | null} [dir] the checkout the files are in (the project's folder when absent)
 * @returns {{ light: boolean, reason: string }}
 */
function lightPath(inputs, vars, files, dir = inputs?.repo_path) {
  const route = String(inputs?.route || 'auto');
  const complexity = Number(inputs?.complexity) || 0;
  if (route === 'full') return { light: false, reason: 'full path (route: full): every step runs' };
  if (route === 'light') return { light: true, reason: `light path (route: light${complexity ? `, complexity ${complexity}` : ''}): ${skippedSteps(inputs)}` };
  if (!complexity) return { light: false, reason: 'full path: complexity unknown (the complexity input is 0)' };
  if (complexity > 2) return { light: false, reason: `full path: complexity ${complexity} (the light path is for 1-2)` };
  if (vars?.light_path === 'full') return { light: false, reason: `full path: complexity ${complexity}, but an earlier change touched a UI folder` };
  if (!uiFolders(inputs?.ui_folders).length) return { light: false, reason: `full path: complexity ${complexity}, but no UI folder is known, so a change to a screen cannot be told` };
  const ui = changedUiFiles(dir, [...parseExpectedFiles(inputs?.task), ...(files || []).map(String)], inputs?.ui_folders);
  if (ui.length) return { light: false, reason: `full path: complexity ${complexity}, but the change touches a UI folder or what a page loads (${ui.slice(0, 3).join(', ')})` };
  return { light: true, reason: `light path: complexity ${complexity} (1-2), no UI folder in the change: ${skippedSteps(inputs)}` };
}

module.exports = {
  lightPath,
};
