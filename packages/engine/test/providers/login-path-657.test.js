// #657: the login shell's PATH is read without holding the engine (packages/engine/engine/login-path.js
// warmLoginShellPath): a shell whose start files take long stops no one, and the lookup that comes after finds it done.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const MODULE = path.join(__dirname, '..', '..', 'engine', 'login-path.js');

test('#657 the engine goes on while a slow login shell gives its PATH, which is then merged once', { skip: process.platform === 'win32' && 'no login shell' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-657-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const shell = path.join(dir, 'shell');
  // it ends only when the process that asked has gone on and written `go`
  fs.writeFileSync(shell, `#!/bin/sh\necho x >> '${dir}/asked'\nn=0\nwhile [ ! -e '${dir}/go' ] && [ $n -lt 50 ]; do sleep 0.05; n=$((n+1)); done\n[ -e '${dir}/go' ] || exit 1\nPATH="/from/login:$PATH"\nexport PATH\nexec /bin/sh -c "$2"\n`, { mode: 0o755 });
  const script = path.join(dir, 'ask.js');
  fs.writeFileSync(script, `
    const fs = require('fs');
    const { mergeLoginShellPath, warmLoginShellPath } = require(${JSON.stringify(MODULE)});
    const warm = warmLoginShellPath();
    setTimeout(() => fs.writeFileSync(${JSON.stringify(path.join(dir, 'go'))}, ''), 50);
    warm.then(() => { mergeLoginShellPath(); console.log(process.env.PATH.split(':')[0]); });
  `);
  const out = execFileSync(process.execPath, [script], { env: { ...process.env, SHELL: shell }, encoding: 'utf8' });
  assert.equal(out.trim(), '/from/login');
  assert.equal(fs.readFileSync(path.join(dir, 'asked'), 'utf8').trim().split('\n').length, 1, 'the lookup asked the shell again');
});
