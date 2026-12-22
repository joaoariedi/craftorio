// Every template of every bundled workflow compiles. A broken expression (e.g. a chained `a if b else c if d
// else e`, which nunjucks does not parse) only failed when a run reached that transition: chore.yaml's suite
// step ended every chore run whose suite passed (2026-12-11, #661's run). This loads each workflow file and
// compiles each string that holds `{{` or `{%`, without rendering it.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const nunjucks = require('nunjucks');

const DIR = path.join(__dirname, '..', '..', '..', '..', 'workflows');

function strings(node, where, out) {
  if (typeof node === 'string') {
    if (node.includes('{{') || node.includes('{%')) out.push({ where, text: node });
  } else if (Array.isArray(node)) {
    node.forEach((v, i) => strings(v, `${where}[${i}]`, out));
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) strings(v, where ? `${where}.${k}` : k, out);
  }
  return out;
}

test('every template of every bundled workflow compiles', () => {
  const env = new nunjucks.Environment(null, { autoescape: false });
  const broken = [];
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.yaml'));
  assert.ok(files.length > 0, 'the bundled workflows are found');
  for (const file of files) {
    const doc = yaml.load(fs.readFileSync(path.join(DIR, file), 'utf8'));
    for (const { where, text } of strings(doc, '', [])) {
      try {
        new nunjucks.Template(text, env, null, true);
      } catch (e) {
        broken.push(`${file} ${where}: ${String(e.message).split('\n').join(' ')}`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('a chained inline if without parentheses is caught', () => {
  const env = new nunjucks.Environment(null, { autoescape: false });
  assert.throws(() => new nunjucks.Template("{{ 'a' if x else 'b' if y else '' }}", env, null, true));
  assert.doesNotThrow(() => new nunjucks.Template("{{ 'a' if x else ('b' if y else '') }}", env, null, true));
});
