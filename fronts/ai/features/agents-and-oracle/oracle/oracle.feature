@screen-agents-and-oracle-oracle
Feature: The Oracle
  The Oracle's panel, docked on Home and a drawer on the other screens, fits the window:
  the app never shifts sideways and the panel's header stays readable, from a 900 px wide window up.

  # journey (#220): the Oracle, then its Night watch form, in a narrow window
  @issue-208
  Scenario: In a narrow window the Oracle and its Night watch form fit without shifting the app sideways
    Given the app is open in a 1069x900 window
    When I open "Home" in the sidebar
    And I open the Oracle
    Then the page has not scrolled sideways and the sidebar is visible
    And the Oracle's title is readable, not covered by its header buttons
    When I open the Oracle's "Night watch" form
    Then the page has not scrolled sideways and the sidebar is visible

  # #244: a routine wake-up (a run finished, cancelled, interrupted; a supervisor retry or resume) is a
  # short notice written by the code (run id, status, cost), with no model call. Human gates are not
  # routine: they are unticked here so that the run's only wake-up is its end. Assumes the notice
  # carries data-testid="oracle-run-notice" (new) and shows its line without unfolding.
  # release lane (#220): out of @quarantine, run with CRAFTORIO_E2E_SLOW=1 (release, night); rewritten:
  # the feature run stops at a human gate only in the "Validated" mode
  @issue-244 @slow
  Scenario: A run's routine wake-up appears in Oracle Updates without calling a model
    Given the app is open
    When I open "Settings" in the sidebar
    And I open the "Oracle" settings tab
    And I untick the Oracle wake-up "Human gates waiting"
    And I open the Start panel
    And I pick "Validated" for "Validation"
    And I start a simulated run with the task "Add a /health endpoint"
    And a gate card waits for my approval
    And I stop the run
    And I open the Oracle
    Then the Oracle shows a notice for the run with the status "cancelled" and its cost
    And the Oracle did not answer the run's wake-up with a model turn

  # #244: Claude reports a resumed session's cumulative cost; the daily budget counts each turn's own
  # cost (here 4 + 4 + 4 + 4 = 16 USD, not 4 + 8 + 12 + 16 = 40 USD, against the default 20 USD limit)
  @issue-244
  Scenario: A session's cumulative cost does not pause the Oracle by budget
    Given the app is open
    And the Oracle's usage log holds one session today reporting the cumulative costs "4, 8, 12, 16"
    When I open "Backlog" in the sidebar
    And I open the Oracle
    Then the Oracle is not paused by budget
    And the Oracle's footer shows "Simulation · no cost"
    When I ask the Oracle "Where do my tokens go?"
    Then the Oracle shows a simulated answer

  # #244: the status shows the model and whether the last turn started a fresh session or resumed it.
  # The model badge shows the session mode in its tooltip.
  # #416: before the first question (a fresh workspace's conversation is empty) the question box has a
  # label, the keyboard hint is in its tooltip, and the suggested questions are buttons.
  @issue-244 @issue-416
  Scenario: The Oracle's status shows its model and whether the last turn resumed the session
    Given the app is open
    When I open "Backlog" in the sidebar
    And I open the Oracle
    Then the Oracle's question box is labelled "Your question" and its tooltip includes "Enter to send, Shift+Enter for a new line"
    And the Oracle starts the conversation with the suggested question "What happened overnight?" as a button
    And the Oracle starts the conversation with the suggested question "Which runs failed this week, and why?" as a button
    And the Oracle starts the conversation with the suggested question "Where do my tokens go?" as a button
    And the Oracle starts the conversation with the suggested question "What should I work on next?" as a button
    And the Oracle's status shows the model "Opus 5.5"
    When I ask the Oracle "Which runs failed this week, and why?"
    Then the Oracle's status shows the session "fresh"
    When I ask the Oracle "Where do my tokens go?"
    Then the Oracle's status shows the session "resumed"
    And the Oracle's status shows the model "Opus 5.5"

  # #416: a finished run is shown in Updates as one sentence naming its issue (key and title, a
  # link to the run), not the run id; runs that finish together (in the same wake-up window, 30 s) are told
  # together ("2 runs finished"). A new path: the other scenarios never finish a run of an issue. The demo
  # workspace seeds no Oracle message, so the runs are the demo roadmap's one stage of two local issues
  # (as navigation.feature's #417 scenario), run in parallel as a simulation; assumes both finish within
  # one wake-up window. Assumes data-testid="oracle-run-event" (new) on the Updates run message.
  @issue-416
  Scenario: Runs of issues that finish together are told in one Oracle message naming each issue
    Given the app is open
    And the demo roadmap holds only one stage, planning the local issues "Export the harvest" and "Print the planting log"
    When I open "Roadmap" in the sidebar
    And I run stage 1 of the roadmap as a simulation
    And I open the Oracle
    Then the Oracle tells in one message "2 runs finished", linking "L-1 Export the harvest" and "L-2 Print the planting log"

  # #184: on first start the Oracle's memory is seeded with the owner's standing decisions.
  # Assumes data-testid="oracle-memory" (new) on the Oracle's memory panel.
  # #184: an edit is saved and the seed never writes over it
  # #184: "Import" takes standing decisions from a pasted text (e.g. a Claude Code memory index).
  # Assumes the memory form has an "Import" button that shows data-testid="oracle-memory-import" (new):
  # a text box for the pasted text and its own "Import" button, which adds the decisions to the draft.
  # journey (#220): the Oracle memory as seeded, then an edit and an import, each kept after a reload
  @issue-184
  Scenario: The Oracle memory holds the owner's standing decisions and keeps an edit and an import after reopening it
    Given the app is open
    When I open "Backlog" in the sidebar
    And I open the Oracle
    And I open the Oracle's "Memory" form
    Then the Oracle's memory mentions "owner's language"
    And the Oracle's memory mentions "English"
    And the Oracle's memory mentions "UI criteria"
    And the Oracle's memory mentions "test writer"
    And the Oracle's memory mentions "one app per workspace"
    And the Oracle's memory mentions "cost money"
    When I add the standing decision "Night watch never merges a pull request" to the Oracle's memory
    And I save the Oracle's memory
    And I reload the app
    And I open "Backlog" in the sidebar
    And I open the Oracle
    And I open the Oracle's "Memory" form
    Then the Oracle's memory mentions "Night watch never merges a pull request"
    And the Oracle's memory mentions "English"
    When I import into the Oracle's memory the pasted text:
      """
      # Memory index
      - [Release cadence](release-cadence.md): ship a release every second Friday
      - [Screenshots](screenshots.md): every UI pull request carries a before and after screenshot
      """
    And I save the Oracle's memory
    And I reload the app
    And I open "Backlog" in the sidebar
    And I open the Oracle
    And I open the Oracle's "Memory" form
    Then the Oracle's memory mentions "ship a release every second Friday"
    And the Oracle's memory mentions "before and after screenshot"
    And the Oracle's memory mentions "English"
