@screen-workflows-repository
Feature: Workflows a repository declares
  A repository declares its workflows in its manifest: bundled ones by name, its own copies by file.
  The Workflows screen lists them in their category sections with a "repository @ <short sha>" badge,
  read-only. A repository workflow stays off until the owner accepts it for that commit: until then
  it sits highlighted at the top of the page, with an orange count in the menu, and accepting moves
  it to its category section. A malformed manifest is reported on the Workflows screen and the
  project runs on the workspace's workflows. The Definitions tab groups the workflows by what they are
  for (#289): Code & Build, Ship & Maintain, Planning & Design, Monitor & Improve.

  # Assumes the demo project's folder made a git repository with one commit holding the manifest and
  # the repository's own copy of a workflow (category "intake").
  # journey (#220): a repository's own workflow, off until accepted (#485); what waits for the owner's
  # acceptance shows in the menu and on top of the Definitions page (#794)
  # #503: the Workflows screen draws its icons with the UI kit's icon set
  @issue-485 @issue-794 @issue-503
  Scenario: A repository's own workflow is counted in the menu and highlighted, off until accepted, then listed under its category
    Given the app is open
    And the project's repository declares its own workflow "repo-triage" in the "Intake" category
    Then the sidebar shows 1 workflow waiting for acceptance, naming "repo-triage"
    When I open "Definitions" in the sidebar
    Then the workflow "repo-triage" is not accepted
    And the workflow "repo-triage" is highlighted first, saying which commit changed it
    And the Definitions tab shows 1 workflow waiting for acceptance
    And every icon on the screen comes from the kit
    When I accept the workflow "repo-triage"
    Then the workflow "repo-triage" is accepted
    And the workflow "repo-triage" is no longer highlighted
    And the sidebar shows no workflow waiting for acceptance
    And the Definitions tab shows no workflow waiting for acceptance
    And the workflow "repo-triage" is listed in the "Intake" section with a repository badge at the repository's latest commit

  # The second project has no repository workflows; demo-app stays the header's project after the reloads
  @issue-794
  Scenario: The count follows the project chosen beside the menu
    Given the app is open
    And the workspace has a second project "billing-service" whose backlog has the open issue "Refund a failed payment"
    And the project's repository declares its own workflow "repo-triage" in the "Intake" category
    Then the project beside the menu is "demo-app"
    And the sidebar shows 1 workflow waiting for acceptance, naming "repo-triage"
    When I choose the project "billing-service" beside the menu
    Then the sidebar shows no workflow waiting for acceptance
    When I choose the project "demo-app" beside the menu
    Then the sidebar shows 1 workflow waiting for acceptance, naming "repo-triage"

  @issue-485
  Scenario: A malformed repository manifest is reported and the workspace's workflows are still listed
    Given the app is open
    And the project's repository has a malformed workflows manifest
    When I open "Definitions" in the sidebar
    Then the Workflows screen reports that the repository's manifest is malformed
    And the workflow "feature" is listed on the Workflows screen

  # The Definitions tab's groups by intent (#289, they replaced the categories' one-line explanations of
  # #485): the Definitions journey of 474-workflows-are-code.feature (#220)

  # #554: a repository's copy of a workflow no longer shadows the owner's edited workspace copy of the same
  # name; both cards say which copy a project's run uses. The workspace's "issue" is the seeded
  # bundled copy; the repository declares its own copy under the same name.
  @issue-554
  Scenario: The owner's edited workspace copy runs instead of the repository's copy of the same workflow
    Given the app is open
    And the workspace holds an edited copy of the workflow "issue"
    And the project's repository declares its own copy of the workflow "issue"
    When I open "Definitions" in the sidebar
    Then the workspace card of the workflow "issue" says a project's run uses the workspace copy with the owner's models
    And the repository card of the workflow "issue" says it does not run for this project

  @issue-554
  Scenario: Without an edited workspace copy the repository's copy runs at its commit
    Given the app is open
    And the project's repository declares its own copy of the workflow "issue"
    When I open "Definitions" in the sidebar
    Then the repository card of the workflow "issue" says a project's run uses it at the repository's latest commit

  # #267: the setting now sits in one of the project settings' sections (the steps open the one holding it)
  @issue-554 @issue-267
  Scenario: A project that prefers the repository's workflows runs the repository's copy over the owner's edited one
    Given the app is open
    And the workspace holds an edited copy of the workflow "issue"
    And the project's repository declares its own copy of the workflow "issue"
    When I open "Projects" in the sidebar
    And I open the settings of the project "demo-app" from the Projects screen
    And I turn on "Prefer the repository's workflows" in the project settings
    And I save the project settings
    And I open "Definitions" in the sidebar
    Then the repository card of the workflow "issue" says a project's run uses it at the repository's latest commit
    And the workspace card of the workflow "issue" says it does not run for this project
