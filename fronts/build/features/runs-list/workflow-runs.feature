@screen-runs-list
Feature: Runs filtered by workflow
  Workflows › Runs offers a workflow filter beside its status chips: it lists the workflows that have
  runs, each with its run count, and picking one shows only that workflow's runs. It combines with
  the status chips, "Show simulated" and the search, the chips count what it keeps, "All workflows"
  clears it, and the choice stays while moving between the screen's tabs.

  # Assumes the demo workspace (scripts/screenshot/views/roadmap.js): the AI Development (local hero)
  # runs "-run00233" and "-run00308" (succeeded), "-old00233" (failed) and "-cch00320" (stopped at a
  # gate, read as interrupted), and the Software Development (local hero) runs of the roadmap, among
  # them "-run00013" (failed) and "-run00009" (succeeded). None of them is simulated.

  @issue-310
  Scenario: Picking a workflow lists only its runs, with its run count
    Given the app is open
    When I open "Runs" in the sidebar
    And I filter the runs by the workflow "AI development local hero"
    Then every run row shows the workflow "AI development local hero"
    And the run list shows the run "run00233"
    And the run list does not show the run "run00013"
    And the workflow filter counts as many runs for "AI development local hero" as the list shows
    And the "All" status chip counts the runs listed

  @issue-310
  Scenario: The workflow filter combines with the Failed chip, whose count follows it
    Given the app is open
    When I open "Runs" in the sidebar
    And I filter the runs by the workflow "AI development local hero"
    And I click the "Failed" status chip of the runs
    Then the run list shows the run "old00233"
    And the run list does not show the run "run00013"
    And the run list does not show the run "run00233"
    And every run row shows the workflow "AI development local hero"
    And the "Failed" status chip counts the runs listed

  @issue-310
  Scenario: The workflow filter stays while moving between tabs, and "All workflows" clears it
    Given the app is open
    When I open "Runs" in the sidebar
    And I filter the runs by the workflow "AI development local hero"
    And I open "Definitions" in the sidebar
    And I open "Runs" in the sidebar
    Then the Workflows screen is on its "Runs" tab
    And the runs are still filtered by the workflow "AI development local hero"
    And the run list does not show the run "run00009"
    When I show the runs of all workflows
    Then the run list shows the run "run00009"
    And the run list shows the run "run00233"

  # The demo workspace has Simulation mode on (features/support/app.js); the Given step adds two finished
  # simulated runs that succeeded in the last hour, whose ids end in "sim00001" and "sim00002".
  @issue-406
  Scenario: In Simulation mode the simulated runs are listed and counted, and a line says when they are hidden
    Given the app is open
    And the workspace has 2 simulated runs that succeeded in the last hour
    When I open "Runs" in the sidebar
    Then the "Show simulated" box of the runs is ticked
    And the run list shows the run "sim00001"
    And the run list shows the run "sim00002"
    When I note how many runs succeeded in the last 24 hours, per the runs summary
    And I untick "Show simulated" on the runs
    Then a line above the runs says "2 simulated runs hidden" with a "Show" action
    And the run list does not show the run "sim00001"
    And the run list does not show the run "sim00002"
    And the runs summary counts 2 fewer runs succeeded in the last 24 hours than I noted
    When I click "Show" on the hidden simulated runs line
    Then the "Show simulated" box of the runs is ticked
    And the run list shows the run "sim00001"
    And the run list shows the run "sim00002"
    And the runs summary counts 0 fewer runs succeeded in the last 24 hours than I noted

  # #424: the run queue (#423). The demo roadmap is replaced by two planned stages of simulated
  # software-development-local-hero items in Automatic mode (roadmap.steps.js, as roadmap-states.feature's
  # #391 scenarios): "Pause item A" and "Pause item B" (issue #3912) in stage 1, "Pause item C" in stage 2.
  # Concurrent runs is off: one run slot, simulations included, so once A holds it B is queued, waiting
  # for a free run slot (C waits for its stage, not for a slot: it is not in the queue). A simulated run
  # takes some 20 to 60 s at mock delay scale 1, the window in which B stays queued; when A ends, B starts
  # and leaves the queue while Runs is open (live, no reload), and the sidebar stops counting a queued item.
  @issue-424 @issue-771
  Scenario: With the only run slot busy, the sidebar counts the queued item, its panel lists it, and Runs shows it in the Queue until it starts
    Given the app is open with simulated turns of a few seconds
    And the roadmap has two planned stages, items A and B in stage 1 and item C in stage 2, one run at a time
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    And I switch the roadmap to "All"
    And I resume the roadmap as a simulation
    Then the roadmap item "Pause item A" has started
    And the sidebar's queue indicator reads "1 queued"
    When I open Runs from the sidebar queue
    Then the Workflows screen is on its "Runs" tab
    And the Queue above the runs lists "Pause item B" at position 1, with its issue "#3912", why it waits and since when
    When I open the run queue from the sidebar's indicator
    Then the run queue panel lists "Pause item B"
    When I click "Pause item B" in the run queue panel
    Then the roadmap item "Pause item B" has not started
    When I open "Runs" in the sidebar
    Then the Queue above the runs empties as "Pause item B" starts, without a reload
    And the sidebar queue has no queued or waiting runs
