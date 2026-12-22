// #654 acceptance: the repository's house rules that lived only as tests (no focus() without
// preventScroll, #208; no platform literal outside the adapters, #351; …) are also rules of the check
// command (`npm run check`, scripts/check.js), so the developer sees them before it finishes instead of
// the suite failing an hour later. Each finding is one line that names the file and what to do. A
// finding a command fixes (a generated file) names that command as a `[fix: <command>]` suffix, so the
// engine's rule_check can run it and commit without a developer turn.
// Seam: scripts/check.js runChecks(root, rules) on a scratch root with planted files. The rules are
// found by what they report, not by their names: every rule but the slow `typecheck` runs (the existing
// rules report nothing on a scratch root, test/generated-files.test.js and the other rule tests).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RULES, runChecks } = require('../scripts/check');

function scratch(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-house-rules-654-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
  }
  return dir;
}

const fastRules = () => RULES.filter(([name]) => name !== 'typecheck');
const about = (lines, file) => lines.filter((l) => l.includes(file));

test('#654 a renderer focus() without { preventScroll: true } is a finding of the check command, naming the line and the fix', { timeout: 120000 }, async (t) => {
  const root = scratch(t, {
    'apps/desktop/renderer/bare-focus.js': "function open(el) {\n  el.focus();\n}\nmodule.exports = { open };\n",
  });
  const lines = about(await runChecks(root, fastRules()), 'apps/desktop/renderer/bare-focus.js');
  assert.equal(lines.length >= 1, true, 'no finding names apps/desktop/renderer/bare-focus.js');
  assert.equal(lines.some((l) => l.includes('bare-focus.js:2')), true, `the finding names the line: ${lines.join(' | ')}`);
  assert.equal(lines.some((l) => /preventScroll/.test(l)), true, `the finding says what to do: ${lines.join(' | ')}`);
  assert.equal(lines.every((l) => !l.includes('\n')), true, 'one line per finding');
});

test('#654 focus({ preventScroll: true }) and xterm\'s term.focus() are no finding', { timeout: 120000 }, async (t) => {
  const root = scratch(t, {
    'apps/desktop/renderer/good-focus.js': "function open(el, term) {\n  el.focus({ preventScroll: true });\n  term.focus();\n}\nmodule.exports = { open };\n",
  });
  assert.deepEqual(about(await runChecks(root, fastRules()), 'good-focus.js'), []);
});

test('#654 a platform literal outside the platform adapters is a finding of the check command, naming the line and the adapters', { timeout: 120000 }, async (t) => {
  const root = scratch(t, {
    'packages/engine/domains/merge/branch-on-platform.js': "function cli(platform) {\n  if (platform === 'gitlab') return 'glab';\n  return 'gh-cli';\n}\nmodule.exports = { cli };\n",
    'packages/shared/platforms/gitlab.js': "module.exports = { id: 'gitlab' };\n",
  });
  const lines = await runChecks(root, fastRules());
  const found = about(lines, 'branch-on-platform.js');
  assert.equal(found.some((l) => l.includes('branch-on-platform.js:2')), true, `no finding names the line: ${found.join(' | ')}`);
  assert.equal(found.some((l) => /adapter/i.test(l)), true, `the finding says to use the platform adapter: ${found.join(' | ')}`);
  assert.deepEqual(about(lines, 'platforms/gitlab.js'), [], 'the adapters themselves may name their platform');
});

test('#654 a generated file a command writes is a finding that names the command as [fix: <command>]', { timeout: 120000 }, async (t) => {
  // an engine module folder and no packages/engine/modules.json: the module map is missing
  const root = scratch(t, { 'packages/engine/domains/demo/index.js': 'module.exports = {};\n' });
  const generated = RULES.filter(([name]) => name === 'generated');
  assert.equal(generated.length, 1, 'the check command has its `generated` rule');
  const lines = about(await runChecks(root, generated), 'modules.json');
  assert.equal(lines.length, 1, `one finding for the module map: ${lines.join(' | ')}`);
  assert.match(lines[0], /\[fix: node scripts\/layers\.js --write-map\]\s*$/, 'the finding ends with the command that writes the file');
});

test('#654 a finding that needs a person\'s change (a doc over its size limit) names no [fix: …] command', { timeout: 120000 }, async (t) => {
  const root = scratch(t, { 'docs/agents/too-long.md': `# Too long\n\n${'line\n'.repeat(260)}` });
  const lines = about(await runChecks(root, RULES.filter(([name]) => name === 'generated')), 'too-long.md');
  assert.equal(lines.length, 1, `one finding for the long doc: ${lines.join(' | ')}`);
  assert.doesNotMatch(lines[0], /\[fix: /, 'a split is the developer\'s to make: the engine must not run a command for it');
});
