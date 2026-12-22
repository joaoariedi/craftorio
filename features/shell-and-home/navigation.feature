@screen-shell-and-home
Feature: Menu by the flow
  A thin bar of areas follows the work's flow: Home on top, then Plan, Build, Understand, Projects and
  Automation, with Terminals and Settings at its foot. Each area opens its menu beside the bar in
  screen order. The navigation holds the current project. The Supervisor conversation
  opens from the Workflows screen.

  # #622: the bar replaces the grouped sidebar of #254/#634 (no more folding groups). The screens are
  # checked in order, not as a closed list: Inbox and Discovery are lab screens (#215, off on the demo
  # workspace), Understand also holds the project's tabs, and Automation a Developer-mode group.
  # Assumption: the Settings menu lists the sections of today's Settings menu (App, Factory, System),
  # by their labels. Runs and Oracle have their own sidebar panels.
  @issue-254 @issue-622 @smoke
  Scenario: The bar of areas opens each area's menu with its screens in the order of the flow
    Given the app is open
    Then the bar of areas holds, top to bottom, "Home, Plan, Build, Understand, Projects, Automation, Terminals, Settings"
    And the navigation offers its shared controls and each area opens its menu:
      | area       | screens |
      | Plan       | Documents, Mockups |
      | Build      | Backlog, Roadmap, Pull requests, Releases |
      | Understand | Security, Quality, Tests, Activity, Code map, Reports |
      | Projects   | All projects, How it works, General, Advanced |
      | Automation | Runs, Workflows, Agents, Skills, Night watch, Usage |
      | Settings   | General, Interface, Notifications, Agents & CLIs, Execution, Backlog and roadmap, Budget, Oracle, Data and cache, Advanced, About |
    And the Down arrow on the "Plan" area of the bar moves the focus to "Build"
    And the Up arrow on the "Build" area of the bar moves the focus to "Plan"
    And the sidebar does not offer "Artifacts"
    And the sidebar does not offer "Supervisor"
    When I open "Pipelines" in the sidebar
    Then the Workflows screen is on its "Pipelines" tab
    And the "Workflows" screen is open in the "Automation" area

  # Assumes a second project can be added to the demo workspace (a project with its own synced backlog).
  # #622: the project selector beside the menu changes the project and keeps the screen; the choice
  # is kept across areas and after a reload.
  @issue-254 @issue-622
  Scenario: Choosing a project beside the menu shows that project's Backlog at once, and the choice is kept
    Given the app is open
    And the workspace has a second project "billing-service" whose backlog has the open issue "Refund a failed payment"
    When I open "Backlog" in the sidebar
    And I open the Board as a list
    Then the project beside the menu is "demo-app"
    And the list shows the issue "Add a /health endpoint"
    When I choose the project "billing-service" beside the menu
    Then the "Backlog" screen is open in the "Build" area
    And the list shows the issue "Refund a failed payment"
    And the list does not show the issue "Add a /health endpoint"
    And the project beside the menu is "billing-service"
    When I open "Usage" in the sidebar
    And I open "Security" in the sidebar
    Then the project beside the menu is "billing-service"
    When I reload the app
    And I open "Backlog" in the sidebar
    Then the project beside the menu is "billing-service"

  # #417: the centre kept two items per run ("Run started", then "Run succeeded"), "#1" for a local issue
  # and an English-only "Roadmap finished"; now one item per run, updated in place with its final state,
  # keyed like the Backlog (L-1) with its issue's title and where it leads, and a translated roadmap notice
  @issue-254 @issue-417
  Scenario: The Oracle's Updates keeps one notification per run and one for the roadmap's end
    Given the app is open
    And the demo roadmap holds only one stage, planning the local issues "Export the harvest" and "Print the planting log"
    When I open "Roadmap" in the sidebar
    And I run stage 1 of the roadmap as a simulation
    And I open Notifications in the Oracle updates
    Then the notification centre is open
    And the notification centre shows the notice "Roadmap finished" naming "demo-app", with the destination "Open Roadmap"
    And the notification centre lists 2 items with the destination "Open run"
    And the notification centre's item of "Export the harvest" shows the issue key "L-1", the state "succeeded" and the destination "Open run"
    And the notification centre's item of "Print the planting log" shows the issue key "L-2", the state "succeeded" and the destination "Open run"

  # No screen shows a Supervisor button in the header: the "app opens" journey of app.feature (#220)

  @issue-264
  Scenario: The Workflows screen opens the Supervisor chat as a drawer on the right
    Given the app is open
    And the Oracle asked the Supervisor to restart the dispatch because "The roadmap stopped after a refused start"
    When I open "Definitions" in the sidebar
    And I open the Supervisor from the Workflows screen
    Then the Supervisor chat opens as a drawer on the right
    And the Supervisor chat shows a request marked "Request from the Oracle at" with its time
    And the Workflows screen is on its "Definitions" tab

  # #409: a round button in the bottom-right corner on every Workflows tab (like the Backlog's Product
  # Owner) replaces the header's "◆ Supervisor" button
  @issue-409
  Scenario: The Supervisor's round button opens its drawer from the Definitions and Builder tabs
    Given the app is open
    When I open "Definitions" in the sidebar
    Then the Workflows screen shows the Supervisor's round button in its bottom-right corner
    And the Workflows screen has no other Supervisor button
    When I open the Supervisor from its round button
    Then the Supervisor chat opens as a drawer on the right
    When I close the Supervisor chat
    And I open "Builder" in the sidebar
    Then the Workflows screen is on its "Builder" tab
    And the Workflows screen shows the Supervisor's round button in its bottom-right corner
    When I open the Supervisor from its round button
    Then the Supervisor chat opens as a drawer on the right

  # Two simulated runs: the first waits at its gate, the second is paused after its current step (a
  # listed run with no gate, so the sidebar shows two runs and one gate, steadily); Concurrent runs is
  # turned on first, as it is off by default.
  # journey (#220), release lane: out of @quarantine, run with CRAFTORIO_E2E_SLOW=1 (release, night);
  # rewritten: the feature run stops at a human gate only in the "Validated" mode
  # #622: no folding groups any more; the longest menu, Settings' (App, Factory, System), overflows the
  # short window and its last section, About, is reached by scrolling
  @issue-411 @issue-622 @slow
  Scenario: In a short window with the longest area menu open, the runs stay pinned under the menu, and scrolling the menu reaches its last screen
    Given the app is open in a 1400x600 window
    And concurrent runs are on
    When I open the Start panel
    And I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    Then a gate card waits for my approval
    When I start a simulated run with the task "Write the changelog"
    And the simulated run is paused through the engine
    Then the run's status is "Paused" with the id "paused"
    When I open "Settings" in the sidebar
    Then the sidebar queue lists 2 runs, 1 of them waiting at a gate
    And the sidebar menu is taller than its space and scrolls
    And the runs in the sidebar are in view without scrolling
    And the runs footer is pinned to the bottom of the sidebar
    When I scroll the sidebar menu to its end
    Then "About" in the sidebar is in view above the runs
    And the runs in the sidebar have not moved
