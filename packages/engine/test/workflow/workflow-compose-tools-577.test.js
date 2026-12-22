// #577: a workflow composed for a project (composeWorkflowSet, domains/workflow/workflow-compose.js) lets its agents
// run the project's own test command, whatever its tool: composer, bundle or make reach the agents' tools like npm
// or cargo, and a command that is no build or test tool grants nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const { composeWorkflowSet } = require('../../domains/workflow/workflow-compose');

const PROFILE = { mode: 'remote', ci: 'pr+release', tests: 'unit', release: 'per-merge', checkCommand: null, languages: [] };
const compose = (testCommand) => composeWorkflowSet({ profile: { ...PROFILE, testCommand }, answers: {}, facts: { languages: [], skills: [] } });
// every `bash:` tool of every agent of the composed set
function bashTools(testCommand) {
  const tools = new Set();
  for (const w of compose(testCommand).workflows) {
    for (const agent of Object.values(yaml.load(w.yaml).agents || {})) {
      for (const t of [agent?.capabilities?.tools || []].flat(Infinity).map(String)) if (t.startsWith('bash:')) tools.add(t);
    }
  }
  return tools;
}

test('#577 the project\'s test command reaches the composed agents\' tools: composer, bundle and make', () => {
  for (const [command, tool] of [['composer test', 'bash:composer'], ['bundle exec rspec', 'bash:bundle'], ['make test', 'bash:make']]) {
    assert.equal(bashTools(command).has(tool), true, `${command}: an agent has ${tool}`);
  }
});

test('#577 a test command that is no build or test tool grants nothing', () => {
  assert.equal(bashTools('curl http://example.com').has('bash:curl'), false);
});
