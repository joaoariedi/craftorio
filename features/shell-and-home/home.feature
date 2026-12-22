@screen-shell-and-home
Feature: Dashboard overview
  Dashboard shows pending decisions, previews for the project’s stages, today’s project metrics,
  and an Analytics tab. Each stage preview offers a link to its screen.

  # Assumes the demo workspace's roadmap (a run waiting at a human gate, a run that failed in its
  # tests) shows up in "What needs you" as a gate and a failed roadmap item.
  @issue-255 @smoke
  Scenario: Home opens on the flow overview with the stage counts and what needs me
    Given the app is open
    Then Home is on its "Overview" tab
    And the flow strip shows its stages in the order of the flow, each with a count
    And the flow strip shows the stages "Backlog To do" and "Running"
    And "What needs you" lists a waiting gate with its age
    And "What needs you" lists a failed roadmap item
    And every item of "What needs you" offers one action
    And Dashboard shows the project’s summary for today
    When I open the Oracle
    Then Home is on its "Overview" tab

  @issue-255
  Scenario: Analytics is a tab of Home with its own tabs, no longer in the menu
    Given the app is open
    Then the sidebar does not offer "Analytics"
    When I open the "Analytics" tab of Home
    Then Home is on its "Analytics" tab
    And the Analytics tabs offer "Usage", "Performance", "Run" and "24/7"
    When I open the "Run" Analytics tab
    Then the Analytics tab "Run" is selected
    And Home is on its "Analytics" tab

  @issue-255 @issue-415 @issue-622
  Scenario: A stage opens its screen, by click or from the keyboard
    Given the app is open
    When I open the "Running" stage of the flow
    Then the Workflows screen is on its "Runs" tab
    And the "Runs" screen is open in the "Automation" area
    When I open "Dashboard" in the sidebar
    And I open the "Backlog To do" stage of the flow
    Then the Backlog screen is shown
    And the "Backlog" screen is open in the "Build" area
    When I open "Dashboard" in the sidebar
    Then the "Backlog To do" stage of the flow previews a link to "Backlog"
    When I open the "Running" stage of the flow from the keyboard
    Then the Workflows screen is on its "Runs" tab
