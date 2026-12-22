@screen-workflows-repository
Feature: A repository's own default workflow says it awaits the owner's acceptance
  A repository whose .craftorio/ manifest makes its own copy of a workflow the project's default (as this repository
  does with ai-development-remote-hero) cannot run it until the owner accepts it on the Definitions page. The
  wizard's step 3 ("Análise e workflows") shows it not accepted yet with "Review and accept" ("Revisar e aceitar")
  leading to Definitions, and step 4 ("Revisão") says it still needs review (#142); the project page's Next steps show
  "Accept the repository's workflows" ("Aceitar os workflows do repositório") until it is accepted; Start workflow
  ("Iniciar workflow") says the default awaits acceptance, links to Definitions and opens on the project's bundled
  Feature workflow, never on the last workflow another project used; the Backlog's Assign dialog marks the workflow
  awaiting acceptance and does not open on it (#40). The interface is in English here; Portuguese in brackets.

  # The workspace's last workflow is set to test-backfill, so opening on it would be another project's choice.
  # #607: imported through the full-screen import, every answer as marked.
  @issue-40 @issue-607
  Scenario: Until the default is accepted, the project page asks for it and Start workflow opens on Feature with a hint linking to Definitions
    Given the app is open
    And the last workflow used is "test-backfill"
    And a local git repository whose manifest declares its own workflow "ai-development-remote-hero" as its default is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Hero Repo" is open
    And the Next steps card asks to accept the repository's workflows
    When I choose Start workflow on the project page
    Then the Start panel opens on the workflow "feature"
    And the Start panel says the project's default workflow awaits acceptance, with a link to Definitions
    When I follow the Start panel's link to Definitions
    Then the workflow "ai-development-remote-hero" is not accepted
    When I accept the workflow "ai-development-remote-hero"
    Then the workflow "ai-development-remote-hero" is accepted
    When I open "Projects" in the sidebar
    And I open the project "Hero Repo" from the Projects screen
    Then the Next steps card no longer asks to accept the repository's workflows

  @issue-40
  Scenario: The Backlog's Assign dialog marks the workflow awaiting acceptance and does not open on it
    Given the app is open
    And the workspace has a project "hero-shop" whose repository declares its own workflow "ai-development-remote-hero" as its default, not accepted yet
    And the backlog of "hero-shop" has the open issue "Export orders as CSV"
    When I open "Backlog" in the sidebar
    And I choose the project "hero-shop" beside the menu
    And I open the Assign dialog for the backlog issue "Export orders as CSV"
    Then the Assign dialog marks the workflow "ai-development-remote-hero" as awaiting acceptance
    And the Assign dialog does not have the workflow "ai-development-remote-hero" chosen
