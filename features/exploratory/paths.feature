@exploratory @issue-222 @screen-exploratory
Feature: Exploratory battery: the eight whole paths, from the Setup to the project's page and a first simulated run
  The battery's paths P1 to P8 (docs/agents/testing/exploratory.md, part 2): each starts on a real first start
  (an empty workspace and data folder), skips the Setup, creates the project from Home through the full-screen
  import (#606, #607: choose, the reading, "What I understood", the questions, #720: each on its own screen, then only
  Activate), then starts a
  first simulated run where the path has one. Every import is a local repository built by the scenario
  (features/support/import-repositories.js): nothing leaves the machine. Simulation only.

  # P3 and P4 import a local repository in place of GitHub's list (G1) and a GitHub URL (G2): no account answers
  # offline. Runs stay in Local mode: the PR-mode run is after-onboarding.feature's F2 (a fake platform).
  # The real analysis of P3 stays manual.
  # The feature runs that wait at a gate pick Validation "Validated" (#777): with the default "Automatic" a
  # simulated run ends without one (#220). The fix workflow has no Validation and no gate by default (only
  # "Approve before merge", #634), so P3 and P6 follow their fix run to its end.
  @P1 @O1 @N1 @A7 @R5
  Scenario: P1, a new project, every recommended answer agreed with, its page, then a feature run
    Given the app is open on a new workspace
    When I skip the Setup and confirm
    Then Home says there is no project yet and offers to create one
    When I choose to create a project from Home
    And I choose to start an empty project in the import
    And I name the project "Garden Log" in the import
    And I create the empty project in the import
    Then the new project import is open on its "understood" screen
    When I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Garden Log" is open
    And the project page shows the Next steps card
    When I choose Start workflow on the project page
    Then the Start panel opens on the workflow "feature"
    When I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    Then a gate card waits for my approval

  @P2 @N4 @A7 @A9
  Scenario: P2, an empty project, its required name, worked on in a team, no run
    Given the app is open on a new workspace
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I choose to start an empty project in the import
    Then the import does not let me create the empty project yet
    When I name the project "Blank Slate" in the import
    And I create the empty project in the import
    And I confirm what the import understood
    And I accept the marked answers up to the "changes" import question
    And I mark "In a team" in the import
    And I go on with every answer already marked in the import
    Then the import ends with nothing left unanswered and only the Activate button, with no "All right?" review
    When I activate the project in the import
    Then the project page of "Blank Slate" is open

  @P3 @A1 @R4
  Scenario: P3, an imported repository read by code, activated, analysed in simulation, then a fix run
    Given the app is open on a new workspace
    And a local git repository of "one person with a develop branch" is ready to import
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I import the local repository by its address
    Then the import shows the fact "baseBranch" seen in "git branch"
    When I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    Then the import ends with nothing left unanswered and only the Activate button, with no "All right?" review
    When I activate the project in the import
    Then the progress tray shows the project "calendar-app" as analyzed
    And the project page of "Calendar App" is open
    When I choose Start workflow on the project page
    And I choose the workflow "Fix" in the Start panel
    And I start a simulated run with the task "Fix the /health endpoint returning 500"
    Then the run ends successfully

  @P4 @G3 @A3 @R2
  Scenario: P4, a repository that does not exist, the address edited to a local one, a fact corrected, the city
    Given the app is open on a new workspace where GitHub says the repository I import does not exist
    And a local git repository of "one person with a develop branch" is ready to import
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I import the repository "https://github.com/craftorio-e2e/does-not-exist-222" by its address
    Then the import says in "English" why the repository could not be read, and lets me edit the address
    When I import the local repository by its address
    And I go on to what the import understood
    And I correct the understood line "baseBranch" to "main"
    Then the understood line "baseBranch" reads "main", marked as corrected
    When I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Calendar App" is open
    When I open the "City" project tab
    Then the Code tab shows its "City"

  @P5 @O3 @L1 @A8
  Scenario: P5, a local folder with a remote, worked on in a team, then a feature run in Local mode
    Given the app is open on a new workspace
    And a local git repository of "a team with a develop branch" is ready to import
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I choose to use a folder on this computer in the import
    And I type the local folder's path in the import
    Then the import's folder state is "git", said in a sentence
    When I go on from the folder in the import
    And I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "changes" import question
    Then the import recommends "In a team", already marked
    When I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "web-shop" is open
    When I choose Start workflow on the project page
    And I choose the workflow "Feature" in the Start panel
    And I pick "Local" for "Mode"
    And I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    Then a gate card waits for my approval

  @P6 @L2 @A1 @R4
  Scenario: P6, a local folder without a remote nor tests, the AI's merge allowed, then a fix run
    Given the app is open on a new workspace
    And a local git repository of "one person with no tests" is ready to import
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I choose to use a folder on this computer in the import
    And I type the local folder's path in the import
    And I go on from the folder in the import
    And I go on to what the import understood
    And I confirm what the import understood
    And I accept the marked answers up to the "ai_merge" import question
    And I mark "Yes, always" in the import
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project "my-site" is saved as "local", working on "main" with "main" in production, and the AI merges by itself
    When I choose Start workflow on the project page
    And I choose the workflow "Fix" in the Start panel
    And I start a simulated run with the task "Fix the /health endpoint returning 500"
    Then the run ends successfully

  @P7 @L3 @A2 @R2
  Scenario: P7, a folder that is not a git repository, left unchanged, the city, no run
    Given the app is open on a new workspace
    And a local folder that is not a git repository is ready to import
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I choose to use a folder on this computer in the import
    And I type the local folder's path in the import
    Then the import's folder state is "no-git", said in a sentence
    When I name the project "pasta-222" in the import
    And I go on from the folder in the import
    And I go on to what the import understood
    Then the local folder is unchanged and still has no git repository
    When I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "pasta-222" is open
    When I open the "City" project tab
    Then the Code tab shows its "City"

  @P8 @O4 @U2 @A2 @R1
  Scenario: P8, any git address, left half way and continued from Projects, then a refactor run
    Given the app is open on a new workspace
    And a local git repository of "one person with a develop branch" is ready to import
    When I skip the Setup and confirm
    And I choose to create a project from Home
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with the answer already marked in the import
    And I continue later in the import
    And I open "Projects" in the sidebar
    And I continue the onboarding of the project "calendar-app" from the Projects screen
    Then the new project import is open on its "test_environment" screen
    When I go on with every answer already marked in the import
    And I activate the project in the import
    And I choose Start workflow on the project page
    And I choose the workflow "refactor" in the Start panel
    And I start a simulated run with the task "Extract the date helpers into their own module"
    Then the run is running
