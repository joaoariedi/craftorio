@screen-settings-agents
Feature: Distribution, the order and the limits new work follows
  The second tab of Settings › Agents and accounts says which account comes first, when to stop using
  it and when API may be used. Each choice is saved at once and the next run follows it.

  # Simulated runs only: no CLI starts and no provider is called. The accounts are written into the
  # scratch workspace, and each run is read from its own record.
  @issue-924 @issue-925
  Scenario: The owner changes the priority by dragging and with Move up and Move down, and the next simulated run follows it
    Given the app is open with Accounts v2, Alternating and Smart on and these accounts, the last one first in priority:
      | account  | provider | type         | situation  |
      | Work     | claude   | subscription | signed in  |
      | Night    | claude   | subscription | paused     |
      | Client   | claude   | subscription | signed out |
      | Personal | claude   | subscription | signed in  |
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    And I open the "Distribution" tab of Agents and accounts
    Then Limits per account lists, in the saved priority:
      | account  | state           |
      | Personal | Connected       |
      | Client   | Session expired |
      | Night    | Paused          |
      | Work     | Connected       |
    When I start a simulated run on the accounts
    Then the simulated run uses the account "Personal"
    When I drag the account "Work" above the account "Personal"
    Then Limits per account lists, in the saved priority:
      | account  | state           |
      | Work     | Connected       |
      | Personal | Connected       |
      | Client   | Session expired |
      | Night    | Paused          |
    When I start a simulated run on the accounts
    Then the simulated run uses the account "Work"
    # with the keyboard, as a person who cannot drag does
    When I press "Move down" for the account "Work"
    Then "Work" is announced at position 2, and the focus stays on its "Move down"
    When I press "Move up" for the account "Night"
    Then "Night" is announced at position 3, and the focus stays on its "Move up"
    And Limits per account lists, in the saved priority:
      | account  | state           |
      | Personal | Connected       |
      | Work     | Connected       |
      | Night    | Paused          |
      | Client   | Session expired |
    When I start a simulated run on the accounts
    Then the simulated run uses the account "Personal"
    # the account after the last one used, though Personal is still the first
    When I choose the strategy "Alternating"
    And I start a simulated run on the accounts
    Then the simulated run uses the account "Work"
    # the Accounts tab keeps the order of registration
    When I open the "Accounts" tab of Agents and accounts
    Then the accounts list reads, top to bottom:
      | account  | state           |
      | Work     | Connected       |
      | Night    | Paused          |
      | Client   | Session expired |
      | Personal | Connected       |

  @issue-924
  Scenario: The reserve and the API policy decide whether the next simulated run waits, uses the subscription or uses API
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account     | provider | type         | situation                                          |
      | Claude API  | claude   | api          | above its minimum                                  |
      | Claude team | claude   | subscription | signed in, at 94 percent of its 5 hours            |
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    And I open the "Distribution" tab of Agents and accounts
    Then the reserve is "off"
    When I start a simulated run on the accounts
    Then the simulated run waits for an account
    When I turn the reserve "on"
    Then the reserve is "on"
    When I start a simulated run on the accounts
    Then the simulated run uses the account "Claude team"
    When I choose the API policy "Subscriptions and API"
    And I start a simulated run on the accounts
    Then the simulated run uses the account "Claude API"
    # the subscription's reserve comes before API
    When I choose the API policy "API as reserve"
    And I start a simulated run on the accounts
    Then the simulated run uses the account "Claude team"
    When I turn the reserve "off"
    Then the reserve is "off"
    When I start a simulated run on the accounts
    Then the simulated run uses the account "Claude API"

  # Made-up calls only: they are written into the ledger of the scratch workspace.
  @issue-924
  Scenario: The owner lowers a daily cap, and what was already spent in the period stays
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account     | provider | type | situation                                       |
      | Claude team | claude   | api  | used just now, under its daily and monthly caps |
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    And I open the "Distribution" tab of Agents and accounts
    And I change the daily cap of the account "Claude team" from "20" to "10"
    Then Limits per account lists, in the saved priority:
      | account     | state       |
      | Claude team | Cap reached |
    When I open the "Accounts" tab of Agents and accounts
    And I press "the expander" on the row of the account "Claude team"
    Then the details of "Claude team" show these periods, with an official source:
      | period | spent  | cap     | left   |
      | day    | $12.50 | $10.00  | $0.00  |
      | month  | $12.50 | $100.00 | $87.50 |

  # The second change is written by the engine's own store with no notice to the app, so the open page
  # still has the revision of before when the owner uses the reserve.
  @issue-924
  Scenario: A change made in another window appears by itself, and a save based on an older read is refused and not repeated
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account | provider | type         | situation |
      | Work    | claude   | subscription | signed in |
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    And I open the "Distribution" tab of Agents and accounts
    Then the switching threshold is 90%
    When another window sets the switching threshold to 75%
    Then the switching threshold is 75%
    When another window sets the switching threshold to 60%, and this window is not told
    And I turn the reserve "on"
    Then Distribution says that another window changed the accounts
    And the switching threshold is 60%
    And the reserve is "off"
    When I turn the reserve "on"
    Then the reserve is "on"
    And the switching threshold is 60%

  # Pessoal is first in priority, so Trabalho in the card is Smart's choice. The accounts have the owner's own names.
  @issue-925
  Scenario: With a run in the queue, Smart shows the account it expects and why, and the run starts on another one when that is paused
    Given the app is open with Accounts v2, Alternating and Smart on and these accounts, the last one first in priority:
      | account  | provider | type         | situation                                                    |
      | Trabalho | claude   | subscription | signed in, at 70 percent of its week, renewing in 15 minutes |
      | Pessoal  | claude   | subscription | signed in, at 38 percent of its week, renewing in 3 h 10 min |
    And the demo roadmap holds only one stage, planning the local issues "Export the report" and "Show the service health"
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    And I open the "Distribution" tab of Agents and accounts
    Then Distribution shows no next run
    When I choose the strategy "Smart"
    And a simulated run takes the only run slot, and the roadmap waits for it
    Then Distribution shows the next run "Export the report" on the account "Trabalho"
    And the reason of the next run compares 20 points left of "Trabalho" with 52 of "Pessoal"
    When the service pauses the account "Trabalho"
    Then Distribution shows the next run "Export the report" on the account "Pessoal"
    When the run in progress is stopped, and the queued run "Export the report" starts
    Then the simulated run uses the account "Pessoal"
