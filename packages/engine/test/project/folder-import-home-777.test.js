// #777: the import's folder screen sends what the person typed: `~/x` (or its file:// URL, file:///~/x) is the home
// folder's x, read as that folder and given back (`folder`) so the import goes on with it; a file is `file`, never
// "unreadable" (which said to check the permissions).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { inspectFolder } = require('../../domains/project/folder-import');

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-777-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'projetos', 'loja'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'projetos', 'loja', 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(dir, 'notas.txt'), 'not a folder\n');
  return dir;
}

test('#777 ~/x and file:///~/x are the home folder\'s x, given back as the folder read', async (t) => {
  const dir = home(t);
  const folder = path.join(dir, 'projetos', 'loja');
  for (const typed of ['~/projetos/loja', 'file:///~/projetos/loja', '~\\projetos\\loja']) {
    assert.deepEqual(await inspectFolder(typed, { home: dir }), { state: 'plain', folder }, typed);
  }
});

test('#777 a file is a file, ~ included, never unreadable', async (t) => {
  const dir = home(t);
  assert.deepEqual(await inspectFolder('~/notas.txt', { home: dir }), { state: 'file', folder: path.join(dir, 'notas.txt') });
  assert.equal((await inspectFolder(path.join(dir, 'notas.txt'))).state, 'file');
});

test('#777 a ~ folder that does not exist is missing, as any other', async (t) => {
  const dir = home(t);
  assert.equal((await inspectFolder('~/nada', { home: dir })).state, 'missing');
  // a name that only starts with ~ is not the home folder
  assert.equal((await inspectFolder('~nada', { home: dir })).state, 'missing');
});
