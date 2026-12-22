@screen-setup-and-clis
Feature: Installing a repository's dependencies without running their scripts
  A dependency install runs the packages' install scripts: code from the repository and from its
  dependencies. Each project has the setting "Install dependencies without running their scripts"
  (the install then skips those scripts). Since #166 it is on by default for every project: only a
  project whose owner turns it off installs with the scripts. A run's start
  log event names the commands it is about to run from the repository (the install, the check script,
  the detected test command), so the run's recording shows them.
  The demo project "demo-app" (features/support/app.js) is a project of the user's own, not cloned
  from the Backlog or Discovery; its folder holds a package.json (an npm project).

  # #267: the setting now sits in one of the project settings' sections (the steps open the one holding it)
  @issue-472 @issue-267
  Scenario: A project of your own installs without its dependencies' scripts until you turn the setting off, and the setting is kept
    Given the app is open
    When I open "Projects" in the sidebar
    And I open the settings of the project "demo-app" from the Projects screen
    Then the project settings show "Install dependencies without running their scripts" turned on
    When I turn off "Install dependencies without running their scripts" in the project settings
    And I save the project settings
    And I open "Projects" in the sidebar
    And I open the settings of the project "demo-app" from the Projects screen
    Then the project settings show "Install dependencies without running their scripts" turned off

  @issue-472 @issue-407
  Scenario: A run's start log names the commands it runs from the repository
    Given the app is open
    When I start a simulated run with the task "Add a /health endpoint"
    Then the run is running
    When I open the run's "Diagnostics" tab
    And I expand "Technical events" in Diagnostics
    Then the run's events name the commands it runs from the repository, including "npm"
