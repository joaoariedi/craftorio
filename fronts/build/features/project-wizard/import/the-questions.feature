Feature: New project import › the questions: every rule asked on its own screen, each recommendation with its proof
  After "What I understood", the import asks every question of the rules that exists for the project, one question on
  each screen (#720: where the tasks are, alone or in a team, the test environment, the branches, when to publish, the
  release, the order of the tests, what to ask first, the push, the AI's merge; then where the tests run when the CI
  runs on pull requests). No fact skips a question and nothing is filled in silently. The recommended answer comes
  already marked, with its reason and the proof of what the reading saw, so whoever agrees clicks once. The branch of
  the test environment is changed right there, from the project's own branches. The import recommends and warns, it
  never locks. Everything can be answered with the keyboard alone.
  The repositories are real local ones, read by code; no model is called.

  # The repository: "develop" goes up to "main", the branch "homolog" got its last commit months ago, and the CI runs
  # on pull requests, so where the tests run is asked too (#720: on its own screen, after the AI's merge; recommended:
  # on this computer)
  @screen-project-wizard-import @issue-607 @issue-722 @issue-720
  Scenario: The test branch is changed in place, an idle branch or the production one is warned about and allowed, the next screens say the new name, and the tests can be left to the pull request
    Given the app is open on a machine where "Claude Code" and "Codex CLI" are ready
    And a local git repository of "a team with a develop branch" is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "changes" import question
    Then the import recommends "In a team", already marked, with its proof from "git log"
    And the import's Oracle answers my typed question "Who works here?" with "Bruno Reis"
    And the import's Oracle answers my typed question "How do I run the tests?" with "npm test"
    When I go on with the answer already marked in the import
    Then the new project import is open on its "test_environment" screen
    When I mark "Yes" in the import
    And I filter the project's branches by "mai" in the import and choose "main"
    Then the import warns about the branch "main", and lets me go on
    When I filter the project's branches by "homo" in the import and choose "homolog"
    Then the import warns about the branch "homolog", and lets me go on
    When I go on with the answer already marked in the import
    And I accept the marked answers up to the "work_branch" import question
    Then the import shows "homolog", already marked
    When I accept the marked answers up to the "when_release" import question
    And I accept the marked answers up to the "ai_merge" import question
    Then the import's Oracle answers the ready question "What is the merge?" with "homolog"
    When I go on with the answer already marked in the import
    Then the new project import is open on its "tests_where" screen
    And the import recommends "On this computer", already marked, and says why
    When I mark "on the pull request" in the import
    And I go on with the answer already marked in the import
    Then the new project import is open on its "summary" screen
    And the import ends with nothing left unanswered and only the Activate button, with no "All right?" review
    When I activate the project in the import
    Then the project "web-shop" is saved as "remote", working on "homolog" with "main" in production, and the AI waits for my yes
    And the project "web-shop" is saved with its tests left to the pull request

  @screen-project-wizard-import @issue-607 @issue-720
  Scenario: With no tests, the AI may still merge by itself when I want it, and one sentence says what that means
    Given the app is open
    And a local git repository of "one person with no tests" is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "ai_merge" import question
    Then the import asked me, each on its own screen, about:
      | test_order |
    And the import recommends "No, I want to see it first", already marked, with its proof from "."
    When I mark "Yes, always" in the import
    Then the import says once "With no tests, nobody notices if something breaks", and lets me go on
    When I go on with the answer already marked in the import
    And I activate the project in the import
    Then the project "my-site" is saved as "local", working on "main" with "main" in production, and the AI merges by itself

  # The columns of craftorio-docs assets/issues/project-import/layout.md: 624 px of options, centred with the Oracle
  # beside them (wide window) or alone with the Oracle above (narrow window)
  # #720: the questions between these ones (the tasks, the branches, the release, the order of the tests) are answered
  # with the keyboard too
  @screen-project-wizard-import @issue-607 @issue-720
  Scenario Outline: In a <size> window the questions keep their columns, and are answered with the keyboard alone up to the active project
    Given the app is open in a <size> window
    And a local git repository is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "changes" import question with the keyboard only
    Then the new project import is open on its "changes" screen
    And the new project import takes the whole window, not a dialog, with one heading
    And the import's answers are in the column from <left> to <right>, every card as tall as the others
    When I answer "Alone" in the import with the keyboard only
    Then the new project import is open on its "test_environment" screen
    And the new project import takes the whole window, not a dialog, with one heading
    And the import's answers are in the column from <left> to <right>, every card as tall as the others
    When I answer "No" in the import with the keyboard only
    And I accept the marked answers up to the "when_release" import question with the keyboard only
    And I answer "When I decide" in the import with the keyboard only
    And I accept the marked answers up to the "ai_merge" import question with the keyboard only
    And I answer "No, I want to see it first" in the import with the keyboard only
    Then the new project import is open on its "summary" screen
    And the new project import takes the whole window, not a dialog, with one heading
    When I activate the project in the import with the keyboard only
    Then the project page shows the Next steps card

    Examples:
      | size     | left | right |
      | 1366x768 | 195  | 819   |
      | 1024x768 | 200  | 824   |

  @screen-project-wizard-import @issue-717
  Scenario: An existing fork proposes a pull request to the upstream and leaves merging to a person
    Given the app is open
    And a local git repository of "a fork with tests" is ready to import
    When I open the new project import
    And I import the local repository by its address
    Then the import shows the fact "upstream" seen in "git remote upstream"
    When I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "changes" import question
    Then the import recommends "I contribute to a project that is not mine", already marked, and says why
    When I accept the marked answers up to the "ai_merge" import question
    Then the import recommends "No, I want to see it first", already marked, and says why
    When I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project "forked-site" is saved as "fork", working on "main" with "main" in production, and the AI waits for my yes

  @screen-project-wizard-import @issue-717
  Scenario: A manifest that turns automatic merging off still applies when another field has an error
    Given the app is open
    And a local git repository of "a team with automatic merging turned off" is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "ai_merge" import question
    Then the import recommends "No, we want to see it first", already marked, and says why
    And the import gives a reason mentioning ".craftorio/project.yaml"
    When I go on with every answer already marked in the import
    And I activate the project in the import
    # #723: its team pushes straight to main, so it works as a team directly on the branch (Local mode)
    Then the project "manifest-site" is saved as "local", working on "main" with "main" in production, and the AI waits for my yes

  @screen-project-wizard-import @issue-718
  Scenario: A platform integration publishes main and provides a preview per pull request
    Given the app is open with simulated platform deployments
    And a local git repository of "a site published by an integration" is ready to import
    When I open the new project import
    And I import the local repository by its address
    Then the import shows the fact "mainPublishes" seen in "platform deployments"
    And the import shows the fact "previews" seen in "platform deployments"
    When I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "test_environment" import question
    Then the import recommends "Yes, one for each pull request", already marked, and says why
    When I accept the marked answers up to the "when_release" import question
    Then the import recommends "As soon as approved", already marked, and says why
