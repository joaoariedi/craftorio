@screen-run-chat
Feature: The accounts a run used, and why
  With Accounts v2 on, the Run screen says which account each provider of the run used and why it was
  chosen: the Overview has one line per provider, the account of its latest session first and the
  reason in words under it. A move to another account is one Activity row naming both accounts, the
  reason the new one was chosen and the time, never the provider's own message. A wait for an account
  is an Activity row with a "waiting" pill, the reason and the next attempt, and the provider's line
  on the Overview says the same; once the run goes on or ends, the row stays without the pill. A
  renamed account shows its current name and a removed one its recorded name, marked as removed,
  without opening the run again (#926).

  # Simulated only: no CLI starts and no provider is called. The accounts are written into the scratch
  # workspace (features/steps/accounts-v2.steps.js); the finished runs are written as the engine records
  # them, the wait comes from a simulated run (fronts/build/features/steps/run-account.steps.js). The
  # steps check each reason in the Run screen's own words (run.account_reason.*, run.account_wait.*).

  @issue-926
  Scenario: The Overview names the account of each provider and why, and the Activity shows the move between two accounts
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account   | provider | type         | situation |
      | Codex API | codex    | api          | signed in |
      | Personal  | claude   | subscription | signed in |
      | Work      | claude   | subscription | signed in |
    And the demo project has a finished run "acc00926" whose agents ran on these accounts, in order, each move after a usage limit:
      | agent     | account   | chosen because                |
      | developer | Work      | below its switching threshold |
      | developer | Personal  | its quota is not known        |
      | reviewer  | Codex API | within its limits             |
    When I open "Runs" in the sidebar
    And I search the runs for "acc00926"
    And I view the run "acc00926" from the list
    Then the run's overview lists one account per provider:
      | provider | account   | reason                 |
      | Claude   | Personal  | its quota is not known |
      | Codex    | Codex API | within its limits      |
    And the Activity shows that "developer" moved from "Work" to "Personal", with its time and the reason "its quota is not known", never the provider's own message

  # Claude team is past the switching threshold and the reserve is off: no account can be used now, and
  # the simulated run waits. Stopping it ends the wait.
  @issue-926
  Scenario: A wait for an account shows a waiting pill, its reason and its next attempt, and keeps its row once the run ends
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account     | provider | type         | situation                               |
      | Claude team | claude   | subscription | signed in, at 94 percent of its 5 hours |
    When I start a simulated run on the accounts
    Then the simulated run waits for an account
    When I open the simulated run on the Run screen
    Then the Activity shows the wait for "Claude" with the waiting pill, the reason "no account can be used now" and its next attempt
    And the run's overview shows the wait for "Claude" with the waiting pill, the reason "no account can be used now" and its next attempt
    When I stop the run on the Run screen
    Then the Activity shows the wait for "Claude" without the waiting pill, the reason "no account can be used now" and its next attempt

  # Renamed and removed by the service, as from another window: the Run screen stays open.
  @issue-926
  Scenario: An account renamed or removed while the run is open shows its current name, or its recorded name marked as removed
    Given the app is open with Accounts v2 on and these accounts, the last one first in priority:
      | account   | provider | type         | situation |
      | Codex API | codex    | api          | signed in |
      | Personal  | claude   | subscription | signed in |
      | Work      | claude   | subscription | signed in |
    And the demo project has a finished run "ren00926" whose agents ran on these accounts, in order, each move after a usage limit:
      | agent     | account   | chosen because                |
      | developer | Work      | below its switching threshold |
      | developer | Personal  | its quota is not known        |
      | reviewer  | Codex API | within its limits             |
    When I open "Runs" in the sidebar
    And I search the runs for "ren00926"
    And I view the run "ren00926" from the list
    Then the run's overview lists one account per provider:
      | provider | account   | reason                 |
      | Claude   | Personal  | its quota is not known |
      | Codex    | Codex API | within its limits      |
    When another window renames the account "Personal" to "Personal Max"
    And another window removes the account "Codex API"
    Then the run's overview lists one account per provider:
      | provider | account      | reason                 | mark    |
      | Claude   | Personal Max | its quota is not known |         |
      | Codex    | Codex API    | within its limits      | removed |
    And the Activity shows that "developer" moved from "Work" to "Personal Max", with its time and the reason "its quota is not known", never the provider's own message
