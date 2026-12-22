// #246 characterization, before each front module gets one typed entry: what the page, `npm run check`'s
// `layers` rule and the page typecheck do today, pinned above the contract the refactor changes (the entries,
// packages/contract/page-globals.js, fronts/modules.json's `globals`, scripts/layers.js's exports).
// Seams: the whole page run in a vm (packages/ui-kit/test/renderer-app-harness.js loadApp), the `layers` rule
// of scripts/check.js (runChecks with that rule, `<rule>: <message>` lines) on a fixture repository, and
// `tsc --noEmit -p jsconfig.pages.json` (the posttypecheck script).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const { loadApp } = require('../packages/ui-kit/test/renderer-app-harness');
const { RULES, runChecks } = require('../scripts/check.js');

const LAYERS_RULE = RULES.filter(([name]) => name === 'layers');

// ---- the page's globals -------------------------------------------------------------------------------------

let app;
const page = () => {
  if (!app) app = loadApp();
  return app;
};

// #661: how many globals the page adds is not a test (every feature moved it); which module defines each is the
// `front-modules` rule's (fronts/modules.json `globals`, scripts/front-modules.js)
test('#246 the whole page runs without errors', () => {
  const full = page();
  assert.equal(full.errors.length, 0, full.errors.map((e) => `${e.script}: ${e.message}`).join('\n'));
});


