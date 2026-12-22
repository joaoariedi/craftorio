// An element's visual baseline tolerates a size off by a pixel or two (features/support/baseline-size.js):
// the Backlog Board measured 1391 px against its 1390 px baseline, same content, on the 1.5.0 release.
// The limit itself does not move (maxDiffPixelRatio 0.02, #362); the E2E visual lane proves the fit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pngSize, enclosing, SLACK } = require('../features/support/baseline-size');

const ROOT = path.join(__dirname, '..');

test('the slack is a couple of pixels, not a looser limit', () => {
  assert.ok(SLACK >= 1 && SLACK <= 2, `SLACK is ${SLACK}`);
});

test('pngSize reads a committed baseline\'s width and height', () => {
  const dir = path.join(ROOT, 'features', '__screenshots__');
  const file = fs.readdirSync(dir).find((f) => f.startsWith('backlog-board-light-'));
  assert.ok(file, 'the Backlog Board baseline is committed');
  const { width, height } = pngSize(path.join(dir, file));
  assert.ok(width > 0 && height > 0);
});

test('enclosing counts the whole pixels around a box at a fractional position', () => {
  assert.deepEqual(enclosing({ x: 0, y: 0, width: 1126, height: 1390 }), { width: 1126, height: 1390 });
  assert.deepEqual(enclosing({ x: 0, y: 0.5, width: 1126, height: 1390 }), { width: 1126, height: 1391 });
  assert.deepEqual(enclosing({ x: 10.25, y: 3, width: 100.5, height: 20 }), { width: 101, height: 20 });
});

test('every element baseline step fits the element before its toHaveScreenshot', () => {
  const steps = [
    'fronts/build/features/steps/backlog.steps.js',
    'fronts/ai/features/steps/agents.steps.js',
    'fronts/analyser/features/steps/analytics-occupancy.steps.js',
    'fronts/build/features/steps/project-workflows.steps.js',
    'fronts/plan/features/steps/docs.steps.js',
  ];
  for (const rel of steps) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const shots = [...src.matchAll(/await expect\(([^)]*(?:\([^)]*\))?)\)\.toHaveScreenshot\(name/g)];
    assert.ok(shots.length, `${rel} has an element baseline`);
    for (const [, target] of shots) {
      if (target === 'e2e.window' || target === 'win') continue; // the window: a fixed size
      assert.ok(src.includes(`await fitToBaseline(${target}, name);`), `${rel}: ${target} is fitted first`);
    }
  }
});
