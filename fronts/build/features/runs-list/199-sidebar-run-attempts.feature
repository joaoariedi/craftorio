@screen-runs-list
Feature: The sidebar shows a retried item as one card with its attempts
  After a Retry, the sidebar's run list no longer shows the failed run and the new one as two
  identical cards: the runs of the same roadmap item (or a Retry of the same issues and workflow) are
  one card, showing the latest attempt's state and an "attempt 2" chip. The card unfolds to the
  earlier attempts (their state, when, why they failed), each opening its run. A failed run with no
  newer attempt stays listed as before.

  # The failed run (features/steps/sidebar-run-attempts.steps.js) is a seeded feature.yaml run of the
  # demo roadmap item's issues, recorded on the item; it enters the sidebar when it is opened from
  # Workflows › Runs. The Retry is the run a Retry starts (the same issues, workflow and project), a
  # simulation recorded on the item as its run; slow simulated turns keep it running, short of any
  # gate (a run waiting at a gate is never folded), while the sidebar is checked.

  @issue-199
  Scenario: After a failed run is retried, the sidebar shows one card for the item with "attempt 2" and the new run's state
    Given the app is open with slow simulated turns
    And the roadmap item "Run reports" has a run "fal00199" that failed in its tests
    When I open "Runs" in the sidebar
    And I search the runs for "fal00199"
    And I view the run "fal00199" from the list
    And I retry the roadmap item "Run reports" as a simulated run
    Then the sidebar lists the roadmap item "Run reports" as one card, the card of its new run
    And the sidebar card of "Run reports" shows the attempt chip "attempt 2"
    And the sidebar card of "Run reports" shows that its run is running

  @issue-199
  Scenario: Unfolding the card lists the earlier failed attempt, which opens its run
    Given the app is open with slow simulated turns
    And the roadmap item "Run reports" has a run "fal10199" that failed in its tests
    When I open "Runs" in the sidebar
    And I search the runs for "fal10199"
    And I view the run "fal10199" from the list
    And I retry the roadmap item "Run reports" as a simulated run
    And I unfold the sidebar card of "Run reports"
    Then the sidebar card of "Run reports" lists the earlier attempt "fal10199" as "Failed", with why it failed
    When I click the earlier attempt "fal10199" in the sidebar card of "Run reports"
    Then the run screen shows the run "fal10199"

  @issue-199
  Scenario: A failed run with no newer attempt stays its own card, with no attempt chip
    Given the app is open
    And the roadmap item "Run reports" has a run "fal20199" that failed in its tests
    When I open "Runs" in the sidebar
    And I search the runs for "fal20199"
    And I view the run "fal20199" from the list
    Then the sidebar lists the run "fal20199" as its own card, reading "Stopped at"
    And the sidebar card of "fal20199" shows no attempt chip and nothing to unfold
