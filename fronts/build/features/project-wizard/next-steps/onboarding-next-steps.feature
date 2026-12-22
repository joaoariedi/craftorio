@screen-project-wizard-next-steps
Feature: After the import: the project page's Next steps card
  The project page reads what the onboarding recorded (seeded projects, no import is driven here): the idea
  step, the screenshots step by kind, the Feature variant's card, and a kind changed in Ways of working.

  @issue-22 @issue-75
  Scenario: The project page reads what the onboarding recorded: the idea step, the screenshots step by kind, the Feature variant's card, and a kind changed in Ways of working
    Given the app is open
    And the workspace has a just-onboarded "backend" project "api-22" with the idea "Export orders as CSV" in its Inbox
    And the workspace has a just-onboarded "frontend" project "web-22" with no idea in its Inbox
    And the workspace has a just-onboarded "backend" project "code-22" whose Feature workflow is "Local merge · code first"
    And the workspace has a just-onboarded "backend" project "kind-75" with no idea in its Inbox
    When I open "Projects" in the sidebar
    And I open the project "api-22" from the Projects screen
    Then the project page shows the Next steps card
    And the Next steps card shows the first idea as captured
    And the Next steps card does not propose investigating screenshots
    When I open "Projects" in the sidebar
    And I open the project "web-22" from the Projects screen
    Then the project page shows the Next steps card
    And the Next steps card still offers "Open Inbox" for the first idea
    And the Next steps card still lists the screenshots step
    When I open "Projects" in the sidebar
    And I open the project "code-22" from the Projects screen
    And I open the "Settings" project tab
    And I open the "Workflows" section of the project settings
    Then the project's Workflows block shows exactly the card "feature"
    And the workflow card "feature" does not say "Tests first"
    When I open "Projects" in the sidebar
    And I open the project "kind-75" from the Projects screen
    Then the project page shows the Next steps card
    And the Next steps card has no screenshots step
    When I open the Ways of working interview
    And I start the interview's analysis
    And I change the project's kind to "Frontend" in the interview's profile
    Then the toast says "Saved the project's run defaults"
    When I close the interview
    And I open the "Summary" project tab
    Then the Next steps card still lists the screenshots step
