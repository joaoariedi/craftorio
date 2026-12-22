Feature: New project import › the end: every question asked, nothing to review, and the project active
  Every question of the rules that exists for the project has its own screen, its recommended answer already marked
  with the proof of what the reading saw (#720): nothing is filled in silently and no fact skips a question. There is
  no "All right?" review: the end shows only what was left unanswered, if anything, and "Activate". Only "Activate"
  makes the project active, with the settings the answers gave.
  A project of today stays active and may go through the questions once, filled in with what it has.
  The repositories are real local ones, read by code; no model is called.

  @screen-project-wizard-import @issue-719 @issue-773
  Scenario: A missing Go toolchain keeps the imported project from activating
    Given the app is open with "go" missing from the import machine
    And a local git repository of "a Go project with tests" is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    Then the new project import is open on its "summary" screen
    And the import says how to install the missing tool "go" from "go.dev/dl/"
    And the import keeps "go-app" inactive because "go" is missing

  # One click on each question when the person agrees; left half way, the project is not active and goes on from there
  # #720: the questions once filled in silently (tasks, the branches, the release, the order of the tests) each have
  # their own screen too, every recommended answer with its proof, and the end has no "All right?" review
  # #627: the active project's page opens and the Oracle offers the probe over it; left for later, nothing starts (the
  # probe accepted: fronts/analyser/features/reports-and-analyses/probe.feature)
  @screen-project-wizard-import @issue-607 @issue-720 @issue-627 @smoke
  Scenario: Agreeing with one click on each question, every one on its own screen with its proof, ends with only Activate, and only activating makes the project active
    Given the app is open
    And a local git repository is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "changes" import question
    Then the import recommends "Alone", already marked, with its proof from "git log"
    When I go on with the answer already marked in the import
    Then the new project import is open on its "test_environment" screen
    When I continue later in the import
    And I open "Projects" in the sidebar
    Then the project "sample-repo" on the Projects screen says its onboarding is not finished and offers Continue
    When I continue the onboarding of the project "sample-repo" from the Projects screen
    Then the new project import is open on its "test_environment" screen
    And the import recommends "No", already marked, and says why
    When I go on with every answer already marked in the import
    Then the new project import is open on its "summary" screen
    And the import asked me, each on its own screen, about:
      | tasks             |
      | changes           |
      | test_environment  |
      | production_branch |
      | work_branch       |
      | when_release      |
      | release           |
      | test_order        |
      | ai_merge          |
    And every answer I went on with in the import was recommended with its proof from the reading
    And the import ends with nothing left unanswered and only the Activate button, with no "All right?" review
    When I activate the project in the import, keeping the probe's offer open
    Then the new project import is not shown
    And the Oracle offers the probe over the project's page, saying that nothing is changed and that its time and cost are not known yet
    When I leave the probe for later
    Then the project's page stays open and no probe has started
    And the project page shows the Next steps card
    And the project "sample-repo" is saved with the test command "npm test"
    When I open "Projects" in the sidebar
    Then the project "sample-repo" on the Projects screen does not say its onboarding is not finished

  # The manifest (.craftorio/project.yaml) declares its way of working: it wins over what the history shows
  @screen-project-wizard-import @issue-607
  Scenario Outline: Agreeing with everything on <repository> ends in the settings that fit it
    Given the app is open
    And <repository> is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    Then the new project import is open on its "summary" screen
    When I activate the project in the import
    Then the project "<name>" is saved as "<way>", working on "<work>" with "main" in production, and the AI <merge>

    Examples:
      | repository                                                                   | name         | way    | work    | merge              |
      | a local git repository                                                       | sample-repo  | local  | main    | waits for my yes   |
      | a local git repository of "one person with a develop branch"                 | calendar-app | local  | develop | merges by itself   |
      | a local git repository of "a team with a develop branch"                     | web-shop     | remote | develop | waits for my yes   |
      | a local git repository whose manifest declares the "remote" mode for feature and fix | sample-repo | remote | main | waits for my yes |

  # #720: its develop branch is tested on this computer and it publishes no version, which once skipped "When do you
  # publish?": now no fact skips a question
  @screen-project-wizard-import @issue-607 @issue-720
  Scenario: Answering "in a team" instead of "alone" goes on through every question, "When do you publish?" included, and a project without CI on its pull requests is not asked where the tests run
    Given the app is open
    And a local git repository of "one person with a develop branch" is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "changes" import question
    And I mark "In a team" in the import
    And I go on with every answer already marked in the import
    Then the import asked me, each on its own screen, about:
      | changes      |
      | work_branch  |
      | when_release |
      | ai_merge     |
    And the import did not ask me, each on its own screen, about:
      | tests_where |
    And the import ends with nothing left unanswered and only the Activate button, with no "All right?" review
    When I activate the project in the import
    Then the project "calendar-app" is saved as "remote", working on "develop" with "main" in production, and the AI waits for my yes

  # "demo-app" is the demo workspace's own project, active since before the questions existed
  @screen-project-wizard-import @issue-607 @issue-720
  Scenario: A project of today stays active and goes through the questions once, filled in with what it has
    Given the app is open
    And the project "demo-app" works in a team on "develop", with "main" in production and the AI merging by itself
    When I open "Projects" in the sidebar
    Then the project "demo-app" on the Projects screen does not say its onboarding is not finished
    When I go through the questions of the project "demo-app" from the Projects screen
    And I accept the marked answers up to the "changes" import question
    Then the import shows "In a team", already marked
    When I accept the marked answers up to the "work_branch" import question
    Then the import shows "develop", already marked
    When I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project "demo-app" is saved as "remote", working on "develop" with "main" in production, and the AI merges by itself
    When I open "Projects" in the sidebar
    Then the project "demo-app" on the Projects screen no longer offers the questions
