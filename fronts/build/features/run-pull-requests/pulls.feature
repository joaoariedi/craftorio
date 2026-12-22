@screen-run-pull-requests
Feature: A PRs screen lists every open pull request of the project by what it needs from me
  The "PRs" entry of the menu ("MRs" on GitLab) opens a screen with every open pull request of the
  project, grouped by what it needs: "Need you" (ready to merge, changes requested, a conflict),
  "Waiting" (CI running, someone else's review) and "Others" (Dependabot, a pull request no run
  opened). The menu entry counts the ones that need me. Selecting a pull request shows it beside the list,
  with Merge, "Merge ignoring protection" and Close; one no run opened offers no "Ask for a fix".
  Stacked pull requests sit together in their merge order, and only the bottom one offers Merge.
  Since #231 this screen is the one that was the lab "Preview" (225-prs-list-states.feature), for everyone:
  no Preview tab, no sample data, no Developer mode needed; the old list is gone.

  # What these scenarios stand on (#812), on top of #809's, #810's and #811's:
  # - The demo project is on GitHub (https://github.com/example/demo-app), so the entry reads "PRs".
  # - The platform's open pull requests are a JSON file in the launch's scratch folder, given to the app
  #   with CRAFTORIO_E2E_PR_FILE (the E2E PR file of features/support/electron-main.js), in the shape
  #   { pulls: [ ...one gh `pr view --json` answer per pull request, with number, title, url, author,
  #   headRefName, baseRefName ] }.
  # - For the developer: the E2E launch's fake platform (features/support/electron-main.js) is extended
  #   for a file with `pulls`: `gh pr list` answers the pulls whose state is OPEN, `gh pr view <n>`
  #   answers the pull `n`, and a merge or close of `n` is recorded in global.craftorioE2E.prActions as
  #   today and rewrites that pull's state (MERGED / CLOSED).
  # - A pull request a run opened: the steps write a finished run of Feature in Remote mode whose
  #   pr_open step gave that pull request's number and URL (the shape of #797's finished run,
  #   fronts/build/features/steps/roadmap-waiting-merge.steps.js); Dependabot's pull request has no run.

  # #231: these scenarios read the new screen (features/steps/pulls.steps.js lists its test ids): the entries
  # (pulls-preview-entry), its groups (needYou, waiting, others), the selected pull request's pane and its buttons
  # (pr-merge, pr-merge-admin, pr-close, from the engine's mergeOptions; Merge asks no question), the stack's
  # "stack <position>/<size>" marks, and its empty text (pulls-preview-empty: "This project has no open pull
  # request." when nothing is open and nothing is searched).
  # Budget (#231, e2e-suites.json, suite run-pull-requests): stepDefinitions 116 -> 117 (+1, net): "I open the PRs
  # screen's Preview tab" is gone (-1); "I open the pull request from the run's PR card" and "the PRs screen shows
  # the details of the pull request #{int}" are new (+2; run-pr-fix-811.feature: no phrase opens the PRs screen
  # from a run). Scenarios unchanged (18).
  # #422: with the project's auto-merge on (.craftorio/project.yaml `auto_merge`), a pull request a run opened says
  # its auto-merge state on the PRs screen: #103, whose CI is still running, reads "Auto-merge on · waiting for
  # checks", and #101, ready, reads "Auto-merge on · merging" (the screen says what the project's auto-merge rule
  # does with each run's pull request). Craftorio merges by itself only from a run that still waits on its pull
  # request (the PR monitor); the runs here are finished, so #101 still offers the person's Merge.
  # Budget (run-pull-requests): stepDefinitions raised 117 -> 119 for #422, the suite was at its limit: +2 phrases no
  # existing one says (the demo project with auto-merge on: no step seeds a project's auto-merge; a pull request's
  # auto-merge state: no step reads a text of one pull request). Scenarios unchanged (18).
  # #621: every pull request of a run is born a draft and is ready for review only once its whole pipeline passed.
  # #105, a run's draft whose checks still run (gh's isDraft), reads "draft, testing" and waits under "Waiting": it
  # asks nobody for a review, so the menu's count stays 2; #101, ready, reads "ready" (data-testid pull-review-state,
  # features/steps/pulls.steps.js). Budget unchanged: #422's "shows the auto-merge state" step now reads a pull
  # request's states by name ("auto-merge", "review"), one definition; scenarios unchanged.

  @issue-812 @issue-231 @issue-422 @issue-621
  Scenario: The PRs screen groups the simulated pull requests by what they need, says the auto-merge state of one waiting for its checks, shows a run's draft as testing, and merges a ready one
    Given the app is open with these pull requests open on the platform:
      | number | title                              | author          | state             | run |
      | 101    | Add a /health endpoint             | e2e-owner       | ready to merge    | yes |
      | 102    | Rate limit the login               | e2e-owner       | changes requested | yes |
      | 103    | Paginate the orders list           | e2e-owner       | CI running        | yes |
      | 104    | Bump express from 4.18.2 to 4.19.2 | dependabot[bot] | ready to merge    | no  |
      | 105    | Export the orders as CSV           | e2e-owner       | draft, testing    | yes |
    And the demo project has auto-merge on
    Then the "PRs" menu entry counts 2 pull requests that need me
    When I open "PRs" in the sidebar
    Then the PRs screen lists the pull requests #101 and #102 under "Need you"
    And the PRs screen lists the pull request #103 under "Waiting"
    And the pull request #103 shows the auto-merge state "Auto-merge on · waiting for checks"
    And the pull request #101 shows the auto-merge state "Auto-merge on · no run is merging it"
    And the PRs screen lists the pull request #104 under "Others"
    And the PRs screen lists the pull request #105 under "Waiting"
    And the pull request #105 shows the review state "draft, testing"
    And the pull request #101 shows the review state "ready"
    And the pull request #101 offers Merge and Close
    And the pull request #104 offers no "Ask for a fix"
    When I merge the pull request #101 from the PRs screen
    Then the platform was asked to merge the pull request #101 with a merge commit
    And the pull request #101 no longer waits for me on the PRs screen
    And the "PRs" menu entry counts 1 pull request that needs me

  @issue-812 @issue-231
  Scenario: Stacked pull requests sit together in their merge order and only the bottom one offers Merge
    Given the app is open with these pull requests open on the platform:
      | number | title              | author    | state          | run | base           | head           |
      | 201    | Orders: data model | e2e-owner | ready to merge | yes | main           | stack/orders-1 |
      | 202    | Orders: API        | e2e-owner | ready to merge | yes | stack/orders-1 | stack/orders-2 |
      | 203    | Orders: screen     | e2e-owner | ready to merge | yes | stack/orders-2 | stack/orders-3 |
    When I open "PRs" in the sidebar
    Then the PRs screen shows the pull requests #201, #202 and #203 together as a stack, in that order
    And the pull request #201 offers Merge and Close
    And the pull request #202 offers no Merge
    And the pull request #203 offers no Merge

  @issue-812 @issue-231
  Scenario: A project with no open pull request shows an empty PRs screen and no count in the menu
    Given the app is open with no pull request open on the platform
    Then the "PRs" menu entry shows no count
    When I open "PRs" in the sidebar
    Then the PRs screen says the project has no open pull request
    And the PRs screen lists no pull request
