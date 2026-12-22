@screen-backlog-local
Feature: A project with no remote keeps a local backlog, so its first issue needs no repository
  A project started empty in the import (no repository; the simulated app has no gh / glab signed in) has a local
  backlog: its issues live in the workspace, so the Backlog's "New issue", the Product Owner and the Roadmap work as
  they do for a project with a repository, and nothing is sent to a platform (#35). The project's Next steps start
  with "Create an issue with the PO". #607: the project is created through the full-screen import.

  # Until #35 (since #25) such a project was refused: "This project has no repository" on the Backlog and the
  # Roadmap with Sync and New issue… disabled, "Add a repository to create issues" first on Next steps, and the
  # Product Owner's drawer saying "This project has no repository: …". A request of eight words or more gets a
  # simulated draft at once; in simulation Create only previews the filing.
  # not merged with the Backlog scenario below and the Create + roadmap scenario of
  # 38-local-backlog-simulation.feature (#220): the Backlog checks would read a backlog with a simulated issue
  # and a running stage instead of an empty one, and "New issue" opens a drawer no step closes
  @issue-35 @issue-607
  Scenario: A new project created without a repository starts its Next steps with the Product Owner, who drafts its first issue
    Given the app is open
    When I open the new project import
    And I choose to start an empty project in the import
    And I name the project "Garden Log" in the import
    And I create the empty project in the import
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Garden Log" is open
    And the first step of the Next steps card is "Create an issue with the PO" with the button "Open the PO"
    When I click "Open the PO" in the Next steps card
    Then the Product Owner's chat is open on "Register an issue" for the project "Garden Log"
    When I ask the Product Owner "Let gardeners export their planting log as a CSV file from the log screen"
    Then the Product Owner answers
    And the Product Owner's drawer shows a draft of the issue, ready to create
    And the Product Owner's drawer does not say the project has no repository

  # #277: New issue asks what the issue is: a type picker, the one suggested by the request pre-selected (a request
  # that fixes a crash suggests Fix); #288: and whether it is a breaking change, a checkbox left unticked.
  # #403: New issue is the Backlog's primary button and opens its own "New issue" drawer: the type is one of
  # Feature / Fix / Other and the checkbox reads "Breaks compatibility". Assumption: the drawer still suggests the
  # type from the request, as the Start panel did.
  @issue-35 @issue-277 @issue-288 @issue-403 @issue-607
  Scenario: The Backlog of a project with no repository offers New issue as its primary button, which opens the New issue drawer, and no Sync
    Given the app is open
    When I open the new project import
    And I choose to start an empty project in the import
    And I name the project "Garden Log" in the import
    And I create the empty project in the import
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Garden Log" is open
    When I open "Backlog" in the sidebar
    And I choose the project "Garden Log" beside the menu
    Then the open screen does not say "This project has no repository"
    And the Backlog does not offer "Sync"
    And the Backlog's primary button is "New issue"
    When I choose "New issue" on the Backlog
    Then the "New issue" drawer opens, naming "in Garden Log · local backlog"
    When I write "Fix the crash when the harvest list is empty" in the "What needs to be done?" field of the "New issue" drawer
    Then the issue type picker offers "Feature, Fix, Other", with "Fix" selected
    And the "New issue" drawer offers the checkbox "Breaks compatibility", unticked
