// The generated files and limits a change must keep, checked before the suite (`npm run check`'s
// `generated` rule, which a run's rule_check step runs after every developer commit): each finding names
// the command that fixes it, instead of a test failing late in the suite.
// - packages/contract/contract.json is the engine's current contract (scripts/contract.js; the
//   suite's packages/contract/test/contract.test.js): `npm run contract`;
// - the contract hash pinned in packages/engine/test/service/one-front-composition-590.test.js
//   (MAIN_CONTRACT) is the engine's: `npm run contract` rewrites it too (it failed 22 of 127 runs
//   between 2026-11-01 and 2026-11-25, always in the suite);
// - packages/contract/module-contracts.json holds each engine module's current contract hash (#178, its
//   entry's exported names and types; scripts/contract.js moduleHashes): `npm run contract`;
// - packages/engine/modules.json is the module map of scripts/layers.js (#520, moduleMap, the suite's
//   `scope: module`): `node scripts/layers.js --write-map` (where packages/engine/domains exists);
// - apps/<app>/renderer/index.html's script and stylesheet lists are generated from fronts/modules.json
//   and the app's composition (#242, scripts/front-page.js checkPages): `npm run docs`;
// - no doc of docs/agents/ grows over the size limit (200 lines; test/docs-topic-indexes-573.test.js) but
//   the ones not split yet (DOCS_NOT_SPLIT_YET, the same list as that test's): split it into
//   docs/agents/<topic>/ files and run `npm run docs`.
// #654: a finding the command alone fixes ends with `[fix: <command>]` (the module map, the module
// contract hashes, the pages), so the engine's rule_check runs that command and commits with no
// developer turn; contract.json and its pin need a changeset too, and a long doc a split: no suffix.
// The contract is checked only on this checkout (the engine that builds it is this one's), and each part
// only where its files exist, so a scratch root (the rules' own tests) has no finding.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// docs/agents files over the limit that are not split yet (test/docs-topic-indexes-573.test.js lists the same)
const DOCS_NOT_SPLIT_YET = [
  'docs/agents/capabilities.md',
  'docs/agents/decisions.md',
  'docs/agents/engine/gates-and-run-end.md',
];

// #654: the finding with the command that rewrites the file, as the engine reads it (check-step.js)
const withFix = (finding, command) => `${finding} [fix: ${command}]`;

// root → [finding]
function checkGenerated(root = ROOT) {
  const problems = [];
  const contractFile = path.join(root, 'packages', 'contract', 'contract.json');
  if (path.resolve(root) === path.resolve(ROOT) && fs.existsSync(contractFile)) {
    const {
      checkContract,
      checkModuleHashes,
      checkPin,
      currentContract,
    } = require('./contract');
    const contract = currentContract();
    const contractProblems = [checkContract(contractFile, contract), checkPin(contract.hash)].filter(Boolean);
    problems.push(...contractProblems);
    // `npm run contract` rewrites contract.json and its pin too: with a contract finding (it needs a changeset)
    // the hashes' finding has no [fix: …] either, so the engine never commits the contract without one
    const hashes = checkModuleHashes();
    if (hashes) problems.push(contractProblems.length ? hashes : withFix(hashes, 'npm run contract'));
  }
  // #520: the suite's module map is the layer rule's (scripts/layers.js moduleMap)
  const { checkModuleMap } = require('./layers');
  const map = checkModuleMap(root);
  if (map) problems.push(withFix(map, 'node scripts/layers.js --write-map'));
  // #242: the pages' script and stylesheet lists are generated from the module map (scripts/front-page.js)
  problems.push(...require('./front-page').checkPages(root).map((p) => withFix(p, 'npm run docs')));
  if (fs.existsSync(path.join(root, 'docs', 'agents'))) {
    const { oversizedDocs } = require('./docs');
    for (const d of oversizedDocs(root)) {
      if (DOCS_NOT_SPLIT_YET.includes(d.file)) continue;
      problems.push(`${d.file} has ${d.lines} lines, over the docs' limit of 200: split it into subtopic files under docs/agents/<topic>/ (each with its heading and summary line), then run npm run docs`);
    }
  }
  return problems;
}

module.exports = { checkGenerated, DOCS_NOT_SPLIT_YET };
