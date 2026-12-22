@screen-shell-and-home
Feature: Costs in tokens or dollars
  Costs read in tokens by default ("≈ 1.2M tokens", input + output), everywhere a cost shows: the run
  list, the Run screen, Usage. Settings › General › "Show costs in" (Tokens / Dollars) switches every
  cost to US$ at once, as they read before. A run's cost detail gives the cache tokens apart from the
  input and output, and splits the tokens by model with the US$ amount beside where it is known.

  # What these scenarios stand on (#143):
  # - The runs are seeded finished, real (mock: false: Usage leaves simulated runs out), read back from
  #   their files (fronts/build/features/steps/turn-costs.steps.js). Every seeded turn has the tokens
  #   { input: 1200, output: 3400, cache_read: 52000, cache_creation: 8000 }: two turns are 9,200 input +
  #   output tokens ("9.2k tokens") and 120,000 cache tokens, read + write ("120k"); one turn 4,600 ("4.6k").
  # - The cost places are the #72 ones: run-list-cost (the run list's row), run-total-cost (the Run
  #   screen's orchestrator card), usage-run-cost (Usage › Recent runs).
  # - The setting: Settings › General, a radio group named "Show costs in" (data-testid="settings-cost-unit",
  #   NEW) with the radios "Tokens" (checked by default) and "Dollars"; it saves on change and every
  #   screen follows at once, without a reload.
  # - The cost detail (NEW): the Run screen's run-total-cost opens it (a button, or a button
  #   data-testid="run-cost-detail-toggle" inside the orchestrator card); data-testid="run-cost-detail"
  #   holds run-cost-detail-tokens (input + output), run-cost-detail-cache (the cache tokens) and one
  #   run-cost-detail-model row per model (data-model="<model id>"), its tokens and its US$ amount when
  #   the model has a price (no "$" when it has none: a Codex turn on a ChatGPT account).
  # Steps: fronts/build/features/steps/turn-costs.steps.js (#143 section).

  @issue-143
  Scenario: By default a finished run's cost reads in tokens with the known price separate in the run list, on the Run screen and in Usage
    Given the app is open
    And the demo project has a finished real run "tok00143"
    And its "developer" turn ran on the known model "claude-opus-5-5" at 0.93
    And its "reviewer" turn ran on the known model "claude-sonnet-5-5" at 0.41
    When I open "Runs" in the sidebar
    And I search the runs for "tok00143"
    Then the run's total cost in "the run list" reads "9.2k tokens"
    And the run's total cost in "the run list" shows the price 1.34 separately
    When I view the run "tok00143" from the list
    Then the run's total cost in "the Run screen" reads "9.2k tokens"
    And the run's total cost in "the Run screen" shows the price 1.34 separately
    When I open "Usage" in the sidebar
    Then the run's total cost in "Usage" reads "9.2k tokens"
    And the run's total cost in "Usage" shows the price 1.34 separately

  @issue-143
  Scenario: Choosing Dollars in Settings › Show costs in makes the run list and Usage show the run's cost in dollars at once
    Given the app is open
    And the demo project has a finished real run "usd00143"
    And its "developer" turn ran on the known model "claude-opus-5-5" at 0.93
    And its "reviewer" turn ran on the known model "claude-sonnet-5-5" at 0.41
    When I open "Settings" in the sidebar
    And I open the "Interface" settings tab
    Then costs are shown in "Tokens"
    When I choose to show costs in "Dollars"
    And I open "Runs" in the sidebar
    And I search the runs for "usd00143"
    Then the run's total cost in "the run list" reads "$1.34"
    And the run's total cost in "the run list" does not mention tokens
    When I open "Usage" in the sidebar
    Then the run's total cost in "Usage" reads "$1.34"
    And the run's total cost in "Usage" does not mention tokens

  @issue-143
  Scenario: The run's cost detail gives the cache tokens apart and splits the tokens by model, with dollars where the model has a price
    Given the app is open
    And the demo project has a finished real run "det00143"
    And its "developer" turn ran on the known model "claude-opus-5-5" at 0.93
    And its "reviewer" turn ran on Codex "gpt-5.5-codex" on a ChatGPT account, which has no API price
    When I open "Runs" in the sidebar
    And I search the runs for "det00143"
    And I view the run "det00143" from the list
    And I open the run's cost detail on the Run screen
    Then the run's cost detail gives "9.2k tokens" of input and output
    And the run's cost detail gives "120k" cache tokens apart
    And the run's cost detail lists the model "claude-opus-5-5" with "4.6k tokens" and "$0.93"
    And the run's cost detail lists the model "gpt-5.5-codex" with "4.6k tokens" and no dollar amount
