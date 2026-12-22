@screen-run-start
Feature: The Start panel and what a run shows of its options and costs
  A simulated run of the demo project, started from the Start panel, stops at its human gates.

  # A radio group is found by its exact name (#806). The demo project sets E2E tests in its run
  # defaults, and the field's note is part of the label: its name is "E2E tests from the project".
  @issue-203
  Scenario: The Start panel offers the test options as pills
    Given the app is open
    When I open the Start panel
    Then "Unit tests" offers "Write and run", "Run existing" and "Off"
    And "E2E tests from the project" offers "Off", "Write" and "Write and run"
    When I pick "Run existing" for "Unit tests"
    Then "Run existing" is selected for "Unit tests"

  @issue-203 @issue-216
  Scenario: The run shows its test options as pills
    Given the app is open
    When I open the Start panel
    And I pick "Run existing" for "Unit tests"
    And I pick "Off" for "E2E tests from the project"
    And I start a simulated run with the task "Add a /health endpoint"
    Then the run shows the pill "Unit tests: Run existing"
    And the run shows the pill "E2E tests: Off"

  @issue-286
  Scenario: The Start panel of Feature offers the developer's effort next to the developer's model
    Given the app is open
    When I open the Start panel
    And I choose the workflow "feature" in the Start panel
    Then the field "Developer effort" comes right after "Developer model"
    And "Developer effort" offers the choices "default", "low", "medium", "high" and "xhigh"
    And "Default" is selected for "Developer effort"

  @issue-340
  Scenario: The Start panel offers Rust as a project language
    Given the app is open
    When I open the Start panel
    And I choose the workflow "feature" in the Start panel
    Then the field "Language" offers "Rust"
    And the field "Language" offers "JavaScript"

  # Assumes the demo workspace (scripts/screenshot.js, demoRoadmapRuns) gets a finished run whose id
  # ends in "-run00233": its develop attempt 1/2 timed out, its cost estimated from the stream's model calls
  @issue-233
  Scenario: A run with a timed-out attempt marks its estimated cost
    Given the app is open
    When I open "Home" in the sidebar
    And I open the "Analytics" tab of Home
    And I open the "Run" Analytics tab
    And I pick the run "run00233" in Analytics
    Then the run's total cost in Analytics is marked as estimated
    And the cost of the agent "developer" in Analytics is marked as estimated
    When I open the run from Analytics
    Then the run's total cost is marked as estimated

  # Assumes the demo workspace gets an old run (recorded before #233) whose id ends in "-old00233":
  # its develop attempt was stopped and no cost was recorded for it
  @issue-233
  Scenario: An old run's stopped attempt shows its cost as not recorded
    Given the app is open
    When I open "Home" in the sidebar
    And I open the "Analytics" tab of Home
    And I open the "Run" Analytics tab
    And I pick the run "old00233" in Analytics
    And I open the run from Analytics
    Then the run's "developer" session shows "cost not recorded"

  @issue-369
  Scenario: A turn on a model Claude Code does not know shows its cost estimated from tokens, in the run list and on the Run screen
    Given the app is open with costs shown in dollars
    And the demo project has a finished AI Development run "est00369"
    And its "developer" turn ran on "claude-haiku-5-5", a model Claude Code "2.3.1" does not know, priced from its tokens at 0.42 while the CLI said 2.84
    And its "reviewer" turn ran on the known model "claude-opus-5-5" at 1.37
    When I open "Runs" in the sidebar
    And I search the runs for "est00369"
    And I open the row of the run "est00369" in the list
    Then the cost of the run's "developer" session shows "0.42"
    And the cost of the run's "developer" session is marked "estimated from tokens" because "Claude Code 2.3.1 does not know claude-haiku-5-5"
    And the cost of the run's "reviewer" session has no estimate mark
    When I view the run "est00369" from the list
    And I open the run's "Sessions" dialog
    Then the cost of the run's "developer" session shows "0.42"
    And the cost of the run's "developer" session does not show "2.84"
    And the cost of the run's "developer" session is marked "estimated from tokens" because "Claude Code 2.3.1 does not know claude-haiku-5-5"
    And the cost of the run's "reviewer" session has no estimate mark

  @issue-369
  Scenario: A turn on a model with no price shows its cost as unknown, never the CLI's number
    Given the app is open with costs shown in dollars
    And the demo project has a finished AI Development run "unk00369"
    And its "developer" turn ran on "claude-haiku-5-5", a model Claude Code "2.3.1" does not know and has no price for, while the CLI said 2.84
    When I open "Runs" in the sidebar
    And I search the runs for "unk00369"
    And I open the row of the run "unk00369" in the list
    Then the cost of the run's "developer" session does not show "2.84"
    And the cost of the run's "developer" session is marked "no price for claude-haiku-5-5" because "Claude Code 2.3.1 does not know claude-haiku-5-5"
    When I view the run "unk00369" from the list
    And I open the run's "Sessions" dialog
    Then the cost of the run's "developer" session does not show "2.84"
    And the cost of the run's "developer" session is marked "no price for claude-haiku-5-5" because "Claude Code 2.3.1 does not know claude-haiku-5-5"

  # ---- #72: a run's total never counts an unknown cost as zero ------------------------------------
  # Real runs for the app (mock: false), only read back from their files; "at least" or "≈" marks a
  # total that includes an unknown cost. The amount itself is not pinned, only that it is one amount.

  @issue-72
  Scenario: A run with a turn of unknown cost marks its total, in the run list and on the Run screen
    Given the app is open with costs shown in dollars
    And the demo project has a finished real run "unk00072"
    And its "developer" turn ran on the known model "claude-opus-5-5" at 0.93
    And its "reviewer" turn ran on "claude-unknown-9", a model Claude Code "2.1.316" does not know and has no price for, while the CLI said 0.24
    When I open "Runs" in the sidebar
    And I search the runs for "unk00072"
    Then the run's total cost in "the run list" is marked as incomplete or approximate
    When I open the row of the run "unk00072" in the list
    Then the cost of the run's "reviewer" session is marked "no price for claude-unknown-9" because "Claude Code 2.1.316 does not know claude-unknown-9"
    And the cost of the run's "developer" session has no estimate mark
    And the run's total cost in "the run's sessions table" is marked as incomplete or approximate
    When I view the run "unk00072" from the list
    Then the run's total cost in "the Run screen" is marked as incomplete or approximate

  @issue-72
  Scenario: The run list, the Run screen and Usage give the same cost for a run with a turn of unknown cost
    Given the app is open with costs shown in dollars
    And the demo project has a finished real run "one00072"
    And its "developer" turn ran on the known model "claude-opus-5-5" at 0.93
    And its "reviewer" turn ran on "claude-unknown-9", a model Claude Code "2.1.316" does not know and has no price for, while the CLI said 0.24
    When I open "Runs" in the sidebar
    And I search the runs for "one00072"
    And I note the run's total cost in "the run list"
    And I view the run "one00072" from the list
    Then the run's total cost in "the Run screen" is the noted one
    When I open "Usage" in the sidebar
    Then the run's total cost in "Usage" is the noted one
    And the run's total cost in "Usage" is marked as incomplete or approximate

  @issue-72
  Scenario: A Product Owner call is in Usage's month cost
    Given the app is open with costs shown in dollars
    When I open "Usage" in the sidebar
    And I note the month cost of Claude Code in Usage
    And a Product Owner call costs 0.37
    And I reload the app
    And I open "Usage" in the sidebar
    Then the month cost of Claude Code in Usage grew by 0.37

  # ---- #368: pause a run after the current agent turn, resume from there ----------------------------
  # The simulated turns are slowed down here (a turn of about 15 to 30 s) so the pause lands while an
  # agent works; the agent finishes its turn, then the run ends with the status "paused".

  @issue-396
  Scenario: The Start panel of Feature offers the suite policy, Ask by default
    Given the app is open
    When I open the Start panel
    And I choose the workflow "feature" in the Start panel
    Then the field "Suite red outside the change" offers "Ask"
    And the field "Suite red outside the change" offers "Continue"
    And "Ask" is selected for "Suite red outside the change"

  @issue-396
  Scenario: A run that reached the build without a green suite shows "Not tested green"
    Given the app is open
    And the demo project has a finished AI Development run "red00396" that reached the build with the suite red outside the change
    When I open "Runs" in the sidebar
    And I search the runs for "red00396"
    And I view the run "red00396" from the list
    Then the run shows a "Not tested green" pill
    When I switch the run to its chat
    Then the run chat's summary says "Not tested green"

  @issue-396
  Scenario: A run whose suite was green shows no "Not tested green" pill
    Given the app is open
    And the demo project has a finished AI Development run "sui00304" whose suite ran the affected tests, then the whole suite
    When I open "Runs" in the sidebar
    And I search the runs for "sui00304"
    And I view the run "sui00304" from the list
    Then the run shows no "Not tested green" pill

  # ---- #71: a project with no tests ------------------------------------------------------------------
  # A simulated suite never looks at the project, so the runs are seeded finished: "not00071" went on from
  # a suite that was not run (the project has no tests); in "sup00071" the supervisor on call answered
  # the test_failed gate. The policy input "A project with no tests" (Continue | Ask) defaults to Ask (#573).

  @issue-71
  Scenario: A run on a project with no tests says nothing was tested, never that the tests failed
    Given the app is open
    And the demo project has a finished AI Development run "not00071" whose suite was not run because the project has no tests
    When I open "Runs" in the sidebar
    And I search the runs for "not00071"
    And I view the run "not00071" from the list
    Then the run shows a "no tests" pill
    And the run's pill does not say "Not tested green"
    When I switch the run to its chat
    Then the run chat's summary says "no tests"

  # ---- #81: a project with no test runner ------------------------------------------------------------
  # A plain HTML site or a Markdown-only repository: no test command can be found. The run does not stop
  # at the test gate for it: it goes on to the build and says it was not tested for lack of a command.
  @issue-81
  Scenario: A run on a project with no test runner says it was not tested for lack of a test command
    Given the app is open
    And the demo project has a finished AI Development run "cmd00081" whose suite was not run because there is no test command
    When I open "Runs" in the sidebar
    And I search the runs for "cmd00081"
    And I view the run "cmd00081" from the list
    Then the run shows a "Not tested: no test command" pill
    And the run's pill does not say "Not tested green"

  # #573: the input now defaults to Ask.
  @issue-71 @issue-573
  Scenario: The Start panel of Feature asks about a project with no tests by default, and can go on instead
    Given the app is open
    When I open the Start panel
    And I choose the workflow "feature" in the Start panel
    Then the field "A project with no tests" offers "Continue"
    And the field "A project with no tests" offers "Ask"
    And "Ask" is selected for "A project with no tests"

  # ---- #465: a deterministic step's live terminal ----------------------------------------------------
  # A deterministic step (suite, check, e2e) has no agent session, so no session buttons: its card on
  # the Run screen offers "Live terminal" (an embedded, read-only tab in the terminal dock that shows
  # the step's log) and "↗" (the same in an external window). The ended run "-sui00304" (#304) has an
  # agent step (Develop, the developer) and a suite step whose log reads "$ npm test …". An agent step
  # keeps its session's "Live terminal" and "Open in CLI".

  # #147: at its start a run says its context allowance and why, an info line of its chat. #309: the
  # bundled workflows have no context keys (context_per_point, context_floor, context_ceiling,
  # max_total_context), so a Feature run gets the context guard rail (Settings › Execution, 200M by
  # default): "Context allowance: 200M (the context guard rail, Settings › Execution)". The guard rail
  # is a setting, so the scenario checks the line's form ("Context allowance: <m>M (the context guard
  # rail, …)"), not its number. Pausing past it at the context_limit gate is unchanged.
  @issue-147 @issue-309
  Scenario: A simulated Feature run shows its context allowance from the context guard rail at its start
    Given the app is open
    When I open the Start panel
    And I choose the workflow "Feature" in the Start panel
    And I start a simulated run with the task "Add a /health endpoint"
    And I switch the run to its chat
    Then the run chat shows the run's context allowance from the context guard rail before the agents' messages
