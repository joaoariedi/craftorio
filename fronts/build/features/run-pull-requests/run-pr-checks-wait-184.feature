@screen-run-pull-requests
Feature: A Remote run says when it waits for its pull request's checks, and does not wait for a CI that never comes
  While the "Pull request and CI" step of a Remote run polls its pull request and no check is registered
  on it yet, the run's Merge station and its status say "waiting for the PR's checks (none yet)", not just
  "Running". In a project whose CI does not run on pull requests, a Remote run opens its pull request,
  says it was not tested on CI, and goes straight on to the PR monitor: it never sits at Merge waiting
  for checks that will not come (#184).

  # What these scenarios stand on (#184), on top of #809's (fronts/build/features/run-pr-monitor-809.feature):
  # - A simulated run of Feature in "Remote (pull request)" mode, Validation left Automatic (no gate before
  #   Merge). Its PR is the simulation's own, #42.
  # - First scenario: the run is started the way the Start panel starts one (window.api.startRun, channel
  #   run:start) with the simulation scenario mockSequences.probes: { ci: ['none'] } (machine-actions.js:
  #   the pr_checks probe of the step ci answers "none" on every poll; the Start panel has no such choice),
  #   then shown on the Run screen (window.showRun). Within wait.grace (10m) the engine keeps polling, so
  #   the run stays at Merge with no check on its PR.
  # - Second scenario: the demo project's checkout holds a GitHub Actions workflow that runs on pushes to
  #   main only (.github/workflows/ci.yml, `on: push`, no `pull_request`). Assumption for the developer:
  #   the engine tells from the repository's CI definitions that its CI does not run on pull requests
  #   (also in a simulated run), so the run takes pr_open (fragments/pr-pipeline.yaml, #630) instead of
  #   the ci wait, and no pr_checks probe is recorded in its events (step.probe). The PR body's note "Not
  #   tested on CI: the repository's CI does not run on pull requests" is the CI pusher's text on the
  #   platform, which a simulated run does not write: unit tests cover it, not these scenarios.
  # - The PR is faked as in #809 (the E2E PR file read by host.readPrJson): open, mergeable, with no
  #   check (statusCheckRollup empty), so the PR monitor's CI line reads "does not run on PRs".
  # - Third scenario (#402, #397's case): as the first, but every pr_checks poll answers the PR watcher's
  #   snapshot of a PR whose job "test" failed (its log not available yet) while job "e2e" still runs
  #   (seeded in pr-checks-wait.steps.js). The watcher does not wake the ci agent (status pending) and the
  #   Merge station says "waiting for the failed job's log".

  # #621: every pull request of a run is born a draft and is ready only once its whole pipeline passed. While the
  # step ci waits on its checks, the Merge station also says the pull request is "draft, testing" (the run-station
  # pill, exists). A project with no CI on pull requests has nothing to wait for: its suite ran whole on this
  # computer, so the pull request becomes ready at once and says where it was tested: the PR monitor's line "State"
  # (NEW data-testid pr-monitor-state, pr-monitor.steps.js) reads "ready" and "tested on this computer".
  # Assumption: the run's other ways to say why (it gave up and the pull request stays a draft, a CI that skips
  # drafts, drafts not available on the repository) start from engine states a simulated run does not reach within
  # an E2E scenario's time (the 10m wait.grace, a platform refusing drafts): unit tests cover them. Budget unchanged:
  # existing steps only, no new scenario.
  @issue-184 @issue-621
  Scenario: While its pull request has no check yet, the Merge station and the run's status say it waits for the PR's checks
    Given the app is open
    And a simulated Feature run in "Remote (pull request)" mode is open whose pull request has no check registered yet
    Then the run's "Merge" station says "waiting for the PR's checks (none yet)"
    And the run's "Merge" station says "draft, testing"
    And the run's status says "waiting for the PR's checks (none yet)"
    And the run is running

  @issue-184 @issue-621
  Scenario: In a project whose CI does not run on pull requests, a Remote run goes straight from its pull request to the PR monitor
    Given the app is open with the pull request #42 open on the platform
    And the demo project's CI runs only on pushes to "main", not on pull requests
    When I open the Start panel
    And I choose the workflow "Feature" in the Start panel
    And I pick "Remote (pull request)" for "Mode"
    And I start a simulated run with the task "Add a /health endpoint"
    Then the run waits in the PR monitor of the pull request #42
    And the PR monitor shows "does not run on PRs" for "CI"
    And the PR monitor shows "ready" for "State"
    And the PR monitor shows "tested on this computer" for "State"
    And the run's "Merge" station does not say "waiting for the PR's checks"
    And the run did not poll its pull request's checks

  @issue-402
  Scenario: While a failed job's log is not available yet and another job still runs, the Merge station says it waits for the failed job's log
    Given the app is open
    And a simulated Feature run in "Remote (pull request)" mode is open whose pull request has a failed job while another job still runs
    Then the run's "Merge" station says "waiting for the failed job's log"
    And the run is running
