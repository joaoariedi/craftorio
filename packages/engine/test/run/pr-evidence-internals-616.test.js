// #616 (review): the evidence section's screens follow the pr-screenshots skill's final set (finalShots), and a
// caption with `|` never breaks the before | after table row.
const test = require('node:test');
const assert = require('node:assert/strict');
const { evidenceSection } = require('../../engine/run/pr-evidence');

const R1 = 'evidence/evidence/round-1';
const R2 = 'evidence/evidence/round-2';

test('#616 the last round recaptured only the original: the screen keeps the earlier round\'s modified', () => {
  const manifest = {
    images: [
      { key: 'backlog', side: 'original', path: `${R1}/backlog.original.png`, pair: `${R1}/backlog.modified.png`, final: false, caption: 'Backlog' },
      { key: 'backlog', side: 'modified', path: `${R1}/backlog.modified.png`, pair: `${R1}/backlog.original.png`, final: true, caption: 'Backlog' },
      { key: 'backlog', side: 'original', path: `${R2}/backlog.original.png`, pair: `${R1}/backlog.modified.png`, final: true, caption: 'Backlog' },
    ],
  };
  const images = { [`${R2}/backlog.original.png`]: 'https://x/before.png', [`${R1}/backlog.modified.png`]: 'https://x/after.png' };
  const s = evidenceSection({ manifest, images, language: 'en', mode: 'on' });
  assert.match(s, /\| Before \| After \|/);
  assert.equal(s.includes('https://x/before.png'), true, s);
  assert.equal(s.includes('https://x/after.png'), true, s);
  assert.equal(s.includes('removed by the change'), false, s);
});

test('#616 a caption with | stays in its table cell', () => {
  const manifest = {
    images: [
      { key: 'k', side: 'original', path: `${R1}/k.original.png`, pair: `${R1}/k.modified.png`, final: true, caption: 'Backlog | kanban' },
      { key: 'k', side: 'modified', path: `${R1}/k.modified.png`, pair: `${R1}/k.original.png`, final: true, caption: 'Backlog | kanban' },
    ],
  };
  const images = { [`${R1}/k.original.png`]: 'https://x/a.png', [`${R1}/k.modified.png`]: 'https://x/b.png' };
  const row = evidenceSection({ manifest, images, language: 'en', mode: 'on' }).split('\n').find((l) => l.includes('<img'));
  assert.ok(row, 'a table row with the images');
  assert.equal(row.split(' | ').length, 2, row);
  assert.equal(row.includes('Backlog &#124; kanban'), true, row);
});
