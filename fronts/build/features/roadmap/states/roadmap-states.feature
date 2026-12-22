@screen-roadmap-states
Feature: Roadmap › States: pausing, gates, the base's failures and the Current stage
  The demo project's roadmap (scripts/screenshot.js demoRoadmap): stage 1 "Stability first" is done
  (its run is months old); stage 2 "Tonight" has a running run (#16 "Keyboard focus is lost after
  closing a dialog", in code review for 52 minutes), a run waiting at a gate (#15), a failed run
  (#13 "Run reports"), a start refused before any run (#14 "Workspace safety and recovery") and two
  items done a few hours ago (#9, #12); stages 3 to 5 are planned. Its 10 items all run the
  software-development-local-hero workflow except stage 4 (test-batch) and stage 5
  (software-development).

  # ---- #368: pause a stage after the current agent turn ---------------------------------------------
  # The roadmap is set running as a simulation (its refused item skipped). Stage 2's runs are seeded,
  # with no live agent turn to wait for, so the stage ends paused once the pause is asked.

  @issue-368
  # #391 renamed the stage menu's entry "Pause after current turn" to "Pause after current step";
  # #748 renamed it again to "Stop when finished".
  Scenario: Pausing a stage after the current step shows it paused, not failed, with no Retry or Skip on its items
    Given the app is open
    And the roadmap is running as a simulation
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    And I open the stage actions menu of stage 2
    Then the stage actions menu entry "Stop when finished" pauses the stage
    When I choose "Stop when finished" in the stage actions menu
    Then stage 2 is shown as paused, not failed
    And the roadmap bar shows "Paused"
    And the roadmap item "Keyboard focus is lost after closing a dialog" is not shown as failed
    And the roadmap item "Keyboard focus is lost after closing a dialog" offers neither Retry nor Skip

  # ---- #391: the bar's Pause menu: "Pause after this stage" or "Pause now" ------------------------------
  # The demo roadmap is replaced by two planned stages of simulated software-development-local-hero
  # items in Automatic mode (no gate): stage 1 holds "Pause item A" and "Pause item B", stage 2 holds
  # "Pause item C". One run at a time (Concurrent runs off), so B waits for a free slot while A runs.
  # Simulated turns of a few seconds (mock delay scale 1) keep a run going well past the clicks that
  # ask for the pause.

  @issue-391
  Scenario: Pause after this stage lets the waiting item of the stage start, then stops before the next stage
    Given the app is open with simulated turns of a few seconds
    And the roadmap has two planned stages, items A and B in stage 1 and item C in stage 2, one run at a time
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    And I switch the roadmap to "All"
    And I resume the roadmap as a simulation
    Then the roadmap item "Pause item A" has started
    And the roadmap item "Pause item B" has not started
    When I click "Pause" on the roadmap bar
    Then the pause menu offers "Pause after this stage" first, with the hint "The items of stage 1 still start and finish; the next stage waits"
    And the pause menu offers "Pause now", with the hint "Nothing new starts; runs in progress go on"
    When I choose "Pause after this stage" in the pause menu
    Then the roadmap bar shows the badge "Pausing after stage 1" with a "Cancel pause" button
    And the roadmap item "Pause item B" has started
    And the roadmap pauses with "Stage 1 done"
    And the roadmap item "Pause item A" is done
    And the roadmap item "Pause item B" is done
    And the roadmap item "Pause item C" has not started
    And the roadmap bar shows no pausing badge

  @issue-391
  Scenario: Cancel pause takes the badge away and the roadmap goes on to the next stage
    Given the app is open with simulated turns of a few seconds
    And the roadmap has two planned stages, items A and B in stage 1 and item C in stage 2, one run at a time
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    And I switch the roadmap to "All"
    And I resume the roadmap as a simulation
    Then the roadmap item "Pause item A" has started
    When I click "Pause" on the roadmap bar
    And I choose "Pause after this stage" in the pause menu
    Then the roadmap bar shows the badge "Pausing after stage 1" with a "Cancel pause" button
    When I click "Cancel pause" on the roadmap bar
    Then the roadmap bar shows no pausing badge
    And the roadmap bar's state dot is "running" and reads "Running"
    And the roadmap item "Pause item C" has started

  @issue-391
  Scenario: Pause now starts nothing new while the run in progress goes on, and Resume continues
    Given the app is open with simulated turns of a few seconds
    And the roadmap has two planned stages, items A and B in stage 1 and item C in stage 2, one run at a time
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    And I switch the roadmap to "All"
    And I resume the roadmap as a simulation
    Then the roadmap item "Pause item A" has started
    And the roadmap item "Pause item B" has not started
    When I click "Pause" on the roadmap bar
    And I choose "Pause now" in the pause menu
    Then the roadmap bar's state dot is "paused" and reads "Paused"
    And the roadmap bar shows no pausing badge
    And the roadmap item "Pause item A" is done
    And the roadmap item "Pause item B" has not started
    When I resume the roadmap as a simulation
    Then the roadmap item "Pause item B" has started

  # ---- #395: move on past an item waiting at a human gate --------------------------------------------
  # The demo roadmap is replaced by two planned stages of simulated software-development-local-hero
  # items: stage 1 holds "Gate item A" in Validated mode (its run stops at the owner's "Developer
  # check" gate), stage 2 holds "Gate item C" in Automatic mode (no gate). Moving on parks A: its stage
  # counts it finished and stage 2 starts, while A's run keeps waiting at the same gate, still the
  # owner's to answer. Assumption: the parked card names the gate by its step's display name
  # ("Developer check"; the card's button reads "Move on without it") and its "Parked at …" line opens the run at that gate.

  @issue-395
  Scenario: Moving on past an item at a gate starts the next stage, the gate stays mine, and Approve ends the item done
    Given the app is open
    And the roadmap has two planned stages, item A in Validated mode in stage 1 and item C in stage 2
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    And I switch the roadmap to "All"
    And I resume the roadmap as a simulation
    Then the roadmap item "Gate item A" waits at a human gate
    And the roadmap item "Gate item C" has not started
    And the roadmap item "Gate item A" offers "Move on without it" on its card
    When I click "Move on without it" on the roadmap item "Gate item A"
    Then the confirm dialog says the next stage starts without the parked change
    When I press "Move on without it" in the confirm dialog
    Then the roadmap item "Gate item A" is parked at "Developer check"
    And the roadmap bar counts "1 parked at a gate"
    And the roadmap item "Gate item C" has started
    When I open the gate of the parked roadmap item "Gate item A"
    Then a gate card waits for my approval
    And the gate card offers "Approve: go on to the code review" and "Stop the run (branch kept to resume)"
    When I choose "Approve: go on to the code review" on the gate card
    And I open "Backlog" in the sidebar
    And I open the Roadmap
    And I switch the roadmap to "All"
    Then the roadmap item "Gate item A" is done
    And the roadmap bar shows no parked count

  # #748 removed "Move on from this stage" from the stage actions menu (its #395 scenario went with it);
  # parking an item at a gate stays possible from that item's card.

  # ---- #405: main stays green: the base's known failures, the fix item of a red base ---------------------

  @issue-405
  Scenario: The Roadmap shows the base's known failures in one line, with a link to the details
    Given the app is open
    And the test "exports the monthly report" in "test/report.test.js" fails on the base of the demo project
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    Then the roadmap shows one line reading "1 known failure on the base"
    When I open the base's known failures from that line
    Then the details name the test "exports the monthly report" in "test/report.test.js"

  # stage 1 is done and stage 2 ("Tonight") is the current one: the fix item's new stage takes its place
  @issue-405
  Scenario: A red test on the base puts a fix item, in Automatic mode, in a new stage before the current one
    Given the app is open
    And a base check after a merge finds the test "exports the monthly report" in "test/report.test.js" red
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    Then stage 2 holds only the fix item for "exports the monthly report"
    And the roadmap item "exports the monthly report" is in "Automatic" mode
    And stage 3 shows the item "Keyboard focus is lost after closing a dialog"

  # ---- #552: the running stage is Current, the first open stage before it is Next --------------------
  # An open stage "Earlier work" (one planned item) is put before the demo's stage "Tonight", whose run
  # #16 is running: "Tonight" becomes stage 3 and is the current one; stage 2 is the first open stage.
  # #640: a merge moved one file and deleted another that stage 2's planned items expect (issues #5522 to
  # #5526, made up), so their files were checked and the order built again: #5524 now shares the moved file
  # with #5522, the file of #5523 is to review, #5525 is listed before #5526, which it depends on. While
  # items wait, a small backlog issue (#5530) that meets nobody's files is offered for the free lane.

  @issue-552 @issue-640
  Scenario: The stage with a running item is Current, an earlier open stage shows "Next"
    Given the app is open
    And the roadmap has an open stage "Earlier work" before stage 2
    And a merge moved and deleted files that planned items of stage 2 expect
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    Then stage 3 is the stage "Tonight"
    And stage 3 is highlighted as the current stage
    And stage 2 shows the "Next" badge
    And stage 2 is not highlighted as the current stage
    And the roadmap item "Item whose file moved" shows that its file "src/home/panel.js" is now "src/build/panel.js"
    And the roadmap item "Item whose file was deleted" shows "Files to review" with "src/old/report.js" and waits for them
    And the roadmap item "Item whose file was deleted" has not started
    And the roadmap's order shows a wait between #5524 and #5522 saying "same file panel.js"
    And the roadmap's order shows a change between #5524 and #5522 saying "Now waits"
    And the roadmap's order shows a clash between #5525 and #5526 saying "#5526"
    And the roadmap's free lane offers #5530 "Fix a typo in the help page"

  @issue-552
  Scenario: With nothing running the first open stage is Current and no stage shows "Next"
    Given the app is open
    And the roadmap has two planned stages, items A and B in stage 1 and item C in stage 2, one run at a time
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    Then stage 1 is highlighted as the current stage
    And no stage shows the "Next" badge

  # ---- #697: a stage added before the running stage waits for it ------------------------------------
  # The roadmap runs (simulated) with the demo run #16 of stage 2 "Tonight" running. A planned stage
  # "Earlier work" (one item, #5521, made up) sits after it as stage 3; Move up puts it before "Tonight".
  # It does not start in parallel: it reads that it waits for stage 3 (the running stage), shows nothing
  # running, and "Tonight" stays the only stage marked Current.

  @issue-697
  Scenario: A stage moved before the running stage waits for it, and only the running stage is Current
    Given the app is open
    And the roadmap is running as a simulation
    And the roadmap has an open stage "Earlier work" before stage 3
    When I open "Backlog" in the sidebar
    And I open the Roadmap
    And I open the stage actions menu of stage 3
    And I choose "Move up" in the stage actions menu
    Then the toast says stage 3 moved up and is stage 2 now
    And stage 2 is the stage "Earlier work"
    And stage 3 is the stage "Tonight"
    And stage 2 shows that it waits for stage 3
    And stage 2 shows nothing "Running"
    And the roadmap item "Earlier work item" has not started
    And stage 3 is highlighted as the current stage
    And stage 2 is not highlighted as the current stage
