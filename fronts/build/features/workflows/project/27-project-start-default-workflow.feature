@screen-workflows-project
Feature: Start workflow on a project opens the Start panel on the project's default workflow
  A project's "Start workflow" ("Iniciar workflow" in Portuguese), on its page or on its Projects card, opens the
  Start panel on the project's default workflow, the one its page shows as "Default workflow" ("Workflow padrão").
  Given a project and no workflow, the project's default comes before the last workflow used (#27).

  # The demo workspace remembers "feature" as the last workflow used; the imported repository's manifest makes
  # "test-backfill" the project's default, so only the project's default can choose it. A created project's start on
  # "feature" is the exploratory path P1 (features/exploratory/paths.feature).
  @issue-27
  Scenario: An imported project starts on its manifest's default, from its page and from its card, not on the last workflow used
    Given the app is open
    And a local git repository whose manifest has "test-backfill" as its default workflow is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Sample Repo" is open
    And the project page's default workflow is "test-backfill"
    When I open "Projects" in the sidebar
    And I open the project "Sample Repo" from the Projects screen and choose Start workflow
    Then the Start panel opens on the workflow "test-backfill"
