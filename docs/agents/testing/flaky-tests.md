# Known flaky tests

What counts as a flaky test, how a run and the CI rerun a known one once, and how it leaves the project's list (#697).

## What counts as flaky

A test that failed and then passed on the same commit:

- **in a run**: it failed in the whole suite round and passed when rerun alone, once
  (`suite-flaky.js` `rerunFailedAlone`);
- **in the CI**: the red jobs of a pull request whose only failures were known flaky tests went
  green on their one rerun, or a head's first red went green later on the same head (a rerun on
  the platform) (`pr-watcher.js`, `flaky-tests.js` `recordCiRerun`);
- **in the base check**: red in the whole suite, green on the re-run (#613,
  `packages/engine/domains/project/base-health.js`).

Never flaky, whatever the list says:

- a test of a file the change touches: it stays a real failure and is never recorded;
- a test that fails alone too, or fails twice on the same CI head: a real failure, sent back to
  the developer as before;
- a CI job with a failure its log names without a file or a test name (go test, cargo, dotnet
  without a location): never rerun as flaky, the agent is woken.

Simulated runs never write the list; agents' own test requests (`run/test-requests.js`) do not
either, since the tree is still changing.

## The list

One JSON file per project in the workspace: `backlog/flaky-tests/<project id>.json`
(`base-health-store.js` `flakyListPath`). Each entry: the file, the test, the count, the
platforms (a run's OS, `ci` for the CI), the last time, the recent times, the green streak and
the suite step that met it (`step`: `suite`, `e2e`…). `flakyRanking` sorts it, the most frequent
first (no screen shows the ranking yet).

A run that meets a known flaky test says so in the suite step's message and on the Run screen
(`fronts/build/views/run/run-flaky-tests.js`): "passed alone, 4th time this week". The screen
keeps every flaky test the run met, a clean round later included.

## On the pull request

A red CI whose only recognised failures (read from each failed job's log) are known flaky tests
reruns those jobs once per head (`ciFlakyRerun`; the run's log says `run.watcher_flaky_rerun`).
Green after it: each test is counted once more (`recordCiRerun`). Red again: a real failure,
the CI fix path as before.

## How a test leaves the list

- **Fixed**: the owner deletes its entry from `backlog/flaky-tests/<project id>.json` (no screen
  does it yet; `removeFlaky` is the helper a future screen calls).
- **20 green in a row** (`FLAKY_GREEN_TO_LEAVE`): a whole round of the suite step that recorded
  the test, passed, is a green for it (`recordRoundGreen`); a round of another step (the unit
  suite never runs a scenario) or an E2E round of only some scenarios is no green. An entry with
  no step (met only by the CI or the base check) gets its first green once a run's step meets
  it. A flaky failure in between starts the streak again.
