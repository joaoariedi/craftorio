@screen-settings-agents
Feature: Agents and accounts, every account of every provider in one list
  With Accounts v2 on, Settings › Agents & CLIs becomes Agents and accounts. Its first tab lists the
  accounts of every provider together, each with its state in words, and says how many can work now.
  The other tabs hold the tools, the fallbacks and the model limits. Accounts v2 is turned on and off in Settings ›
  Advanced, among the experimental features (#931).

  # Simulated data only: the accounts are written into the scratch workspace in the order of the table,
  # with the opposite order as the owner's priority, so a list sorted by priority fails.
  @issue-919 @issue-921 @issue-922 @issue-924 @issue-929
  Scenario: The owner sees every account in one list, whose order neither an open row nor a pause changes, reads the week and the 5 hours of one, keeps the chosen interval, pauses, renames and removes accounts, and still finds every tab on a narrow page
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account      | provider | type         | situation                               |
      | Work         | claude   | subscription | signed in, used this week and just now  |
      | Codex team   | codex    | subscription | at its usage limit                      |
      | Claude API   | claude   | api          | above its minimum                       |
      | Grok         | grok     | subscription | signed in                               |
      | Personal     | claude   | subscription | paused                                  |
      | Codex home   | codex    | subscription | signed in, on its own folder            |
      | Codex API    | codex    | api          | below its minimum                       |
      | Codex client | codex    | subscription | signed out                              |
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    # the app opens at 1400x900: the page is wider than 900 px, so the five tabs and the table stay as they were (#929)
    Then Agents and accounts has the tabs "Accounts, Distribution, Tools, Fallbacks, Model limits", with "Accounts" open
    And the accounts are shown as rows of a table
    And Agents and accounts says "4 of 8 available"
    And the accounts list reads, top to bottom:
      | account      | state             |
      | Work         | Connected         |
      | Codex team   | Limit reached     |
      | Claude API   | Connected         |
      | Grok         | Connected         |
      | Personal     | Paused            |
      | Codex home   | Connected         |
      | Codex API    | Protected balance |
      | Codex client | Session expired   |
    # what used up a subscription (#922): the week opens first, and no row moves
    When I press "the expander" on the row of the account "Work"
    Then the use of "Work" shows "Weekly", an official "70%" left, "10k" tokens and these models, most used first:
      | model             | tokens | share |
      | claude-opus-5-5   | 5k     | 50%   |
      | claude-haiku-5-5  | 3k     | 30%   |
      | claude-sonnet-5-5 | 2k     | 20%   |
    When I press "5 hours" on the row of the account "Work"
    Then the use of "Work" shows "5 hours", an official "45%" left, "2.5k" tokens and these models, most used first:
      | model             | tokens | share |
      | claude-sonnet-5-5 | 2k     | 80%   |
      | claude-haiku-5-5  | 500    | 20%   |
    And the accounts list reads, top to bottom:
      | account      | state             |
      | Work         | Connected         |
      | Codex team   | Limit reached     |
      | Claude API   | Connected         |
      | Grok         | Connected         |
      | Personal     | Paused            |
      | Codex home   | Connected         |
      | Codex API    | Protected balance |
      | Codex client | Session expired   |
    # paused by the service, as another window would: the open page follows it
    When the service pauses the account "Codex home"
    Then Agents and accounts says "3 of 8 available"
    When I open "Home" in the sidebar
    And I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    Then the accounts list reads, top to bottom:
      | account      | state             |
      | Work         | Connected         |
      | Codex team   | Limit reached     |
      | Claude API   | Connected         |
      | Grok         | Connected         |
      | Personal     | Paused            |
      | Codex home   | Paused            |
      | Codex API    | Protected balance |
      | Codex client | Session expired   |
    When I choose "2 hours" as the interval between attempts
    Then the workspace keeps an interval of 120 minutes between attempts
    When I open the "Fallbacks" tab of Agents and accounts
    And I save the Agents & CLIs settings
    Then Agents and accounts says "Saved: the next runs use them."
    And the workspace keeps an interval of 120 minutes between attempts
    # the owner's own actions on a row (#921)
    When I open the "Accounts" tab of Agents and accounts
    And I press "Pause" on the row of the account "Grok"
    Then Agents and accounts says "2 of 8 available"
    When I rename the account "Codex team" to "Codex night"
    And I ask to remove the account "Codex home" and confirm
    Then Agents and accounts says "2 of 7 available"
    And the accounts list reads, top to bottom:
      | account      | state             |
      | Work         | Connected         |
      | Codex night  | Limit reached     |
      | Claude API   | Connected         |
      | Grok         | Paused            |
      | Personal     | Paused            |
      | Codex API    | Protected balance |
      | Codex client | Session expired   |
    And the folder of the removed account "Codex home" still has its files
    # only a real run blocks a removal: it is recorded on disk, and its process is a stand-in that calls no CLI
    When a real run of another live process is using the account "Work"
    And I ask to remove the account "Work" and confirm
    Then the removal of "Work" is refused because of the run, and the saved accounts are unchanged
    And Agents and accounts says "2 of 7 available"
    And the accounts list reads, top to bottom:
      | account      | state             |
      | Work         | Connected         |
      | Codex night  | Limit reached     |
      | Claude API   | Connected         |
      | Grok         | Paused            |
      | Personal     | Paused            |
      | Codex API    | Protected balance |
      | Codex client | Session expired   |
    # a narrow page (#929): at the window's minimum width the Oracle opens beside the page, which narrows under 900 px
    # with no further resize of the window
    When the window is 1100 pixels wide
    And I open the Oracle
    Then the accounts are shown as stacked cards
    And Agents and accounts has the tabs "Accounts, Distribution, More", with "Accounts" open
    When I open the More tab of Agents and accounts, which lists "Tools, Fallbacks, Model limits", and choose "Fallbacks"
    Then Agents and accounts has the tabs "Accounts, Distribution, More", with "More" open

  # The terminal is simulated: no CLI starts and nobody signs in, so the new account is still signed out
  # once the terminal closes. What is typed there belongs to the provider: the app saves none of it.
  @issue-920
  Scenario: The owner adds a subscription, types a key in the sign-in terminal only, and can sign in again after closing it
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account | provider | type         | situation |
      | Work    | claude   | subscription | signed in |
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    And I add the "codex" subscription "Codex client" and sign in
    Then the terminal shows "codex login"
    And the sign-in notice names "Codex client" and says to close the terminal
    When I type a test key in the terminal and close it
    Then the sign-in of "Codex client" is over, and its row offers "Sign in"
    And the accounts list reads, top to bottom:
      | account      | state           |
      | Work         | Connected       |
      | Codex client | Session expired |
    And Agents and accounts says "1 of 2 available"
    And the workspace and its runs keep the account "Codex client" and no test key

  # Made-up calls only: they are written into the ledger of the scratch workspace, and no provider is asked.
  @issue-923
  Scenario: The owner reads what a postpaid account spent, then updates the balance of an account below its minimum, which becomes available and falls with the next call
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account       | provider | type | situation                                       |
      | Claude team   | claude   | api  | used just now, under its daily and monthly caps |
      | Claude client | claude   | api  | below its minimum                               |
    When I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    Then Agents and accounts says "1 of 2 available"
    And the accounts list reads, top to bottom:
      | account       | state             |
      | Claude team   | Connected         |
      | Claude client | Protected balance |
    When I press "the expander" on the row of the account "Claude team"
    Then the details of "Claude team" show these periods, with an official source:
      | period | spent  | cap     | left   |
      | day    | $12.50 | $20.00  | $7.50  |
      | month  | $12.50 | $100.00 | $87.50 |
    And the details of "Claude team" show "10k" tokens and "$12.50" today, with these models, most used first:
      | model             | tokens | share | cost  |
      | claude-opus-5-5   | 6k     | 60%   | $9.00 |
      | claude-sonnet-5-5 | 4k     | 40%   | $3.50 |
    When I press "the expander" on the row of the account "Claude client"
    Then the details of "Claude client" show an estimated balance of "$2.00" and a minimum to keep of "$5.00"
    When I update the balance of the account "Claude client" to "20"
    Then Agents and accounts says "2 of 2 available"
    And the accounts list reads, top to bottom:
      | account       | state     |
      | Claude team   | Connected |
      | Claude client | Connected |
    And the details of "Claude client" show an estimated balance of "$20.00" and a minimum to keep of "$5.00"
    When a made-up call of the account "Claude client" that cost 1.25 dollars is recorded
    And I open "Home" in the sidebar
    And I open "Settings" in the sidebar
    And I open the "Agents and accounts" settings tab
    Then the details of "Claude client" show an estimated balance of "$18.75" and a minimum to keep of "$5.00"

  # #931: the accounts were saved by an earlier period with Accounts v2 on (already imported, so turning it on imports
  # nothing over them), and settings.json is not written: every experimental feature is at its default. Nothing reloads
  # the window between a switch and the page it changes. The refusal: another window saves an exclusive use this one is
  # not told of, so its switch is still enabled when the owner turns it off, and the service refuses the change.
  @issue-931
  Scenario: The owner turns Accounts v2 on in Advanced and finds Agents and accounts with no restart, turns it off and on again with the accounts kept, and is refused turning it off during another window's exclusive use
    Given the app is open with Accounts v2 off and these accounts, the last one first in priority:
      | account    | provider | type         | situation |
      | Work       | claude   | subscription | signed in |
      | Codex home | codex    | subscription | signed in |
    When I open "Settings" in the sidebar
    And I open the "Advanced" settings tab
    Then the experimental features of Advanced are "Accounts v2, Alternating, Smart", all off, with a Beta badge on "Alternating, Smart" and a note that runs in progress keep the value they started with
    And the experimental feature "Accounts v2" is off, and can be changed
    And the experimental feature "Alternating" is off, disabled, saying it needs Accounts v2
    And the experimental feature "Smart" is off, disabled, saying it needs Accounts v2
    When I turn on the experimental feature "Accounts v2"
    Then the experimental feature "Accounts v2" is on, and can be changed
    And the experimental feature "Alternating" is off, and can be changed
    And the experimental feature "Smart" is off, and can be changed
    When I open the "Agents and accounts" settings tab
    Then Agents and accounts has the tabs "Accounts, Distribution, Tools, Fallbacks, Model limits", with "Accounts" open
    And Agents and accounts says "2 of 2 available"
    And the accounts list reads, top to bottom:
      | account    | state     |
      | Work       | Connected |
      | Codex home | Connected |
    # a change made with the flag on: it must still be there once the flag is turned off and on again
    When I press "Pause" on the row of the account "Codex home"
    Then Agents and accounts says "1 of 2 available"
    And I note the saved distribution of the accounts
    When I open the "Advanced" settings tab
    And I turn off the experimental feature "Accounts v2"
    Then the experimental feature "Accounts v2" is off, and can be changed
    And the experimental feature "Alternating" is off, disabled, saying it needs Accounts v2
    When I open the "Agents & CLIs" settings tab
    Then Agents & CLIs lists Claude Code, Codex CLI, Grok Build, GitHub CLI, GitLab CLI and Git, each with a status
    When I open the "Advanced" settings tab
    And I turn on the experimental feature "Accounts v2"
    And I open the "Agents and accounts" settings tab
    Then Agents and accounts says "1 of 2 available"
    And the accounts list reads, top to bottom:
      | account    | state     |
      | Work       | Connected |
      | Codex home | Paused    |
    And the saved distribution of the accounts is the one I noted
    When I open the "Advanced" settings tab
    And another window starts the exclusive use of "Work" until it is turned off, and this window is not told
    And I turn off the experimental feature "Accounts v2"
    Then the experimental feature "Accounts v2" is on, the change refused because an account is in exclusive use

  # #931: the first time: the workspace has only the accounts of Agents & CLIs (never imported), and turning Accounts v2
  # on in Advanced imports them, with no restart. Their state depends on the check of each folder: only the names are read.
  @issue-931
  Scenario: The owner turns Accounts v2 on for the first time and finds the accounts of Agents & CLIs imported
    Given the app is open
    And the workspace has the "claude" account "Claude A"
    When I open "Settings" in the sidebar
    And I open the "Advanced" settings tab
    And I turn on the experimental feature "Accounts v2"
    And I open the "Agents and accounts" settings tab
    Then the accounts list reads, top to bottom:
      | account  |
      | Claude A |
