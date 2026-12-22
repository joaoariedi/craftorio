// Internals of the #1000 password patterns (packages/engine/engine/redact-baseline.js): what each keeps of its match,
// quoted values, a port that is no password, and the documents check (docs-push.js) that leaves both out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { redactBaseline } = require('../../engine/redact-baseline');
const { safeContentFindings } = require('../../engine/docs-push');
const { safeUrl } = require('../../engine/push-access');
const { scrub } = require('../../domains/evidence/findings');
const { withoutCredentials } = require('../../domains/project/projects');

test('#1000 a link keeps its user, host and path, also with an "@" in the password or no user', () => {
  assert.equal(redactBaseline('https://ana:pl@in@git.example.com/o/r.git'), 'https://ana:[REDACTED]@git.example.com/o/r.git');
  assert.equal(redactBaseline('redis://:plain@cache.example.com:6379/0'), 'redis://:[REDACTED]@cache.example.com:6379/0');
});

test('#1000 a port followed by a query with an address is no password', () => {
  const s = 'listening on http://localhost:3000?mail=ana@example.com';
  assert.equal(redactBaseline(s), s);
});

test('#1000 a quoted value is hidden whole, spaces included, and its quotes stay', () => {
  assert.equal(redactBaseline('{"user": "ana", "password": "two words", "port": 1}'), '{"user": "ana", "password": "[REDACTED]", "port": 1}');
  assert.equal(redactBaseline("db_password: 'two words' # local"), "db_password: '[REDACTED]' # local");
});

test('#1000 an empty quoted value stays as it is', () => {
  for (const s of ['{"password": "", "port": 1}', String.raw`{\"password\":\"\",\"port\":1}`]) assert.equal(redactBaseline(s), s);
});

test('#1000 a link whose user is an e-mail address has its password hidden', () => {
  assert.equal(redactBaseline('smtp://ana@corp.com:hunter2@smtp.corp.com:587'), 'smtp://ana@corp.com:[REDACTED]@smtp.corp.com:587');
});

test('#1000 the URL cleaners of the project record and of the push messages drop an e-mail user and its password', () => {
  const url = 'https://ana@corp.com:hunter2@git.example.com/o/r.git';
  assert.equal(withoutCredentials(url), 'https://git.example.com/o/r.git');
  assert.equal(safeUrl(`fatal: unable to access '${url}/'`), "fatal: unable to access 'https://git.example.com/o/r.git/'");
});

test('#1000 a value between escaped quotes is hidden, and the escaped quotes stay', () => {
  assert.equal(redactBaseline(String.raw`curl -d "{\"password\":\"hunter2\",\"port\":1}"`), String.raw`curl -d "{\"password\":\"[REDACTED]\",\"port\":1}"`);
  assert.equal(redactBaseline(String.raw`password: \"two words\"`), String.raw`password: \"[REDACTED]\"`);
});

test('#1000 a mention of "password:" between backticks or quotes stays as it is', () => {
  for (const s of [
    'Passwords after `password:` are now hidden',
    'the text after `password:`, or `token:`',
    'ends with `password:`',
    'the value after "password:" is hidden',
    "the value after 'password:'.",
    String.raw`"title": "after \"password:\" are hidden"`,
    String.raw`password:\nusername: ana`,
  ]) assert.equal(redactBaseline(s), s);
});

test('#1000 a value between backticks is hidden', () => {
  for (const s of ['password: `hunter2`', 'password:`hunter2`', '`password: hunter2`']) {
    assert.equal(redactBaseline(s).includes('hunter2'), false, s);
  }
});

test('#1000 a link whose password holds an apostrophe has it hidden whole; the host and path stay', () => {
  const out = redactBaseline("clone https://ana:pa'ss9word@git.example.com/o/r.git failed");
  assert.equal(out.includes("pa'ss"), false, out);
  assert.equal(out.includes('ss9word'), false, out);
  assert.ok(out.endsWith('@git.example.com/o/r.git failed'), out);
});

test('#1000 the value after a bold "**password:**" label is hidden', () => {
  const out = redactBaseline('login failed\n**password:** hunter2\nretry later');
  assert.equal(out.includes('hunter2'), false, out);
  assert.ok(out.startsWith('login failed\n**password:'), out);
  assert.ok(out.endsWith('\nretry later'), out);
});

test('#1000 an apostrophe in the link\'s user does not leave its password readable', () => {
  const out = redactBaseline("smtp://o'brien@corp.com:hunter2@smtp.corp.com:587");
  assert.equal(out.includes('hunter2'), false, out);
  assert.ok(out.endsWith('@smtp.corp.com:587'), out);
});

test('#1000 a quoted link followed by a quoted address keeps its host', () => {
  const out = redactBaseline("'redis://:hunter2@cache.example.com','ana@example.com'");
  assert.equal(out.includes('hunter2'), false, out);
  assert.ok(out.endsWith("@cache.example.com','ana@example.com'"), out);
});

test('#1000 the value after a label in any Markdown emphasis is hidden; a label with no value stays', () => {
  for (const label of ['**Password**:', '__password:__', '*password:*']) {
    const out = redactBaseline(`${label} hunter2`);
    assert.equal(out.includes('hunter2'), false, out);
    assert.ok(out.startsWith(label), out);
    const empty = `${label}\nusername: ana`;
    assert.equal(redactBaseline(empty), empty);
  }
});

test('#1000 a finding bundle holds neither a link password nor a "password:" value', () => {
  const out = JSON.stringify(scrub({ log: ['clone https://ana:hunter2@git.example.com/o/r.git', 'password: other9secret'] }));
  assert.equal(out.includes('hunter2'), false, out);
  assert.equal(out.includes('other9secret'), false, out);
  assert.ok(out.includes('git.example.com/o/r.git'), out);
});

test('#1000 the check of published documents does not block on an example link or "password: value"', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redact-1000-docs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  fs.writeFileSync(path.join(dir, 'setup.md'), 'Use postgres://user:password@localhost/app\npassword: <yours>\n');
  assert.deepEqual(safeContentFindings(dir, ['setup.md']), []);
});
