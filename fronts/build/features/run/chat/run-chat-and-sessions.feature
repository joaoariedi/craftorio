@screen-run-chat
Feature: A run's chat, its sessions and its step terminals
  A simulated run of the demo project, started from the Start panel, stops at its human gates.

  @issue-288
  Scenario: The chat of a run interrupted at a gate says where it stopped and offers Resume
    Given the app is open
    And the demo project has a run "int00288" interrupted at the gate "Developer check"
    When I open "Runs" in the sidebar
    And I search the runs for "int00288"
    And I open the chat of the run "int00288" from the list
    Then the run chat notes "Interrupted at Developer check"
    And the run chat does not say "Waiting for an answer."
    And the run chat offers a Resume button

  @issue-288
  Scenario: Resume in the chat of an interrupted run opens the resume dialog on the stopped step
    Given the app is open
    And the demo project has a run "int00288" interrupted at the gate "Developer check"
    When I open "Runs" in the sidebar
    And I search the runs for "int00288"
    And I open the chat of the run "int00288" from the list
    And I click Resume in the run chat
    Then the resume dialog opens with the step "Developer check" preselected

  # ---- #301: the Warm Up step of Feature (once AI Development, local hero) ---------------------------
  # A read-only agent step "Warm Up" (step warm_up, agent mapper) maps the code before Develop. It is
  # an agent step like the others: no new screen.

  @issue-320
  Scenario: The agents table says which sessions resume warm, which start fresh from a note, and which are closed
    Given the app is open
    And the demo project has a run "wrm00320" stopped at the gate "Developer check" whose persistent "reviewer" last turn ended 18 minutes ago with a context of 60000 tokens
    And its "developer" works from a handoff note, its last turn ended 25 minutes ago
    And its "mapper" session is closed
    And the window is wide enough for every column of an open run
    When I open "Runs" in the sidebar
    And I search the runs for "wrm00320"
    And I open the row of the run "wrm00320" in the list
    Then the next turn of the run's "reviewer" session shows "warm" and "min left"
    And the next turn of the run's "developer" session shows "fresh from note"
    And the next turn of the run's "mapper" session shows "—"

  @issue-320
  Scenario: A persistent session idle for more than an hour resumes cold, with its context size
    Given the app is open
    And the demo project has a run "cld00320" stopped at the gate "Developer check" whose persistent "reviewer" last turn ended 180 minutes ago with a context of 140000 tokens
    And the window is wide enough for every column of an open run
    When I open "Runs" in the sidebar
    And I search the runs for "cld00320"
    And I open the row of the run "cld00320" in the list
    Then the next turn of the run's "reviewer" session shows "cold" and "140K"

  # ---- #369: a Claude turn on a model the installed Claude Code does not know ----------------------
  # Claude Code prices a turn on a model it does not know (stderr `[claude-code:unrecognized_model]`)
  # at Opus rates; the app prices it from its tokens instead, or shows the cost as unknown when it has
  # no price for the model. The runs are seeded finished (fronts/build/features/steps/turn-costs.steps.js): the
  # session snapshot's cost_estimate { source, model, cli_version, cli_cost_usd }.

  @issue-465 @issue-407
  Scenario: An ended suite step's card offers "Live terminal" and "↗", and Live terminal shows its log read-only
    Given the app is open
    And the demo project has a finished AI Development run "sui00304" whose suite ran the affected tests, then the whole suite
    When I open "Runs" in the sidebar
    And I search the runs for "sui00304"
    And I view the run "sui00304" from the list
    And I open the run's "Steps" list
    Then the "Suite" step card offers "Live terminal" and "↗"
    And the "Suite" step card offers no "Open in CLI" button
    When I click "Live terminal" on the "Suite" step card
    Then a read-only terminal tab opens for "Suite"
    And the terminal shows "npm test"

  @issue-465 @issue-407
  Scenario: An agent step keeps its session's terminal buttons
    Given the app is open
    And the demo project has a finished AI Development run "sui00304" whose suite ran the affected tests, then the whole suite
    When I open "Runs" in the sidebar
    And I search the runs for "sui00304"
    And I view the run "sui00304" from the list
    And I open the run's "Sessions" dialog
    And I select the run's "developer" session
    Then the session offers "Live terminal" and "Open in CLI"
