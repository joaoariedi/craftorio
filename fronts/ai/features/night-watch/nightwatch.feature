@screen-night-watch
Feature: Night watch
  The Night watch screen on the demo workspace: the owner's permissions (what the Oracle may do
  without asking at night) are saved and stay as the owner left them.

  @issue-239
  Scenario: Ticked permissions stay ticked after Save and after coming back to the screen
    Given the app is open
    When I open "Night watch" in the sidebar
    And I tick the permission "Skip an item"
    And I tick the permission "Regroup or reorder planned items"
    And I save the permissions
    Then the permissions show when they were saved
    And the permission "Skip an item" is ticked
    And the permission "Regroup or reorder planned items" is ticked
    And the permission "Retry a failed roadmap item" is ticked
    When I open "Home" in the sidebar
    And I open "Night watch" in the sidebar
    Then the permission "Skip an item" is ticked
    And the permission "Regroup or reorder planned items" is ticked
    And the permission "Retry a failed roadmap item" is ticked

  # #87: never saved, the checklist shows the defaults: Retry on, Skip off. Skip's help (data-testid
  # "nw-perm-help" in the row "nw-perm") says turning it on lets the night move on past a failed item,
  # and past a gate once the wait is over. The demo seed writes no night-permissions.json.
  # #411: the descriptions and their Undo wrap in full, never cut with "…"
  @issue-87 @issue-411
  Scenario: A workspace that never saved its permissions has Skip an item off and Retry on, and Skip says what it lets the night do
    Given the app is open
    And the workspace never saved its "Night watch permissions"
    When I open "Night watch" in the sidebar
    Then the permission "Retry a failed roadmap item" is ticked
    And the permission "Skip an item" is not ticked
    And the help of the permission "Skip an item" mentions "past a failed item"
    And the help of the permission "Skip an item" mentions "past a gate"

  @issue-239
  Scenario: Unticking every permission on purpose and saving keeps them all unticked
    Given the app is open
    When I open "Night watch" in the sidebar
    And I untick every permission
    And I save the permissions
    Then the permissions show when they were saved
    And no permission is ticked
    When I open "Home" in the sidebar
    And I open "Night watch" in the sidebar
    Then no permission is ticked

  # #278: Self-healing (Settings › Execution › Oracle, off by default) keeps the Oracle watching with
  # no end time; it saves like the rest of the Execution tab. The demo workspace can start the
  # Oracle (simulated answers), so the row is enabled here.
  # #560: on the same tab, the `finished` event that wakes the Oracle says that it reviews the run
  @issue-278 @issue-560
  Scenario: With Self-healing on, the Night watch shows it in place of an end time
    Given the app is open
    When I open "Settings" in the sidebar
    And I open the "Oracle" settings tab
    Then the Oracle wake-up for finished runs mentions "review"
    And Self-healing is off
    When I turn Self-healing on
    And I reload the app
    And I open "Settings" in the sidebar
    And I open the "Oracle" settings tab
    Then Self-healing is on
    When I open "Night watch" in the sidebar
    Then the Night watch says "Self-healing is on"
    And the Night watch shows no end time

  @issue-278
  Scenario: Self-healing's permissions link opens the Night watch checklist with the never-allowed items locked
    Given the app is open
    When I open "Settings" in the sidebar
    And I open the "Oracle" settings tab
    And I open what Self-healing may do alone
    Then the permissions checklist is shown
    And the permission "Retry a failed roadmap item" is ticked
    And the never-allowed item "Answer a human gate" is shown locked
    And the never-allowed item "Push" is shown locked
    And the never-allowed item "Close issues" is shown locked
    And the never-allowed item "Delete data" is shown locked

  # #279: "Apply merged fixes to this app", under Self-healing, only applies when the app runs from
  # source and a project of the workspace is this app's repository. The E2E app runs from source, but
  # the demo project (github.com/example/demo-app, no clone) is not this app's repository.
  # journey (#220): Self-healing on, the "Apply merged fixes" switch, then off ends the watch
  # #411: off again, the status block shows the end time
  @issue-278 @issue-279 @issue-411
  Scenario: With Self-healing on, applying merged fixes is unavailable when no project is this app's repository, and turning it off ends the watch at once
    Given the app is open
    When I open "Settings" in the sidebar
    And I open the "Oracle" settings tab
    And I turn Self-healing on
    Then the "Apply merged fixes to this app" switch is disabled
    And applying merged fixes to the app says "no project of this workspace is this app's repository"
    And applying merged fixes to the app names no source
    When I open "Night watch" in the sidebar
    Then the Night watch says "Self-healing is on"
    When I open "Settings" in the sidebar
    And I open the "Oracle" settings tab
    And I turn Self-healing off
    And I open "Night watch" in the sidebar
    Then the Night watch is off
    And the Night watch does not say "Self-healing is on"

  # #335: the morning summary flags a step whose cost or minutes regress against its own history:
  # baseline = median of its older successful real runs (same workflow, step, provider/model/effort),
  # regression = median of its last 3 runs above the baseline by more than 30%; fewer than 5 runs of a
  # class cannot be measured and simulated runs never count. It only reports.
  @issue-335
  Scenario: A step whose cost rose over its last 3 runs is flagged in the morning summary with links to those runs
    Given the app is open
    And the Night watch ended 2 hours ago
    And the step "test" cost US$ 1.00 in each of 6 finished runs on "claude-sonnet-5-5", then US$ 1.50 in each of the last 3 on "claude-sonnet-5-5"
    When I reload the app
    And I open "Night watch" in the sidebar
    Then the morning summary flags "test: +50% cost over 3 runs"
    And the regression of "test" links to its last 3 runs
    When I open the newest run behind the regression of "test"
    Then the run screen shows the run "rg-test-9"

  @issue-335
  Scenario: Simulated runs never count, so a rise in simulated runs is not flagged
    Given the app is open
    And the Night watch ended 2 hours ago
    And the step "test" cost US$ 1.00 in each of 6 simulated runs on "claude-sonnet-5-5", then US$ 1.50 in each of the last 3 on "claude-sonnet-5-5"
    When I reload the app
    And I open "Night watch" in the sidebar
    Then the morning summary is shown
    And the morning summary flags no regression

  @issue-335
  Scenario: A step that moved to another model is not flagged while the new model has too few runs to measure
    Given the app is open
    And the Night watch ended 2 hours ago
    And the step "test" cost US$ 1.00 in each of 6 finished runs on "claude-sonnet-5-5", then US$ 1.50 in each of the last 3 on "claude-opus-5-5"
    When I reload the app
    And I open "Night watch" in the sidebar
    Then the morning summary is shown
    And the morning summary flags no regression

  # #337: the turn-on form's "Limits tonight" group. One switch, "Expand all limits", with a
  # multiplier (×1.5, ×2 by default, ×3) scales every run's limits for the night (context, cost and
  # duration per run, agent turn timeouts); the nightly budget (Settings › Budget) caps the night's
  # spending. The demo workspace sets no nightly budget (settings.budget.nightlyUsd is null).
  # journey (#220): the limits ×2 panel with no nightly budget, then the watch on keeps ×2
  # #411: the limits show in the status block with the watch off; confirming is its "Turn the night watch on"
  @issue-337 @issue-411
  Scenario: Expanding all limits ×2 without a nightly budget shows the doubled limits, warns nothing caps tonight's spending, and keeps ×2 while the watch is on
    Given the app is open
    When I open "Night watch" in the sidebar
    And I expand all limits to "×2"
    Then the limits tonight say "×2 tonight"
    And the limits tonight say "turns ×2"
    And the limits tonight warn "No nightly budget: nothing caps tonight's spending"
    And the limits tonight do not say "nightly budget US$"
    When I confirm turning the Night watch on
    Then the Night watch shows the active limits "×2"

  # #411: the end time shows in the status block before the watch is turned on; turning it on still
  # needs an end time in the future (the watch stays off)
  @issue-337 @issue-411
  Scenario: With "Expand all limits" off, runs keep each workflow's limits
    Given the app is open
    When I open "Night watch" in the sidebar
    Then the Night watch is off
    And the limits switch "Expand all limits" is off
    And the limits tonight say "Runs keep each workflow's limits"
    And the limits tonight do not say "tonight:"
    And turning the Night watch on with an end time in the past says "Pick an end time in the future"
