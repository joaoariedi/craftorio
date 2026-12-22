// #577: the Oracle's checker starts the same build and test tools the workflows' agents may run, the
// wrappers included (./gradlew, ./mvnw, cargo, uv, poetry, composer, bundle, make), and keeps refusing
// what it refuses today (a URL, a chain, a publish or an install). Through parseCheckCommand only: no check runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCheckCommand } = require('../../domains/oracle/oracle-check');

test('parseCheckCommand: the build and test tools of every language, wrappers included, start a check', () => {
  for (const command of [
    './gradlew test',
    './mvnw test',
    'cargo test',
    'uv run pytest',
    'poetry run pytest',
    'composer test',
    'bundle exec rspec',
    'make test',
  ]) {
    assert.doesNotThrow(() => parseCheckCommand(command), command);
    assert.equal(parseCheckCommand(command)[0], command.split(' ')[0], command);
  }
});

test('parseCheckCommand: the tools that were refused stay refused, and the new ones never publish or install', () => {
  for (const command of [
    'curl http://example.com',
    'rm -rf .',
    'bash -c ls',
    'npm exec foo',
    'npm test ; rm -rf .',
    './gradlew publish',
    './mvnw deploy',
    'cargo install ripgrep',
    'composer require monolog/monolog',
    'bundle add rails',
  ]) {
    assert.throws(() => parseCheckCommand(command), Error, command);
  }
});

test('parseCheckCommand: the wrappers run a test runner only, never inline code or an install (make test/check only)', () => {
  for (const command of [
    // rake's inline Ruby, behind bundle exec
    'bundle exec rake --execute x',
    'bundle exec rake -E x',
    'bundle exec rake --execute-print x',
    'bundle exec gem install rails',
    'uv run pip install requests',
    'poetry run pip install requests',
    'make install',
    'make deploy',
  ]) {
    assert.throws(() => parseCheckCommand(command), Error, command);
  }
});

test('parseCheckCommand: the runners it already started keep working', () => {
  for (const command of ['npm test', 'node --test test/x.test.js', 'go test ./...', 'mvn test', 'gradle test', 'dotnet test', 'python -m pytest']) {
    assert.doesNotThrow(() => parseCheckCommand(command), command);
  }
});
