@issue-410
@screen-run-3d
Feature: The Run screen's tabs
  The run's status comes first, followed by its title and actions, then tabs. Overview holds the progress map in its metrics.
  Activity and Deliveries share the header.

  # Slow simulated turns (#368) keep the run live (status running) while the row is read.
  # #407: one tab row (Overview · Activity · Deliveries and comparison · Diagnostics · Terminals · 3D, a single tablist whose tabs
  # each control their tabpanel) replaces Chat | Details | 3D and Details' side tabs; a run opens
  # on Overview. The Run header's breadcrumb "Runs › feature · #1 …" leads back to the Runs list
  # (Workflows › Runs); Diagnostics includes a table with type chips, a search and "showing N of M", each row
  # with "View JSON". The Start panel's default workflow is feature (features/support/workflows.js).
  @issue-407
  Scenario: A live run opens on Overview with the run's actions above the tabs
    Given the app is open with slow simulated turns
    When I start a simulated run with the task "Add a /health endpoint"
    And an agent's turn of the run is under way
    Then the Run screen has one tab row "Overview · Activity · Deliveries and comparison · Diagnostics · Terminals · 3D", each tab controlling its panel
    And the "Overview" tab of the run is selected
    And the run's actions menu offers "Watch" and "Open in Analytics"
    And the run's header offers "+ When it finishes…"
    And the Run screen shows no "Chain" banner
    And the run's breadcrumb starts with "Runs › feature · #"
    When I open the run's "Activity" tab
    Then the "Activity" tab of the run is selected
    When I open the run's "Diagnostics" tab
    Then the "Diagnostics" tab of the run is selected
    When I expand "Technical events" in Diagnostics
    Then the run's events table offers the type chips "Steps · Sessions · Logs · Actions", a search and how many events it shows, each row with View JSON
    When I open "Runs" from the run's breadcrumb
    Then the Workflows screen is on its "Runs" tab

  @issue-407
  Scenario: Switching between Activity and Deliveries keeps the same header and tab order
    Given the app is open
    When I start a simulated run with the task "Add a /health endpoint"
    Then the run is running
    When I open the run's "Activity" tab
    Then the "Activity" tab of the run is selected
    And the Run screen has one tab row "Overview · Activity · Deliveries and comparison · Diagnostics · Terminals · 3D", each tab controlling its panel
    When I open the run's "Deliveries and comparison" tab
    Then the "Deliveries and comparison" tab of the run is selected
    And the Run screen has one tab row "Overview · Activity · Deliveries and comparison · Diagnostics · Terminals · 3D", each tab controlling its panel

  # Without WebGL or the 3D bundle the 3D tab is disabled and says why: the step accepts that instead
  @issue-407
  Scenario: The 3D tab opens the 3D view, and closing it returns to the tab it came from
    Given the app is open
    When I start a simulated run with the task "Add a /health endpoint"
    Then the run is running
    When I open the run's "Activity" tab
    And I open the run's 3D tab, or it says why it is unavailable
    And I close the run's 3D view if it opened
    Then the "Activity" tab of the run is selected
    And the Run screen has one tab row "Overview · Activity · Deliveries and comparison · Diagnostics · Terminals · 3D", each tab controlling its panel
