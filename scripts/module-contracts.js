// Every engine module has a contract test (issue #178, a rule of the check command since #654): each
// module with an entry (scripts/contract.js moduleEntries) has packages/engine/test/<module>/contract.test.js,
// unless the shrinking allowance (packages/engine/test/helpers/exports-without-contract.js, one
// { module, export, reason } each) lists every one of its exports; the allowance is sorted by module then
// export, without duplicates, a reason of at least 10 characters each, and names only real exports of
// real entries. One finding per line, saying what to do. `npm run check` runs it (rule module-contracts,
// scripts/check.js); the same code is asserted by packages/engine/test/checks/module-contract-harness-178.test.js.
//
//   node scripts/module-contracts.js   report, exit 1 on a finding

const fs = require('fs');
const path = require('path');
const { moduleEntries } = require('./contract');

const ROOT = path.join(__dirname, '..');
const ALLOWANCE = 'packages/engine/test/helpers/exports-without-contract.js';

const readAllowance = (root) => {
  const file = path.join(root, ...ALLOWANCE.split('/'));
  return fs.existsSync(file) ? require(file) : [];
};
const exportsOf = (root, entry) => Object.keys(require(path.join(root, ...entry.split('/'))));

// ['<what>: <how to fix>'] for an allowance list and the entries it names
function allowanceProblems(list, entries, exportsOfEntry) {
  const out = [];
  const keys = list.map((e) => `${e.module}.${e.export}`);
  const sorted = [...keys].sort();
  const at = keys.findIndex((k, i) => k !== sorted[i]);
  if (at >= 0) out.push(`${ALLOWANCE}: not sorted at ${keys[at]}: sort it by module, then export`);
  for (const k of new Set(keys.filter((k, i) => keys.indexOf(k) !== i))) out.push(`${ALLOWANCE}: ${k} is listed twice: keep one`);
  for (const e of list) {
    const key = `${e.module}.${e.export}`;
    if (String(e.reason || '').trim().length < 10) out.push(`${ALLOWANCE}: ${key} has no reason: say why it has no contract test`);
    if (typeof entries[e.module] !== 'string') out.push(`${ALLOWANCE}: ${key}: the module ${e.module} has no entry: remove it`);
    else if (!exportsOfEntry(entries[e.module]).includes(e.export)) out.push(`${ALLOWANCE}: ${key}: ${e.module} does not export ${e.export}: remove it`);
  }
  return out;
}

// the modules whose exports have no contract test and no allowance
function modulesWithoutContract(root, entries, list, exportsOfEntry) {
  return Object.entries(entries).filter(([mod, entry]) => {
    if (fs.existsSync(path.join(root, 'packages', 'engine', 'test', mod, 'contract.test.js'))) return false;
    const allowed = new Set(list.filter((e) => e.module === mod).map((e) => e.export));
    return exportsOfEntry(entry).some((name) => !allowed.has(name));
  }).map(([mod]) => mod);
}

// [{ message }] for root's engine modules
function checkModuleContracts(root = ROOT) {
  const entries = moduleEntries(root);
  const list = readAllowance(root);
  const exportsOfEntry = (entry) => exportsOf(root, entry);
  return [
    ...allowanceProblems(list, entries, exportsOfEntry),
    ...modulesWithoutContract(root, entries, list, exportsOfEntry).map((mod) => `packages/engine/test/${mod}/contract.test.js is missing: write the module's contract test with test/helpers/module-contract.js`),
  ].map((message) => ({ message }));
}

if (require.main === module) {
  const problems = checkModuleContracts();
  for (const p of problems) console.log(p.message);
  if (problems.length) process.exitCode = 1;
}

module.exports = {
  allowanceProblems,
  checkModuleContracts,
  modulesWithoutContract,
};
