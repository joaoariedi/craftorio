@screen-project-wizard-next-steps
Feature: A fork that fell behind the original says so on Projects and syncs with the original in one click
  A project that is a fork (Fork + PR: origin is my fork, upstream is the original) shows how far it is
  behind the original (and ahead of it), on its Projects card and on its page, with a "Sync with the original"
  button that opens the Start panel on the "Sync fork" workflow for that project. A fork with nothing to bring
  in keeps the button, disabled, with the reason. A project that is not a fork says nothing about syncing.

  # What these scenarios stand on (#197):
  # - The fork project is a second project of the scratch workspace, with no run and no roadmap item (the
  #   demo project "demo-app" has running demo runs, which would block the sync). Its record carries
  #   fork = { url: its fork, upstream: the original } (#738), and its folder is a real git repository whose
  #   remotes `origin` (the fork) and `upstream` (the original) are bare repositories of the scenario. The
  #   original's extra commits are pushed from a second clone: nothing fetches them into the project's
  #   folder, so only the app's own look at `upstream` finds them.
  # - "demo-app" has no fork: it is the project that is not a fork.

  @issue-197
  Scenario: A fork behind the original says by how many commits, a project that is not a fork shows no sync line and no button, and Sync with the original opens the Start panel on Sync fork
    Given the app is open
    And the workspace has a fork project "garden-fork" that is 3 commits behind and 1 commit ahead of the original
    When I open "Projects" in the sidebar
    Then the project "garden-fork" on the Projects screen says it is behind the original by 3 commits and ahead of it by 1 commit
    And the project "demo-app" on the Projects screen says nothing about syncing with an original
    When I open the project "demo-app" from the Projects screen
    Then the project page of "demo-app" is open
    And the project page says nothing about syncing with an original
    When I open "Projects" in the sidebar
    And I choose Sync with the original on the project "garden-fork" in the Projects screen
    Then the Start panel opens on the workflow "Sync fork"

  @issue-197
  Scenario: A fork that is up to date with the original has Sync with the original disabled, with the reason
    Given the app is open
    And the workspace has a fork project "garden-fork" that is up to date with the original
    When I open "Projects" in the sidebar
    And I open the project "garden-fork" from the Projects screen
    Then the project page of "garden-fork" is open
    And the project page's Sync with the original button is disabled with the reason "up to date with the original"
