@screen-run-gates
Feature: Runs and gates
  A simulated run of the demo project, started from the Start panel, stops at its human gates.

  # #759: since #630 the default workflow (feature.yaml) validates automatically ("Validation" is
  # Automatic by default), so a run stops at a gate only when "Validated" is chosen
  # #423: a run waiting at a human gate holds no run slot: the Run screen says it waits, out of the
  # queue, and Runs shows the slots in use against the runs waiting. A simulated run never holds a
  # slot (countSimulations is off by default), so 0 working holds; the run at its gate is the 1 waiting.
  # #424: Runs lists that run under "Waiting" (for a person's answer) with a link to its gate, and the
  # sidebar's queue indicator counts it ("1 waiting"; nothing is queued).
  # #503: the Run screen draws its icons with the UI kit's icon set
  @issue-222 @issue-759 @smoke @issue-423 @issue-424 @issue-503
  Scenario: A simulated run starts and reaches a gate
    Given the app is open
    When I open the Start panel
    And I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    Then the run is running
    And a gate card waits for my approval
    And the run says it is waiting, out of the run queue
    And every icon on the screen comes from the kit
    When I open "Runs" in the sidebar
    Then the run slots show 0 working and 1 waiting
    And the Waiting list of the runs shows "Add a /health endpoint" waiting for a person's answer, with a link to its gate
    And the sidebar's queue indicator reads "1 waiting"
    When I open the gate of "Add a /health endpoint" from the Waiting list
    Then a gate card waits for my approval

  # #438: the Run screen's details show the gate as a full-width band in a fixed shape: what happened as
  # its title, the options in a fixed order (move forward first, the corrective one in the middle, "Stop
  # the run" last), each with its one-line consequence, one Confirm button, Details collapsed, no ✖ / ✔.
  # The "Developer check" gate of a simulated feature run; its recommendation, when it has one, is checked
  # on the seeded test gate of supervisor-gates-124.feature (deterministic). The baseline is created by
  # the developer (npm run test:e2e:update).
  @issue-222 @issue-759 @smoke @issue-438
  Scenario: The gate card shows its summary and its buttons
    Given the app is open
    When I choose the workflow "feature" in the Start panel
    And I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    Then a gate card waits for my approval
    And the gate card shows its summary and its buttons
    And the developer check offers only Run App as a tool
    When I open the run's "Deliveries and comparison" tab
    Then the gate card says "The developer finished" as its title, then offers these options in this order:
      | Approve         |
      | Ask for changes |
      | Stop the run    |
    And the gate card has one "Confirm" button, its Details collapsed and no ✖ or ✔ in its text
    And the gate card looks like the baseline "gate-card-run-screen.png"

  # Developer check keeps Continue in Details and the Oracle shortcut in Diagnostics.
  # #221: one journey for #183 (the Oracle opened from a gate, its chip, its answer that never answers
  # the gate) and #320 (the gate card's Continue line, right after the turns). The simulated Oracle
  # answers with a fixed text and never proposes "Ask for changes" text, so the "Use this text" card
  # has no deterministic E2E path: the journey checks the gate stays pending.
  # #729: before anyone asks, the gate card shows the Oracle's advice (its recommended option, a
  # one-sentence reason, its evidence) and pre-selects that option; the chat with the Oracle is in Diagnostics alongside
  # the run details. The simulated Oracle advises without a model, with enough confidence to name an option; the
  # gate still waits for the person's Confirm.
  @issue-183 @issue-320 @issue-714 @issue-729
  Scenario: A human gate's card says what Continue re-reads, opens the Oracle with the gate as context, and asking it never answers the gate
    Given the app is open
    When I open the Start panel
    And I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    Then a gate card waits for my approval
    And the gate card shows the Oracle's recommendation with its reason and its evidence
    And the gate card pre-selects the option the Oracle recommends
    And the gate card shows the automatic analysis
    When I expand the developer gate details
    Then the gate card's Continue line says "Continue"
    And the gate card's Continue line does not say "cold"
    When I open the run's "Diagnostics" tab
    And I click the gate's "Interact with Oracle" button in Diagnostics
    Then the Oracle drawer opens
    And the same automatic analysis appears in the Oracle feed
    And the gate card is still in view with its choices enabled
    And the Oracle's question box shows a context chip naming the gate's run and step
    And the Oracle suggests "What was implemented, in plain words?", "Does it cover every task of the issue?", "What could break?" and "Should I approve or ask for changes?"
    When I ask the Oracle the suggested question "What could break?"
    Then the Oracle shows a simulated answer
    And the same developer gate still awaits my approval
    And the gate card is still in view with its choices enabled
    When I remove the Oracle's context chip
    Then the Oracle's question box has no context chip

  # ---- #288: the chat of a run interrupted at a gate ------------------------------------------------
  # The run "-int00288" is seeded as the app closed it: develop done, then the "Developer check" gate
  # asked for an answer, no summary and no live owner (the app reads it as interrupted).

  # A simulated run of feature goes acceptance tests, red check, Warm Up, Develop, then, with
  # Validation "Validated", stops at its "Developer check" gate (#777)
  @issue-301
  Scenario: A simulated Feature run shows Warm Up right before Develop, run by the mapper
    Given the app is open
    When I choose the workflow "feature" in the Start panel
    And I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    Then a gate card waits for my approval
    And the run's steps show "Warm Up" right before "Develop"
    And the run's step "Warm Up" is run by the agent "Mapper"
    When I switch the run to its chat
    Then the "run chat steps" shows the step "Warm Up"

  # The run "-wup00301" is seeded finished: its Warm Up failed (the mapper crashed), Develop ran
  # after it, and the run succeeded
  @issue-301
  Scenario: When Warm Up fails, the run goes on to Develop
    Given the app is open
    And the demo project has a finished AI Development run "wup00301" whose Warm Up failed
    When I open "Runs" in the sidebar
    And I search the runs for "wup00301"
    Then the run list row of "wup00301" shows the status "Succeeded" with the id "success"
    When I open the chat of the run "wup00301" from the list
    Then the run chat says that "Warm Up" failed
    And the run chat shows the step "Develop" after the failure of "Warm Up"

  # ---- #304: the affected suite of AI Development (local hero) --------------------------------------
  # The suite step runs with scope affected: the affected test files first, then (when they pass) the
  # whole suite once. The run "-sui00304" is seeded finished: its suite ran test/roadmap.test.js
  # ("imports packages/engine/domains/roadmap/roadmap.js", log logs/suite-1.log), then the whole suite (logs/suite-1-full.log).
  # "The run report" is read here as Analytics › Run (its Suite rounds table).

  @issue-304
  Scenario: The suite step's card shows the affected scope, why each test file ran, and the full run's log
    Given the app is open
    And the demo project has a finished AI Development run "sui00304" whose suite ran the affected tests, then the whole suite
    When I open "Runs" in the sidebar
    And I search the runs for "sui00304"
    And I view the run "sui00304" from the list
    And I open the run's "Overview" tab
    Then the "Suite" step card shows that the affected tests ran
    And the "Suite" step card explains the selection with "imports packages/engine/domains/roadmap/roadmap.js"
    And the "Suite" step card links the log of the whole suite's run

  @issue-304
  Scenario: The run report shows the suite's scope and selection
    Given the app is open
    And the demo project has a finished AI Development run "sui00304" whose suite ran the affected tests, then the whole suite
    When I open "Runs" in the sidebar
    And I search the runs for "sui00304"
    And I open the run "sui00304" in Analytics from the list
    Then the run report's suite round shows that the affected tests ran
    And the run report's suite round explains the selection with "imports packages/engine/domains/roadmap/roadmap.js"

  # ---- #320: how each session's next turn starts (Claude's cache lives 1 hour) ---------------------
  # The runs "-wrm00320" and "-cld00320" are seeded stopped at the "Developer check" gate, their times
  # written relative to now. A seeded run's gate is not live (the app reads it as interrupted, with no
  # gate card), so its agents table is checked in Workflows › Runs; the gate card's Continue line is
  # checked on a live simulated run, whose turns have just ended (no session can be cold yet).

  # ---- #396: a suite red only outside the change ----------------------------------------------------
  # A new owner policy input of Feature (once AI Development, local hero), "Suite red outside the change" (Ask |
  # Continue, default Ask): with Continue, a suite red only outside the change goes to the build without
  # the test_failed gate. A run that reached the build without a green suite records it in its summary
  # and shows a "Not tested green" pill. The run "-red00396" is seeded finished that way (the policy was
  # Continue); the run "-sui00304" (#304) is a green one.

  @issue-71
  Scenario: A run whose gate the supervisor answered says so in its chat
    Given the app is open
    And the demo project has a finished AI Development run "sup00071" whose test gate the supervisor answered with "continue"
    When I open "Runs" in the sidebar
    And I search the runs for "sup00071"
    And I view the run "sup00071" from the list
    And I switch the run to its chat
    Then the run chat says the supervisor answered the gate with "continue"

  # ---- #787: the hotfix lane on the Run screen ----------------------------------------------------------
  # A hotfix (Fix with "Hotfix" on) says on the Run screen that it is one, which tests it ran (module tests,
  # smoke tests) and which it postponed (full suite, E2E tests), and that the full suite runs after the merge.
  # Once merged, the run stays open in the step "Verifying after the hotfix" until that suite ends: red offers
  # "Revert the hotfix" in one click, green closes the run and says so. The rollback offer before it is on the
  # Start panel (fronts/build/features/projects/projects.feature, the urgent fix's scenario).
  # What these scenarios stand on:
  # - A simulated Fix run in "Remote (pull request)" mode, started with "Hotfix" on and the simulation's result of
  #   the full suite after the merge (mockSequences.suite, see run.steps.js); its PR is the simulation's own, #42.
  # - The platform is faked as in fronts/build/features/run-pull-requests/run-pr-monitor-809.feature: the merge
  #   happens on the (fake) platform and the run's PR monitor sees it.
  # Not merged (#220): red and green are two ends of the same walk. Budget (build/run-gates): within it, none
  # raised: scenarios 21 -> 23 (two new paths no scenario walks: a hotfix's red and green ends after the merge);
  # step definitions 106 -> 113: +3 reused, new to the suite (the fake platform's launch and merge, the PR
  # monitor's wait), +4 phrases no existing one says (starting a simulated hotfix with its suite's result, the
  # hotfix banner, the red verdict with its revert, the green close).
  @issue-787
  Scenario: A hotfix says what it tested and postponed, stays open verifying after the merge, and a red full suite offers to revert it
    Given the app is open with the pull request #42 open on the platform
    When I start a simulated hotfix of Fix in "Remote (pull request)" mode whose full suite after the merge is "red"
    Then the run says it is a hotfix that ran the "module tests" and the "smoke tests", and postponed the "full suite" and the "E2E tests" to after the merge
    And the run waits in the PR monitor of the pull request #42
    When the pull request #42 is merged on the platform
    Then the run's step "Verifying after the hotfix" says its full suite after the merge was "red" and offers "Revert the hotfix"
    And the run says it is a hotfix that ran the "module tests" and the "smoke tests", and postponed the "full suite" and the "E2E tests" to after the merge

  @issue-787
  Scenario: A hotfix whose full suite after the merge is green closes the run, saying so
    Given the app is open with the pull request #42 open on the platform
    When I start a simulated hotfix of Fix in "Remote (pull request)" mode whose full suite after the merge is "green"
    Then the run waits in the PR monitor of the pull request #42
    When the pull request #42 is merged on the platform
    Then the run closes after the step "Verifying after the hotfix", saying its full suite after the merge was "green"
