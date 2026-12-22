@exploratory @issue-222 @screen-exploratory
Feature: Exploratory battery: the first-run Setup and its variants
  The owner's exploratory battery (docs/agents/testing/exploratory.md, part 1: C1 to C10) walked on a real
  first start: an empty workspace and data folder, so the app opens the Setup. Simulation only; the AI CLIs'
  states come from the E2E hooks (CRAFTORIO_E2E_CLI_READY / _SIGNED_OUT / _MISSING), never from a real sign-in.
  Runs at release and at night only (`npm run test:e2e:exploratory`), never in the default lanes.

  # The ▶ Install confirmation is opened and never confirmed: nothing is installed (C5). C4 (signing in to a
  # CLI) stays manual.
  @C1 @C6 @C10
  Scenario: Two AIs ready: the orchestrator is a choice, Version control lists its tools, Back and Set up again
    Given the app is open on a new workspace of a machine where "Claude Code" and "Codex CLI" are ready
    Then the first-run Setup is open on its "Connect your AIs" step
    And the Setup lists Claude Code, Codex CLI and Grok Build, each with a status
    And the Setup reads "Ready" for "Claude Code"
    And the Setup reads "Ready" for "Codex CLI"
    And the Setup's orchestrator choice is one radio group of Claude Code and Codex CLI
    And the Setup's orchestrator is "Claude Code"
    When I go to the Setup's next step
    Then the first-run Setup is open on its "Version control" step
    And the Setup lists Git, Gitleaks, GitHub CLI and GitLab CLI, each with a status
    And the Setup marks "Git" as required
    And the Setup marks "Gitleaks" as optional
    And the Setup marks "GitHub CLI" as optional
    And the Setup marks "GitLab CLI" as optional
    When I go back a step in the Setup
    Then the first-run Setup is open on its "Connect your AIs" step
    When I go to the Setup's next step
    And I go to the Setup's next step
    Then the new project import is open on its "choose" screen
    When I go back in the import
    And I skip the Setup and confirm
    Then the first-run Setup is not shown
    When I open "Settings" in the sidebar
    And I open the "Agents & CLIs" settings tab
    And I ask to run the setup again
    Then the first-run Setup is open on its "Connect your AIs" step

  @C2
  Scenario: One AI ready: Next is open, the signed-out one cannot be the orchestrator
    Given the app is open on a new workspace of a machine where "Claude Code" is ready and "Codex CLI" is not signed in
    Then the first-run Setup is open on its "Connect your AIs" step
    And the Setup reads "Not signed in" for "Codex CLI"
    And the Setup's "Codex CLI" cannot be chosen as the orchestrator
    And the Setup's orchestrator is "Claude Code"
    And the Setup marks "Claude Code" as required
    And the Setup marks "Codex CLI" as optional
    And the Setup's "Grok Build" card offers no orchestrator choice
    When I go to the Setup's next step
    Then the first-run Setup is open on its "Version control" step

  @C3 @C6
  Scenario: No AI ready: Next is locked and the way on is the simulation
    Given the app is open on a new workspace of a machine with no AI CLI
    Then the first-run Setup is open on its "Connect your AIs" step
    And the Setup's stepper reads "Connect your AIs", "Version control" and "First project"
    And the Setup lists Claude Code, Codex CLI and Grok Build, each with a status
    And the Setup offers no Skip on this step
    And the Setup's Next is locked, saying "Connect at least one AI to go on", and it offers "Continue with simulations only" instead
    When I go to the Setup's next step
    Then the first-run Setup is open on its "Version control" step
    And the Setup marks "Git" as required
    When I go to the Setup's next step
    Then the new project import is open on its "choose" screen
    When I go back in the import
    And I skip the Setup and confirm
    Then the first-run Setup is not shown
    And Home is on its "Overview" tab

  @C5 @C8
  Scenario: A missing tool: ▶ Install asks first and Cancel installs nothing; no Gitleaks still goes on
    Given the app is open on a new workspace of a machine without "Gitleaks" and "GitLab CLI"
    Then the first-run Setup is open on its "Connect your AIs" step
    When I go to the Setup's next step
    Then the first-run Setup is open on its "Version control" step
    And the Setup reads "Not installed" for "Gitleaks"
    And the Setup marks "Gitleaks" as optional
    And the Setup shows how to install "Gitleaks"
    And the Setup reads "Not installed" for "GitLab CLI"
    When I press ▶ Install on the Setup's card of "GitLab CLI"
    Then the confirm dialog asks first, its action button in the action colour
    When I press Cancel in the confirm dialog
    Then the Setup's card of "GitLab CLI" still reads "Not installed"
    When I go to the Setup's next step
    Then the new project import is open on its "choose" screen

  @C7
  Scenario: Git missing: Version control's Next is locked and says why
    Given the app is open on a new workspace of a machine without "Git"
    Then the first-run Setup is open on its "Connect your AIs" step
    When I go to the Setup's next step
    Then the first-run Setup is open on its "Version control" step
    And the Setup reads "Not installed" for "Git"
    And the Setup marks "Git" as required
    And the Setup's Next is locked and says why

  @C9
  Scenario: The Setup in Portuguese leaves no English text behind
    Given the app is open on a new workspace of a machine without "Grok Build" and "GitLab CLI"
    Then the first-run Setup is open on its "Connect your AIs" step
    When I choose "Português (Brasil)" as the Setup's language
    Then the Setup shows none of these English texts:
      | install Grok Build from x.ai |
      | which must be on the PATH    |
    When I go to the Setup's next step
    Then the first-run Setup is open on its "Version control" step
    And the Setup shows none of these English texts:
      | the GitLab CLI                 |
      | distribution's package manager |
      | Installing                     |
