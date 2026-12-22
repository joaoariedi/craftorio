@screen-reports-and-analyses
Feature: The probe is offered when a project is activated, and its report is a screen of the project
  The probe (workflows/probe.yaml) goes the whole way in a copy that is thrown away: installs, builds, tests, breaks
  one thing on purpose. Right after "Activate project" the Oracle offers it over the project's page; accepted, the
  launch leads the eye to the live runs' indicator. It is a run: the indicator's panel shows the question it stops
  for, and the Probe screen, an item of Understand, tells how it ended.
  Leaving the offer for later is checked in all-right.feature, the import's main path.

  # The app runs in simulation: no command of the project runs, the suite is simulated green, and the report is marked
  # as simulated, so no setting of the project is adjusted by it. The repository has no source with logic: nothing is
  # broken on purpose. The question is the guard's, asked because the copy's .env.test points outside this machine.
  @issue-627
  Scenario: The probe accepted from its offer leads to the live runs, asks its question there and leaves its report on the project's Probe screen
    Given the app is open
    And a local git repository is ready to import
    And the tests of the repository to import point to a database on "db.shop.example"
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import, keeping the probe's offer open
    And I run the probe from its offer
    Then the launch leads from the offer to the sidebar's live runs indicator, counting 1, and only then the Oracle says where the probe is
    When I open the run queue from the sidebar's indicator
    Then the probe asks "The tests point to a database or service that does not look like a test one." in the run queue panel
    When I click "probe" in the run queue panel
    Then a gate card waits for my approval
    When I choose "Approve" on the gate card
    Then the run ends successfully
    Then from the Oracle result dialog the Probe screen shows the report of a simulated first probe, its tests worked and its install not asked for
    When I open "Projects" in the sidebar
    And I open the project "Sample Repo" from the Projects screen
    And I open the "Probe" project tab
    Then the Probe screen shows the report of a simulated first probe, its tests worked and its install not asked for
    And the project "sample-repo" is saved with the test command "npm test"
