@screen-product-owner
Feature: Prioritized findings wait for the Product Owner, who plans them into the roadmap
  "Create issue and prioritize" on the Quality and Security tabs files the issue and puts it in
  "prioritized, waiting for the Product Owner" instead of a roadmap stage of its own. The tab and the
  Roadmap show how many issues wait. "Plan with the Product Owner (n)" shows its cost estimate before the
  turn, then sends the waiting issues with the roadmap to the Product Owner, whose plan (items, stages,
  workflows: Refactor for quality findings, Security for security findings) shows for the owner to apply.
  A Settings option keeps the old fixed rule (not covered here).

  # What these scenarios stand on (#161):
  # - The seeded git project "billing-service" and its saved report (findings "Billing module changes in every
  #   commit", high, and "Rates are bare constants", medium), its synced backlog and its roadmap are
  #   architecture.steps.js's; the Security tab's demo findings (Run all: minimist 1.2.5, …) security.steps.js's.
  # - Default setting: the new behaviour (the waiting queue), not the fixed rule.
  # - The workspace is simulated: the Product Owner's turn is a simulated answer, never a real model. The
  #   estimate reads "≈ … tokens" (#143's default), "≈ US$ …" or "no estimate yet" (no real run behind it).
  # - Assumed: the Product Owner's plan shows in its drawer as #160's reorganization proposal does (roadmap after,
  #   one po-reorganize-item per item, an "Apply" button).

  # not merged with the next scenario (#220): this one prioritizes two findings and checks (2) waiting,
  # the next needs exactly one prioritized and plans it.
  @issue-161
  Scenario: Prioritized Quality findings are filed and wait for the Product Owner, counted on the tab and on the plan button
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js"
    And the backlog of "billing-service" has the open issue "Round the export totals" whose body cites "tools/export.py"
    And the roadmap of "billing-service" has the planned stage "Billing fixes" with the items "Change the discount rule" and "Round the export totals"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    And I click "Create issue and prioritize" on the Health finding "Billing module changes in every commit"
    And I click "Create issue and prioritize" on the Health finding "Rates are bare constants"
    Then the Health finding "Billing module changes in every commit" shows the link to its issue instead of its buttons
    And the Health finding "Billing module changes in every commit" says it is waiting for the Product Owner
    And the Health finding "Rates are bare constants" says it is waiting for the Product Owner
    And the roadmap of "billing-service" does not plan the issue of "Billing module changes in every commit"
    And the "Quality" project tab shows 2 issues waiting for the Product Owner
    And the "Quality" project tab offers "Plan with the Product Owner (2)"

  @issue-161
  Scenario: Planning with the Product Owner shows its cost estimate before the turn, then a plan on the Refactor workflow to apply
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js"
    And the backlog of "billing-service" has the open issue "Round the export totals" whose body cites "tools/export.py"
    And the roadmap of "billing-service" has the planned stage "Billing fixes" with the items "Change the discount rule" and "Round the export totals"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    And I click "Create issue and prioritize" on the Health finding "Billing module changes in every commit"
    Then the "Quality" project tab offers "Plan with the Product Owner (1)"
    And planning with the Product Owner shows its cost estimate or says there is none yet, before the turn
    When I click "Plan with the Product Owner (1)" on the "Quality" project tab
    Then the Product Owner answers
    And the Product Owner's plan puts "Billing module changes in every commit" in a roadmap stage on the workflow "Refactor", with "Apply"

  @issue-161
  Scenario: A prioritized Security finding waits for the Product Owner, counted on the Security tab and on the Roadmap
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and no architecture report
    And the project "billing-service" has a package-lock.json
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Security" project tab
    And I run all the security tools
    And I create and prioritize an issue for the finding "minimist 1.2.5"
    Then the "Security" project tab shows 1 issue waiting for the Product Owner
    And the "Security" project tab offers "Plan with the Product Owner (1)"
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Roadmap
    Then the Roadmap shows 1 issue waiting for the Product Owner
