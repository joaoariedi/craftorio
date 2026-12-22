@screen-settings-agents
Feature: Settings › Agents & CLIs manages the CLIs, outside the first-run Setup
  The CLIs (Claude Code, Codex CLI, Grok Build, GitHub CLI, GitLab CLI, Git) are managed from
  Settings › Agents & CLIs, an engine setting: each row shows its status, version and account with
  Install / Sign in, in a page or drawer that closes, with no setup stepper. The project wizard's
  "CLI missing" warning opens that section with the missing CLI highlighted, and closing it returns
  to the wizard at the same step. Install runs on the engine's machine (the simulated one in E2E),
  its output live in a console panel, and the row is checked again when it ends. The first-run Setup
  opens by itself only on a new workspace.

  # Assumes the simulated machine's install of a CLI the hook made missing writes its output to the
  # console panel, never installs anything, and leaves that CLI installed (not signed in: GLAB_CONFIG_DIR
  # is empty) for the re-check that follows, so the row no longer reads "Not installed". The GitLab CLI
  # is never ready in E2E (HOME is the scenario's scratch folder), so its row offers Install or Sign in.
  @issue-740
  Scenario: Agents & CLIs lists the CLIs with no setup stepper, and Install shows its output and checks the row again
    Given the app is open on a machine without the "GitLab CLI"
    When I open "Settings" in the sidebar
    And I open the "Agents & CLIs" settings tab
    Then Agents & CLIs lists Claude Code, Codex CLI, Grok Build, GitHub CLI, GitLab CLI and Git, each with a status
    And the "GitLab CLI" row of Agents & CLIs offers Install or Sign in
    And Agents & CLIs has a close button
    And Agents & CLIs shows no setup stepper and no Next or Skip
    And the "GitLab CLI" row of Agents & CLIs reads "Not installed"
    When I install "GitLab CLI" from Agents & CLIs
    Then the CLI console shows the install of "GitLab CLI" and that it ended
    And the "GitLab CLI" row of Agents & CLIs is checked again and no longer reads "Not installed"
