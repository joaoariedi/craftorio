// A suite step with no command to run (#71, suite-step.js runSuite): none given and none found from the
// project's files. A project with no test file either has nothing to run: `not_run`, not a failure.
// Test files with no command (#81: a plain HTML site, a Markdown-only repository, where the test writer
// still wrote tests): `not_run` with `no_command: true`, never `blocked`: nothing can run them, so the
// workflow goes on (recorded as `tested: "no test command"`) instead of stopping at a gate for a known
// gap. A folder git cannot list stays `blocked`.
// Only a step whose transitions name `not_run` gets that status (`routedStatus`): any other workflow
// (the owner's copies, a composed one, release) keeps routing it as `blocked`.
// #578: a command that ran no test, or a selection with no test file, is `not_run` too, never a pass.
// The reasons, and the message of a suite that did not run, read in the interface language (#70): the
// gates show them.

const I18n = require('@craftorio/shared/i18n');
const { folderHasTests } = require('./test-paths');

// #575: the root and its subfolders one level down (test-commands.js)
const LOOKED_IN = 'package.json, go.mod, Cargo.toml, pom.xml, build.gradle, *.csproj, pyproject.toml, composer.json, Gemfile, a Makefile\'s test target';

const noTests = () => ({ status: 'not_run', reason: I18n.t('engine.suite_no_tests') });

// #81: test files, but no runner the project declares
const noTestCommand = () => ({ status: 'not_run', no_command: true, reason: I18n.t('engine.suite_no_test_command', { files: LOOKED_IN }) });

// #578: the command ran and no test did (an empty project, a filter that selects none): nothing was tested. Its
// routes are a project with no tests' (the no_tests input); `no_test_ran` keeps its own reason where it is blocked
const noTestRan = (command) => ({ status: 'not_run', no_test_ran: true, reason: I18n.t('engine.suite_no_test_ran', { command }) });

// #578: a round of selected test files with none selected; why: the selection's reason
const noTestSelected = (why) => ({ status: 'not_run', no_test_ran: true, reason: I18n.t('engine.suite_no_test_selected', { why: why || I18n.t('engine.suite_none_selected') }) });

// the message of a round that ran no suite (`not_run` or `blocked`)
/** @param {{ status: string, reason: string, no_test_ran?: boolean }} output */
function notRunMessage({ status, reason, no_test_ran: ranNone }) {
  if (status !== 'not_run') return I18n.t('engine.suite_could_not_run', { reason });
  return I18n.t(ranNone ? 'engine.suite_nothing_tested' : 'engine.suite_not_run', { reason });
}

// cwd: the folder the suite would run in; patterns: the workflow's tests_paths (default TESTS_PATHS).
// log: null, nothing ran, so the round wrote no log file
async function suiteWithoutCommand(cwd, patterns) {
  const tests = await folderHasTests(cwd, patterns);
  if (tests === false) return { ...noTests(), log: null };
  if (tests) return { ...noTestCommand(), log: null };
  return { status: 'blocked', reason: I18n.t('engine.suite_no_command_none_found', { files: LOOKED_IN }), log: null };
}

// the round's output as the step's transitions can route it
function routedStatus(output, step) {
  if (output.status !== 'not_run' || (step.transitions || []).some((t) => /\bnot_run\b/.test(String(t.when || '')))) return output;
  // #81: a no_command round keeps its own short reason, not the not_run sentence inside the wrapper
  const reason = output.no_test_ran ? output.reason // #578: there is a command, it ran no test
    : output.no_command ? I18n.t('engine.suite_no_command_tests', { files: LOOKED_IN })
      : I18n.t('engine.suite_no_command_reason', { reason: output.reason });
  return { ...output, status: 'blocked', reason, message: notRunMessage({ status: 'blocked', reason }) };
}

module.exports = {
  noTestRan,
  noTests,
  noTestSelected,
  notRunMessage,
  routedStatus,
  suiteWithoutCommand,
};
