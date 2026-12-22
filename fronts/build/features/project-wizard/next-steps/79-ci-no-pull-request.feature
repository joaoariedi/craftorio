@screen-project-wizard-next-steps
Feature: A run whose CI step opened no pull request says so on its gate, with the reason
  A run whose CI step opened no pull request says so on its "CI failed" gate, with the reason, instead of
  "CI on  did not pass" (#79). The import's push warning of #79 is the full-screen import's (#606, #607).

  # E2E hook the developer adds (simulation only): CRAFTORIO_E2E_CI_NO_PR=<reason> makes a simulated run's CI step
  # answer that it opened no pull request (no PR URL, CI failed for an infra reason, the reason as its log), so
  # the run stops at the "CI failed" gate.
  @issue-79
  Scenario: A run whose CI step opened no pull request says on its gate that no PR was opened, and why
    Given the app is open where a simulated run's CI step opens no pull request because "the branch could not be pushed"
    When I open the Start panel
    And I choose the workflow "feature" in the Start panel
    And I pick "Remote (pull request)" for "Mode"
    And I start a simulated run with the task "Add a /health endpoint"
    Then the gate card of the step "CI failed" waits for my approval
    And the gate card says "no PR was opened: the branch could not be pushed"
    And the gate card does not say "did not pass"
