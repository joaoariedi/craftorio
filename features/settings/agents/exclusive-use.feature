@screen-settings-agents
Feature: Exclusive use, all work on one account for a while
  From the menu of an account in Settings › Agents and accounts, "Use only this account" puts all new work on
  that account for the time the owner chooses. Meanwhile the Accounts and Distribution tabs say so, the
  distribution cannot be changed, and "Return to distribution" brings the saved rules back.

  # Simulated data only: the accounts are written into the scratch workspace, and the folders of the ones that
  # start exclusive use hold a made-up sign-in, as the start checks the sign-in now. No CLI starts and no
  # provider is called. Personal and Codex client cannot start it (paused, signed out).
  @issue-927 @issue-928 @issue-931
  Scenario: The owner chooses how long to use only one account, sees what waits and what an API account costs, starts it, finds the distribution and the Accounts v2 switch locked meanwhile and returns to it
    Given the app is open with Accounts v2, Alternating and Smart on and these accounts, the last one first in priority:
      | account      | provider | type         | situation                                                    |
      | Work         | claude   | subscription | signed in on its own folder, its 5 hours renewing in 2 hours |
      | Claude API   | claude   | api          | above its minimum, signed in on its own folder               |
      | Codex home   | codex    | subscription | signed in on its own folder, nothing read yet                |
      | Personal     | claude   | subscription | paused                                                       |
      | Codex client | codex    | subscription | signed out                                                   |
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    Then the menu of the account "Work" offers "Use only this account" before "Rename"
    And the menu of the account "Personal" offers "Use only this account" disabled, saying why
    And the menu of the account "Codex client" offers "Use only this account" disabled, saying why
    # a subscription whose 5-hour window renews at a known time; the assistants are on Claude, so none waits
    When I choose "Use only this account" in the menu of the account "Work"
    Then the exclusive use dialog offers four durations, each with its end in the workspace's time zone, the next 5 hours chosen
    And the exclusive use dialog says no agent waits, and that runs in progress finish on their account
    When I press Escape in the exclusive use dialog
    Then the exclusive use dialog is closed without starting, with the focus on the menu button of "Work"
    # no reading yet: when its window renews is not known; on Codex, the assistants (on Claude) wait
    When I choose "Use only this account" in the menu of the account "Codex home"
    Then the exclusive use dialog offers no renewal of the 5-hour window, saying it is not known
    And the exclusive use dialog says these agents wait: "Oracle, Product Owner", and that runs in progress finish on their account
    When I press Escape in the exclusive use dialog
    # an API account under the policy of a new workspace, Subscriptions only
    And I choose "Use only this account" in the menu of the account "Claude API"
    Then the exclusive use dialog refuses the API account under Subscriptions only, with no Start
    When I press Escape in the exclusive use dialog
    And I open the "Distribution" tab of Agents and accounts
    And I choose the API policy "API as reserve"
    And I open the "Accounts" tab of Agents and accounts
    And I choose "Use only this account" in the menu of the account "Claude API"
    Then the exclusive use dialog asks to confirm the charges above Start, which is enabled only once they are ticked
    When I press Escape in the exclusive use dialog
    Then the exclusive use dialog is closed without starting, with the focus on the menu button of "Claude API"
    # the service refuses a start based on an older read of the accounts
    When I choose "Use only this account" in the menu of the account "Work"
    And another window sets the switching threshold to 60%, and this window is not told
    And I start the exclusive use
    Then the exclusive use dialog shows that the service refused the start because the accounts changed
    When I press Escape in the exclusive use dialog
    And I choose "Use only this account" in the menu of the account "Work"
    And I start the exclusive use
    Then the accounts list reads, top to bottom:
      | account      | state           |
      | Work         | Exclusive use   |
      | Claude API   | Connected       |
      | Codex home   | Connected       |
      | Personal     | Paused          |
      | Codex client | Session expired |
    And the Accounts tab shows the exclusive use banner of "Work" until an end time, the suspended strategy "Priority" and "Return to distribution"
    # #928: meanwhile the distribution is shown but cannot change
    When I open the "Distribution" tab of Agents and accounts
    Then the Distribution tab shows the exclusive use banner of "Work" until an end time, the suspended strategy "Priority" and "Return to distribution"
    And the distribution cannot be changed, its values still shown
    And the switching threshold is 60%
    And Distribution shows no next run
    # the balance, Rename and Remove are not locked
    When I open the "Accounts" tab of Agents and accounts
    And I press "the expander" on the row of the account "Claude API"
    And I update the balance of the account "Claude API" to "30"
    Then the details of "Claude API" show an estimated balance of "$30.00" and a minimum to keep of "$5.00"
    When I rename the account "Codex client" to "Codex night"
    And I ask to remove the account "Personal" and confirm
    And I end the exclusive use from the row of "Work"
    Then the accounts list reads, top to bottom:
      | account     | state           |
      | Work        | Connected       |
      | Claude API  | Connected       |
      | Codex home  | Connected       |
      | Codex night | Session expired |
    When I open the "Distribution" tab of Agents and accounts
    Then the distribution can be changed again, with no exclusive use banner
    And the switching threshold is 60%
    And the reserve is "off"
    # started by another window: the open page shows it without a reload
    When another window starts the exclusive use of "Work" until it is turned off
    Then the Distribution tab shows the exclusive use banner of "Work" with no end, the suspended strategy "Priority" and "Return to distribution"
    And the distribution cannot be changed, its values still shown
    # #931: meanwhile Accounts v2 cannot be turned off, and Advanced says why; it can once the exclusive use ends
    When I open the "Advanced" settings tab
    Then the experimental feature "Accounts v2" is on, disabled, saying an account is in exclusive use
    When I open the "Agents and accounts" settings tab
    And I open the "Distribution" tab of Agents and accounts
    And I end the exclusive use with "Return to distribution"
    Then the distribution can be changed again, with no exclusive use banner
    And the switching threshold is 60%
    When I open the "Advanced" settings tab
    Then the experimental feature "Accounts v2" is on, and can be changed
