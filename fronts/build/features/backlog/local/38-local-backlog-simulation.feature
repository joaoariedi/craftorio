@screen-backlog-local
Feature: In simulation, a project with no repository gets its first issue in its local backlog, marked as simulated
  A project with no repository keeps a local backlog (#35). In simulation, the Product Owner's Create adds the draft
  to that local backlog as a simulated issue, and Create + roadmap also adds it to the roadmap; a simulated issue run
  files its draft there too. The Backlog and the roadmap card mark these issues as simulated, and one action removes
  them all (#38). A project with a repository still only previews the filing.

  # Until #38 Create + roadmap only said "Preview (simulated): nothing was filed…", the Backlog stayed at 0 and the
  # Roadmap empty, and a simulated issue run ended with no issue filed. A request of eight words or more gets a
  # simulated draft at once. #607: the empty project is created through the full-screen import.
  @issue-38 @issue-607
  Scenario: The Product Owner's Create + roadmap gives a new project with no repository a simulated issue on a roadmap stage, which runs as a simulation
    Given the app is open
    When I open the new project import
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
    And the Product Owner's drawer shows a draft of the issue, ready to create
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

  # not merged with "Create and plan" below and the 39-73 local-backlog states (#220): one walk would chain
  # four issue runs, and "the issue run waits for my review" / "the run ends successfully" would then read
  # whichever run is newest; kept apart until those steps name their run
  # #403: New issue opens its own "New issue" drawer (until #403 the Start panel on the issue workflow): one labelled
  # field and one primary button, "Create issue", which starts the same issue run (simulated: the app runs in
  # simulation only) and opens it. Assumption: the run opens after Create issue, as it did after the Start panel's Start.
  @issue-38 @issue-403
  Scenario: A simulated issue run files its draft in the local backlog as a simulated issue, and one action removes the simulated issues only
    Given the app is open
    And the workspace has a project "garden-log" with no repository and the open local issue "Export the harvest"
    When I open "Backlog" in the sidebar
    And I choose the project "garden-log" beside the menu
    And I choose "New issue" on the Backlog
    Then the "New issue" drawer opens, naming "in garden-log · local backlog"
    And the "New issue" drawer has a single primary button "Create issue"
    When I write "Let gardeners print their planting log from the log screen" in the "What needs to be done?" field of the "New issue" drawer
    And I click "Create issue" in the "New issue" drawer
    Then the issue run waits for my review of its draft
    When I choose to create the issue at the review
    Then the run ends successfully
    When I open "Backlog" in the sidebar
    And I choose the project "garden-log" beside the menu
    Then the local backlog lists the issue "Export the harvest"
    And the local backlog lists 1 simulated issue
    And the local backlog's issue "Export the harvest" is not marked as simulated
    When I remove the simulated issues from the Backlog
    Then the local backlog lists the issue "Export the harvest"
    And the local backlog lists no simulated issue

  # #403: the issue run starts from the New issue drawer
  @issue-38 @issue-403
  Scenario: Create and plan at a simulated issue run's review plans its simulated issue on the roadmap
    Given the app is open
    And the workspace has a project "garden-log" with no repository and the open local issue "Export the harvest"
    When I open "Backlog" in the sidebar
    And I choose the project "garden-log" beside the menu
    And I choose "New issue" on the Backlog
    And I write "Let gardeners print their planting log from the log screen" in the "What needs to be done?" field of the "New issue" drawer
    And I click "Create issue" in the "New issue" drawer
    Then the issue run waits for my review of its draft
    When I choose to create and plan the issue at the review
    Then the run ends successfully
    When I open "Backlog" in the sidebar
    And I choose the project "garden-log" beside the menu
    Then the local backlog lists 1 simulated issue
    When I open the Roadmap
    Then the roadmap has one stage, whose one item is marked as simulated
