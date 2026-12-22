@screen-backlog-local
Feature: A local issue has its own id, "L-n", that no platform issue shares
  A local issue (a private Security issue filed from the Security tab, an issue of a local backlog) is shown as
  "L-n" on the Security tab, the roadmap cards and the run list; a platform issue keeps "#n" (#207). Until #207 a
  local issue took the next number of the platform's (#17), and a GitHub issue filed later with that number
  collided with it: adding it to the roadmap kept the local issue, and the run list named the wrong one.

  # The simulated Security tab files a finding's issue locally (the repository's visibility cannot be read, #158).
  @issue-207
  Scenario: A Security finding's local issue shows "L-n" on the Security tab and the same id on its roadmap item
    Given the app is open
    And prioritizing uses the quick rule
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and no architecture report
    And the project "billing-service" has a package-lock.json
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Security" project tab
    And I run all the security tools
    And I create and prioritize an issue for the finding "minimist 1.2.5"
    Then the finding "minimist 1.2.5" shows its issue with a local issue id
    And the finding "minimist 1.2.5" does not link to an issue on the platform
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Roadmap
    Then the roadmap item of the finding "minimist 1.2.5" shows the issue id the Security tab shows

  # The workspace as the version before #207 left it: the private Security issue was filed locally as #17, then the
  # GitHub issue #17 was filed and synced. The demo roadmap has 5 stages: the added item is stage 6.
  @issue-207
  Scenario: A GitHub issue numbered like a local issue's former number is added to the roadmap as the GitHub issue "#n"
    Given the app is open
    And the demo project has the private Security issue "Rotate the payments key" filed locally as #17 before local issue ids
    And the backlog has the platform issue #17 "Export the run list as CSV"
    When I open "Backlog" in the sidebar
    And I open the Board as a list
    And I select the issue "Export the run list as CSV"
    And I open the Assign dialog for the selected issues
    And I add the issues to the roadmap from the Assign dialog
    And I scroll the roadmap down to stage 6
    Then the roadmap shows the item "Export the run list as CSV"
    And the roadmap item "Export the run list as CSV" shows the issue id "#17"
    And the roadmap does not show the item "Rotate the payments key"

  # Same workspace; the local issue's roadmap item (stage 6) and its failed run name it { number: 17, no url }, as
  # the version before #207 recorded them. The run list must title the run with the local issue, not GitHub's #17.
  @issue-207
  Scenario: The run list titles a local issue's run with the same "L-n" id as its roadmap item
    Given the app is open
    And the demo project has the private Security issue "Rotate the payments key" filed locally as #17 before local issue ids
    And the backlog has the platform issue #17 "Export the run list as CSV"
    And the roadmap has a planned item for the local issue "Rotate the payments key"
    And the roadmap item "Rotate the payments key" has a run "loc00207" that failed in its tests
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    And I scroll the roadmap down to stage 6
    Then the roadmap item "Rotate the payments key" shows a local issue id
    When I open "Runs" in the sidebar
    And I search the runs for "loc00207"
    Then the run "loc00207" in the run list is titled with the issue id and title of the roadmap item "Rotate the payments key"
