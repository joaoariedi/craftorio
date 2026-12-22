@screen-city-and-quality-ways-of-working
Feature: A project's ways of working, from an interview
  In Projects, a project's "Ways of working" interview runs an analysis of the repository (its cost
  shown first), shows the profile it inferred with its evidence ("one author, merges straight to main,
  a tag every two weeks: Solo: local merge + Release: milestone"), asks only the questions the
  history cannot answer, each with a default from the profile, and proposes a set of workflows
  (development, fix, release; #630). The owner opens the composed workflow in the Builder, or writes the
  set to the repository (uncommitted); nothing is written before that click.
  In simulation mode the analysis returns a simulated profile.

  @issue-487
  Scenario: The interview shows the inferred profile, asks the open questions and opens the composed workflow in the Builder
    Given the app is open
    And the demo project's folder is a git repository where one author commits straight to main
    When I open "Projects" in the sidebar
    And I open the project "demo-app" from the Projects screen
    And I open the Ways of working interview
    Then the interview shows the analysis's cost estimate before anything runs
    When I start the interview's analysis
    Then the interview shows the inferred profile as "Solo" or "Team" with its evidence
    And the interview asks "Validation", "Budget per issue", "Screenshots", "Review rigour" and "Release style", each with a default answer I can change
    And the interview proposes a "development", a "fix" and a "release" workflow
    When I click "Open in Builder" in the interview
    Then the Workflows screen is on its "Builder" tab
    And the Builder shows the proposed "development" workflow

  @issue-487
  Scenario: Writing to the repository adds the proposed workflows, uncommitted, and nothing before the click
    Given the app is open
    And the demo project's folder is a git repository where one author commits straight to main
    When I open "Projects" in the sidebar
    And I open the project "demo-app" from the Projects screen
    And I open the Ways of working interview
    And I start the interview's analysis
    Then the interview proposes a "development", a "fix" and a "release" workflow
    And the project's repository has no workflows from the interview
    When I click "Write to the repository" in the interview
    Then the project's repository holds the proposed workflows and their manifest, not committed
    When I close the interview
    Then the project page lists the proposed workflows as repository workflows

  @issue-487
  Scenario: Cancelling once the price is shown runs nothing and writes nothing
    Given the app is open
    And the demo project's folder is a git repository where one author commits straight to main
    When I open "Projects" in the sidebar
    And I open the project "demo-app" from the Projects screen
    And I open the Ways of working interview
    Then the interview shows the analysis's cost estimate before anything runs
    When I cancel the interview
    Then the interview is closed
    And no ways-of-working analysis has run
    And the project's repository has no workflows from the interview

  # #733: the drawer opens on the project's last ways of working analysis when it has one (#607: the import's
  # reading runs it), its profile, evidence, open questions and proposed set, "Analyzed on <date>" and "Analyze
  # again" as a secondary action, with no click. With none it opens on the first screen (the next scenario).
  @issue-733 @issue-607
  Scenario: A project analysed during the import opens Ways of working on its profile, dated, with "Analyze again"
    Given the app is open
    And a local git repository of "one person with a develop branch" is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Calendar App" is open
    And the progress tray shows the project "calendar-app" as analyzed
    When I open the Ways of working interview
    Then the interview shows the saved profile with its evidence, its open questions and the proposed workflows
    And the interview says when the repository was analyzed
    And the interview offers "Analyze again" as a secondary action

  @issue-733
  Scenario: A project with no ways of working analysis opens on the first screen: intro, cost and Analyze
    Given the app is open
    When I open "Projects" in the sidebar
    And I open the project "demo-app" from the Projects screen
    And I open the Ways of working interview
    Then the interview introduces the analysis
    And the interview shows the analysis's cost estimate before anything runs
    And the interview does not say when the repository was analyzed

  @issue-733
  Scenario: An analysis made in the drawer is shown again, dated, when the drawer is reopened after a reload
    Given the app is open
    And the demo project's folder is a git repository where one author commits straight to main
    When I open "Projects" in the sidebar
    And I open the project "demo-app" from the Projects screen
    And I open the Ways of working interview
    And I start the interview's analysis
    And I close the interview
    And I reload the app
    And I open "Projects" in the sidebar
    And I open the project "demo-app" from the Projects screen
    And I open the Ways of working interview
    Then the interview shows the saved profile with its evidence, its open questions and the proposed workflows
    And the interview says when the repository was analyzed
    And the interview offers "Analyze again" as a secondary action

  # #847: with the interface in Português (Brasil) every text of the drawer reads in Portuguese: the open questions'
  # labels, their hints (the question asked) and their options, and the run defaults. The texts below are the
  # English ones the owner found left in the drawer.
  @issue-847
  Scenario: With the interface in Português (Brasil), the open questions of Ways of working and their options read in Portuguese
    Given the app is open
    And the demo project's folder is a git repository where one author commits straight to main
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    And I open "Projetos" in the sidebar
    And I open the project "demo-app" from the Projects screen
    And I open the Ways of working interview
    And I start the interview's analysis
    Then the interview shows none of these English texts:
      | Validate every round                                                  |
      | Approve every change before it lands, or trust the automatic checks? |
      | The most one issue may spend on models, in US$.                       |
      | Capture the screens a change touches as its evidence?                 |
      | Trust auto                                                            |
      | On                                                                    |
