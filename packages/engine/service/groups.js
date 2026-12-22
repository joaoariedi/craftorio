// @ts-check
// The service's feature groups (#179, step 7 of #172): every area of packages/engine/service/areas/ and every
// channel file of packages/engine/service/channels/ belongs to one group, by feature, and each group declares the
// groups whose areas it reads through `ctx` (`uses`). A group reads another's helper only through that declaration;
// a call into a group it does not declare is an optional call (`ctx.x?.()`), a hook the other group may answer,
// like a kernel file's call into a front (docs/agents/engine/fronts.md).
// - workspace: the open workspace, its index, notifications, settings, findings, the CLIs' setup (no other group);
// - runs: starting, listing, resuming and recovering runs, their gates, sessions, terminals, artifacts, usage and
//   budget, the base check, local pushes, the app update and the routing of recorded events (workspace only; backlog and projects are optional calls);
// - backlog: the backlog and the roadmap, chains, pipelines, releases, platform triggers, PR reviews and pulls;
// - projects: projects, onboarding, the Oracle and the product owner, workflows and the workflow interview.
// The whole composition (createService without `groups`) still loads every file of both folders by listing them,
// as before: the app, the server and the CLI use it. A partial one (`groups: ['runs']`, for tests) loads the named
// groups and the ones they declare, transitively (groupFiles). A file in no group, or in two, is listed by
// checkGroups, and groupFiles refuses a partial composition while that list is not empty. Known limit: backlog and projects declare each other and every group, so a partial composition of
// either loads the whole kernel; only workspace and runs are smaller.

'use strict';

const fs = require('fs');
const path = require('path');

/** @typedef {{ areas: string[], channels: string[], uses: string[] }} ServiceGroup */

/** @type {Record<string, ServiceGroup>} */
const GROUPS = {
  workspace: {
    areas: [
      'cli-setup',
      'engine-load',
      'engine-stalls',
      'findings',
      'index-db',
      'interface-language',
      'notifications',
      'settings',
      'workspace',
    ],
    channels: [
      'agents',
      'cli-setup',
      'findings',
      'notify',
      'pasted-images',
      'skills',
      'storage',
      'voice',
    ],
    uses: [],
  },
  runs: {
    areas: [
      'accounts',
      'app-update',
      'artifacts',
      'base-health',
      'budget',
      'chat-turns',
      'conflict-map',
      'events',
      'gates',
      'hotfix-verify',
      'insights',
      'keep-awake',
      'local-push',
      'phone-gates',
      'recover',
      'repository-workflows',
      'resume',
      'run-lists',
      'run-meta',
      'runs',
      'sessions',
      'terminals',
      'usage',
    ],
    channels: [
      'accounts',
      'analytics',
      'app',
      'app-update',
      'artifacts',
      'chat',
      'phonegates',
      'runs',
      'sessions',
      'usage',
    ],
    uses: [
      'workspace',
    ],
  },
  backlog: {
    areas: [
      'backlog',
      'backlog-watch',
      'chain',
      'live-roadmap',
      'pipelines',
      'pr-review',
      'pulls',
      'releases',
      'roadmap',
      'triggers',
    ],
    channels: [
      'backlog',
      'chain',
      'nightwatch',
      'pipelines',
      'pulls',
      'releases',
      'roadmap',
      'triggers',
    ],
    uses: [
      'projects',
      'runs',
      'workspace',
    ],
  },
  projects: {
    areas: [
      'oracle',
      'project-onboarding',
      'project-remove',
      'workflow-interview',
      'workflows',
    ],
    channels: [
      'onboarding',
      'product-owner',
      'projects',
      'workflows',
    ],
    uses: [
      'backlog',
      'runs',
      'workspace',
    ],
  },
};

// The named groups and every group they declare, transitively, in GROUPS' order. Refuses an unknown name.
/** @param {string[]} names */
function groupClosure(names) {
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) throw new Error('The service groups must be a list of group names.');
  const seen = new Set();
  const visit = (/** @type {string} */ name) => {
    if (seen.has(name)) return;
    if (!Object.hasOwn(GROUPS, name)) throw new Error(`No service group "${name}" (groups: ${Object.keys(GROUPS).join(', ')}).`);
    seen.add(name);
    for (const used of GROUPS[name].uses) visit(used);
  };
  for (const name of names) visit(name);
  return Object.keys(GROUPS).filter((g) => seen.has(g));
}

// What a partial composition loads: the file names (with .js) of the areas and the channels of the named groups and
// the ones they declare; null for the whole composition (no `names`). Refuses to build one while the groups and the
// folders disagree (checkGroups), so an area added in no group fails the partial composition instead of going missing.
/** @param {string[] | null | undefined} names */
function groupFiles(names) {
  if (names == null) return null;
  const closure = groupClosure(names);
  const drift = checkGroups();
  if (drift.length) throw new Error(`The service groups do not match service/areas and service/channels (packages/engine/service/groups.js):\n${drift.join('\n')}`);
  const groups = closure.map((g) => GROUPS[g]);
  return {
    groups: closure,
    areas: new Set(groups.flatMap((g) => g.areas).map((n) => `${n}.js`)),
    channels: new Set(groups.flatMap((g) => g.channels).map((n) => `${n}.js`)),
  };
}

// The files of the service's folders in no group or in more than one, and the names a group lists that are no file:
// [message]; empty when the groups cover the folders exactly.
/** @param {string} [serviceDir] */
function checkGroups(serviceDir = __dirname) {
  const out = [];
  for (const sub of /** @type {('areas' | 'channels')[]} */ (['areas', 'channels'])) {
    const files = fs.readdirSync(path.join(serviceDir, sub)).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3));
    for (const name of files) {
      const owners = Object.keys(GROUPS).filter((g) => GROUPS[g][sub].includes(name));
      if (owners.length !== 1) out.push(`service/${sub}/${name}.js is in ${owners.length ? `${owners.length} groups (${owners.join(', ')})` : 'no group'}`);
    }
    for (const [g, group] of Object.entries(GROUPS)) {
      for (const name of group[sub]) if (!files.includes(name)) out.push(`the group ${g} lists service/${sub}/${name}.js, which does not exist`);
    }
  }
  return out;
}

module.exports = {
  checkGroups,
  groupClosure,
  groupFiles,
  GROUPS,
};
