// The bundled human gates' fixed shape (issue #438, a rule of the check command since #654): every
// `type: human_approval` step of workflows/*.yaml and fragments/*.yaml (found at any depth; a fragment keys
// its steps by id) has a non-empty `recommend:`; a literal recommend names one of the gate's options (a
// choice id, or approve / reject); in a `choices:` list `stop` is the last option and `continue` comes
// before `retry`; its `summary` and `message` carry no ✖ or ✔ symbols. One finding per gate, with its
// file and id; a root without packages/engine (not the app's bundled workflows) is skipped. `npm run check` runs it (rule gate-templates, scripts/check.js); the same code is asserted
// by packages/engine/test/run/gate-templates-shape-438.test.js, which also renders every gate in pt-BR.
//
//   node scripts/gate-templates.js   report, exit 1 on a finding

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');
const FOLDERS = ['workflows', 'fragments'];

// every human_approval step of root: [{ where: '<folder>/<file>#<id>', id, step }]
function humanGates(root = ROOT) {
  const found = [];
  const walk = (node, file, key = null) => {
    if (Array.isArray(node)) { node.forEach((n) => walk(n, file)); return; }
    if (!node || typeof node !== 'object') return;
    const id = node.id || key;
    if (node.type === 'human_approval' && id) found.push({ where: `${file}#${id}`, id: String(id), step: node });
    Object.entries(node).forEach(([k, v]) => walk(v, file, k));
  };
  for (const folder of FOLDERS) {
    const dir = path.join(root, folder);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort()) {
      for (const doc of yaml.loadAll(fs.readFileSync(path.join(dir, name), 'utf8'))) walk(doc, `${folder}/${name}`);
    }
  }
  return found;
}

const optionsOf = (step) => (Array.isArray(step.choices) ? step.choices.map((c) => String(c.id)) : ['approve', 'reject']);
const choiceIds = (step) => (Array.isArray(step.choices) ? step.choices.map((c) => String(c.id)) : null);

// each rule: gates → ['<where>: <what>'] (the test asserts each one is empty)
const missingRecommend = (gates) => gates.filter(({ step }) => !String(step.recommend ?? '').trim()).map((g) => g.where);

function wrongRecommend(gates) {
  return gates
    .map(({ where, step }) => ({ where, recommend: String(step.recommend ?? '').trim(), options: optionsOf(step) }))
    .filter((g) => g.recommend && !g.recommend.startsWith('{'))
    .map((g) => ({ ...g, id: (/^([A-Za-z_][\w-]*)\s*:/.exec(g.recommend) || [])[1] || null }))
    .filter((g) => !g.id || !g.options.includes(g.id))
    .map((g) => `${g.where}: "${g.recommend.slice(0, 60)}" (options: ${g.options.join(', ')})`);
}

const stopNotLast = (gates) => gates.map(({ where, step }) => ({ where, ids: choiceIds(step) }))
  .filter((g) => g.ids && g.ids.includes('stop') && g.ids.indexOf('stop') !== g.ids.length - 1)
  .map((g) => `${g.where}: ${g.ids.join(', ')}`);

const retryBeforeContinue = (gates) => gates.map(({ where, step }) => ({ where, ids: choiceIds(step) }))
  .filter((g) => g.ids && g.ids.includes('continue') && g.ids.includes('retry') && g.ids.indexOf('retry') < g.ids.indexOf('continue'))
  .map((g) => `${g.where}: ${g.ids.join(', ')}`);

const symbolsInText = (gates) => gates.flatMap(({ where, step }) => ['summary', 'message']
  .filter((field) => /[✖✔]/.test(String(step[field] ?? '')))
  .map((field) => `${where} (${field})`));

// The shape is a rule of the bundled workflows only: a root without the engine (a scratch root, a
// workspace's own workflows) has none, so it gets no finding.
const bundlesWorkflows = (root) => fs.existsSync(path.join(root, 'packages', 'engine', 'package.json'));

// [{ message }] for every bundled gate of root
function checkGateTemplates(root = ROOT) {
  if (!bundlesWorkflows(root)) return [];
  const gates = humanGates(root);
  return [
    ...missingRecommend(gates).map((w) => `${w}: a human gate without recommend: add "recommend: <option id>: <why>"`),
    ...wrongRecommend(gates).map((w) => `${w}: a literal recommend: starts with one of the gate's option ids`),
    ...stopNotLast(gates).map((w) => `${w}: move the stop option to the end of choices:`),
    ...retryBeforeContinue(gates).map((w) => `${w}: put continue before retry in choices:`),
    ...symbolsInText(gates).map((w) => `${w}: remove the ✖ / ✔ symbols, the gate draws its own`),
  ].map((message) => ({ message }));
}

if (require.main === module) {
  const problems = checkGateTemplates();
  for (const p of problems) console.log(p.message);
  if (problems.length) process.exitCode = 1;
}

module.exports = {
  checkGateTemplates,
  humanGates,
  missingRecommend,
  retryBeforeContinue,
  stopNotLast,
  symbolsInText,
  wrongRecommend,
};
