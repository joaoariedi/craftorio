@exploratory @issue-222 @screen-exploratory
Feature: Exploratory battery: after the onboarding, in simulation
  The battery's run checks that need no real model (docs/agents/testing/exploratory.md, part 3: F1, F2, F13,
  F14). Simulation only; F3 to F12, F15 and F16 (real models, projects with planted defects) stay manual.

  # F1 and F13 start on a real first start. F2 and F14 need what only the demo workspace seeds (a fake platform
  # answering for the pull request; a roadmap with a failed item), so they open on it. F2's PR is the fake platform's
  # file (features/support/electron-main.js), never a real remote.
  # F1 picks Validation "Validated" (#777) to wait at a gate: "Automatic" ends a simulated run without one (#220).
  @F1
  Scenario: F1, a feature run in Local mode on a project imported from a local repository
    Given the app is open on a new workspace
    And a local git repository is ready to import
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Sample Repo" is open
    When I choose Start workflow on the project page
    And I choose the workflow "Feature" in the Start panel
    And I pick "Local" for "Mode"
    And I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    Then the run is running
    And a gate card waits for my approval

  @F2
  Scenario: F2, a feature run in PR mode waits in the PR monitor and ends on the merge
    Given the app is open with the pull request #42 open on the platform
    And the pull request #42 on the platform is ready to merge
    When I open the Start panel
    And I choose the workflow "Feature" in the Start panel
    And I pick "Remote (pull request)" for "Mode"
    And I start a simulated run with the task "Add a /health endpoint"
    Then the run waits in the PR monitor of the pull request #42
    And the PR monitor shows "Ready to merge" for "Result"
    And the run offers no Approve
    When the pull request #42 is merged on the platform
    Then the run ends successfully

  @F13
  Scenario: F13, the Product Owner files an issue on a new project, its roadmap stage starts
    Given the app is open on a new workspace
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I choose to start an empty project in the import
    And I name the project "Garden Log" in the import
    And I create the empty project in the import
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Garden Log" is open
    When I click "Open the PO" in the Next steps card
    Then the Product Owner's chat is open on "Register an issue" for the project "Garden Log"
    When I ask the Product Owner "Let gardeners export their planting log as a CSV file from the log screen"
    Then the Product Owner answers
    When I click "Create + roadmap" on the Product Owner's draft
    Then the Product Owner says the issue was filed in the local backlog
    When I close the Product Owner
    And I open "Backlog" in the sidebar
    And I choose the project "Garden Log" beside the menu
    Then the local backlog lists 1 issue, marked as simulated
    When I open the Roadmap
    Then the roadmap has one stage, whose one item is marked as simulated
    When I run stage 1 of the roadmap as a simulation
    And I show all the items of the roadmap
    Then stage 1 of the roadmap has started

  @F14
  Scenario: F14, the Night watch retries a failed item by default and offers Skip only by hand
    Given the app is open
    When I open "Night watch" in the sidebar
    Then the permission "Retry a failed roadmap item" is ticked
    And the permission "Skip an item" is not ticked
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    Then the roadmap item "Workspace safety and recovery" shows the status "Failed to start"
    And the roadmap item "Workspace safety and recovery" offers Retry and Skip, enabled
