// #1000 acceptance tests, written before the code: the baseline redaction (packages/engine/engine/redact-baseline.js)
// hides a password inside a link and the value after `password:`, and leaves every other text as it is.
// The replacement text and whether the link's user name stays are free: only the secret's absence and the
// readable text around it are asserted.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { redactBaseline } = require('../../engine/redact-baseline');
const { Recorder } = require('../../engine/recorder');

const SECRET = 'hunter2plain';

test('#1000 a password in a link is hidden; the host and path stay readable', () => {
  const out = redactBaseline(`fatal: unable to access 'https://ana:${SECRET}@git.example.com/o/r.git/': 403`);
  assert.equal(out.includes(SECRET), false, out);
  assert.ok(out.startsWith("fatal: unable to access 'https://"), out);
  assert.ok(out.endsWith("git.example.com/o/r.git/': 403"), out);
});

test('#1000 a password in a database link is hidden; the host, port and path stay readable', () => {
  const out = redactBaseline(`connect failed: postgres://app:${SECRET}@db.example.com:5432/shop (timeout)`);
  assert.equal(out.includes(SECRET), false, out);
  assert.ok(out.includes('db.example.com:5432/shop (timeout)'), out);
});

test('#1000 every link of a text has its password hidden', () => {
  const out = redactBaseline(`from https://a:${SECRET}@one.example.com/x to https://b:other9secret@two.example.com/y`);
  assert.equal(out.includes(SECRET), false, out);
  assert.equal(out.includes('other9secret'), false, out);
  assert.ok(out.includes('one.example.com/x to https://'), out);
  assert.ok(out.endsWith('two.example.com/y'), out);
});

test('#1000 the value after "password:" is hidden; the word and the other lines stay', () => {
  const out = redactBaseline(`login failed\npassword: ${SECRET}\nretry later`);
  assert.equal(out.includes(SECRET), false, out);
  assert.ok(out.startsWith('login failed\npassword:'), out);
  assert.ok(out.endsWith('\nretry later'), out);
});

test('#1000 the value after "Password:" is hidden whatever the case of the word', () => {
  const out = redactBaseline(`Password: ${SECRET}`);
  assert.equal(out.includes(SECRET), false, out);
  assert.ok(out.startsWith('Password:'), out);
});

test('#1000 a recorded run event holds neither password', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redact-1000-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const output = `clone https://ana:${SECRET}@git.example.com/o/r.git failed\npassword: other9secret`;
  new Recorder(dir, undefined).write({
    seq: 1, ts: '2026-12-17T00:00:00.000Z', run_id: 'r1', type: 'session.stream', session_id: 's1', turn: 1,
    item: { kind: 'tool_result', id: 't1', output },
  });
  const events = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8');
  assert.equal(events.includes(SECRET), false, events);
  assert.equal(events.includes('other9secret'), false, events);
  assert.ok(events.includes('git.example.com/o/r.git failed'), events);
});

// Guards: already true before the change, and the new patterns must keep them true

test('#1000 text that only mentions the word "password" stays as it is', () => {
  for (const s of [
    'The password is wrong, try again',
    'Enter your user name and password',
    'password authentication failed for user "app"',
    'fatal: could not read Password for the remote',
  ]) assert.equal(redactBaseline(s), s);
});

test('#1000 a "password:" with no value on its line leaves the next line as it is', () => {
  const s = 'password:\nusername: ana';
  assert.equal(redactBaseline(s), s);
});

test('#1000 a link without a password stays as it is', () => {
  for (const s of [
    'cloned https://git.example.com/o/r.git',
    'listening on http://localhost:3000/a?mail=ana@example.com',
    'ssh://git@git.example.com:22/o/r.git',
    'see https://registry.example.com:8443/@scope/pkg',
  ]) assert.equal(redactBaseline(s), s);
});
