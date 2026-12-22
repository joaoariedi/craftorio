@screen-product-owner
Feature: Backlog Product Owner
  The Product Owner's drawer (Backlog › Product Owner) on the demo project, answered by the
  simulated Product Owner (no model call). The simulated answer comes fast, so the steps watch the
  drawer while it works and check what it showed then.

  # journey (#220): a suggested question, then a typed one, each watched in the Product Owner's drawer
  @issue-234
  Scenario: A suggested question and a typed question each lock the pills and Ask until the answer, the typed question in view at once and the text field free
    Given the app is open
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    And I watch the Product Owner's drawer
    And I click the suggested question "Build a roadmap"
    Then the Product Owner answers
    And the suggested questions, "Register an issue" and Ask were disabled while the Product Owner worked
    And the text field stayed enabled while the Product Owner worked
    And the working line reading the "open issues" with its timer showed while the Product Owner worked
    And the suggested questions, "Register an issue" and Ask are enabled again
    And the working line is gone
    When I watch the Product Owner's drawer
    And I ask the Product Owner "Which issues should go first?"
    Then the Product Owner answers
    And my question "Which issues should go first?" was in view in the conversation as soon as I asked
    And the suggested questions, "Register an issue" and Ask were disabled while the Product Owner worked
    And the suggested questions, "Register an issue" and Ask are enabled again

  # The simulated plan answer proposes to split the demo's big issue #15 (a long title, 12 tasks whose
  # text has `code` spans): its split card is the one checked
  @issue-242
  Scenario Outline: A split proposal fits in the Product Owner's drawer in a <window> window
    Given the app is open in a <size> window
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    And I click the suggested question "Build a roadmap"
    Then the Product Owner answers
    And the Product Owner proposes to split "Run safety: one app per workspace"
    And the split card of "Run safety: one app per workspace" fits within the drawer
    And the conversation does not scroll sideways
    And the task lines of the split card of "Run safety: one app per workspace" show no Markdown marks
    And the split card of "Run safety: one app per workspace" shows "Split" and "Edit…" inside it

    Examples:
      | window  | size     |
      | default | 1400x900 |
      | narrow  | 900x800  |

  # #609: the simulated plan answer proposes to split #15, to place #9 in the epic "Run reports" and to
  # create the epic "Ui" (#16, #10). Only the clicked proposal's button works (busy, disabled) while
  # its request is in flight; the other proposals stay clickable. The requests are held so they stay
  # in flight while the scenario checks.
  # not merged with its neighbour (#220): each leaves one proposal working and checks that the other is
  # still clickable, which fails once both are clicked.
  @issue-609
  Scenario: Placing issues in an epic leaves the other proposals clickable
    Given the app is open
    And applying the Product Owner's proposals takes a while
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    And I click the suggested question "Build a roadmap"
    Then the Product Owner answers
    And the Product Owner proposes to split "Run safety: one app per workspace"
    When I click "Place in epic" on the Product Owner's proposal for the epic "Run reports"
    Then "Place in epic" on the proposal for the epic "Run reports" shows it is working and cannot be clicked again
    And "Create epic" on the proposal for the new epic "Ui" can still be clicked
    And "Split" on the split card of "Run safety: one app per workspace" can still be clicked

  @issue-609
  Scenario: Splitting an issue leaves the epic proposals clickable
    Given the app is open
    And applying the Product Owner's proposals takes a while
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    And I click the suggested question "Build a roadmap"
    Then the Product Owner answers
    And the Product Owner proposes to split "Run safety: one app per workspace"
    When I click "Split" on the split card of "Run safety: one app per workspace"
    Then "Split" on the split card of "Run safety: one app per workspace" shows it is working and cannot be clicked again
    And "Place in epic" on the proposal for the epic "Run reports" can still be clicked
    And "Create epic" on the proposal for the new epic "Ui" can still be clicked

  @issue-609
  Scenario: While the Product Owner answers, its earlier proposals cannot be applied
    Given the app is open
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    And I click the suggested question "Build a roadmap"
    Then the Product Owner answers
    And the Product Owner proposes to split "Run safety: one app per workspace"
    Given the Product Owner's next answer takes a while
    When I ask the Product Owner "Which issues should go first?"
    Then every split and epic button of the Product Owner's answer is disabled while it answers

  # #670: a signed-off spec's mockups (its images) reach the issues. Asked for the spec's epic and phase
  # issues (#376 removed the spec's "Create epic and phase issues" button: the plan's sign-off files the
  # issues, and a spec's proposal is asked in the Backlog's drawer), the Product Owner proposes one issue
  # per phase of the spec and first shows which issue covers each mockup; a mockup in scope with no issue blocks the proposal, a mockup of a
  # later phase is listed as such. The spec's mockups and the phases naming them are seeded.
  # journey (#220): the mockup of a later phase (mock-5.jpg) is here, where nothing else blocks the
  # proposal, so it proves a later phase blocks nothing (was "Mockups of a later phase are listed as later
  # phases and do not block the proposal")
  @issue-670 @issue-376
  Scenario: Every mockup of the spec is covered by an issue, a later phase is listed as later, and the proposal can go to the roadmap
    Given the app is open
    And the demo project's repository has the item "Export runs as CSV" with a signed-off spec and these mockups
      | mockup     | phase   |
      | mock-1.jpg | Phase 1 |
      | mock-2.jpg | Phase 1 |
      | mock-3.jpg | Phase 2 |
      | mock-5.jpg | Later   |
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    And I ask the Product Owner for the epic and phase issues of the spec of "Export runs as CSV"
    Then the Product Owner's proposal shows the mockup coverage
      | mockup     | issue   |
      | mock-1.jpg | Phase 1 |
      | mock-2.jpg | Phase 1 |
      | mock-3.jpg | Phase 2 |
    And the proposal lists "mock-5.jpg" as a later phase
    And the proposal says no mockup is missing an issue
    And the proposal can be added to the roadmap

  # journey (#220): one spec with a mockup in scope that no issue covers and one of a later phase; the
  # later one is listed as such, the uncovered one blocks the proposal
  @issue-670 @issue-376
  Scenario: A mockup in scope with no issue blocks the proposal, a mockup of a later phase is listed as later
    Given the app is open
    And the demo project's repository has the item "Import runs from CSV" with a signed-off spec and these mockups
      | mockup     | phase   |
      | mock-1.jpg | Phase 1 |
      | mock-2.jpg | Phase 1 |
      | mock-3.jpg | Phase 2 |
      | mock-4.jpg |         |
      | mock-5.jpg | Later   |
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    And I ask the Product Owner for the epic and phase issues of the spec of "Import runs from CSV"
    Then the Product Owner's proposal shows the mockup coverage
      | mockup     | issue   |
      | mock-1.jpg | Phase 1 |
      | mock-2.jpg | Phase 1 |
      | mock-3.jpg | Phase 2 |
    And the proposal lists "mock-5.jpg" as a later phase
    And the proposal says "mock-4.jpg has no issue"
    And the proposal cannot be added to the roadmap

  # #785: the Product Owner deduces each recommendation. The drawer asks nothing up front (three
  # suggestions, the others behind "+ options"; no Plan / Register toggle, no options block: #235's and
  # #431's scenarios went with them); a recommendation shows its workflow and inputs as grouped decisions,
  # each with where its value comes from, and "Edit" changes them before "Add to roadmap". An item keeps
  # only the inputs chosen, so the project's configuration reaches the run. #220: the scenarios run in
  # English; the pt-BR texts they checked (#83/#95: "Testes E2E", "Desligado", "Escrever", "Código
  # primeiro", "do projeto"; #785's translated suggestions) are checked by
  # apps/desktop/test/i18n-ptbr-220.test.js. The project is the issue's: kind backend, variant
  # fork-code, a Cargo.toml (test command "cargo test"), one open issue, so the simulated plan has one
  # recommendation.
  # not merged with the edited-recommendation scenario (#220): both add the one recommendation to the
  # roadmap, one unchanged and one after Edit.
  @issue-785 @issue-806 @issue-95
  Scenario: A backend fork project's plan goes to the roadmap with the project's values, marked "from the project"
    Given the app is open
    And the workspace has a backend fork project "ai-memory" whose backlog has the open issue "Expose the cache metrics"
    When I open "Backlog" in the sidebar
    And I choose the project "ai-memory" beside the menu
    And I open the Product Owner
    And I click the suggested question "Analyze the backlog and propose runs"
    Then the Product Owner answers
    When I put the recommendation on the roadmap with "Add to roadmap"
    And I close the Product Owner
    And I open the Roadmap
    And I edit the inputs of the roadmap item "Expose the cache metrics"
    Then the item editor shows "Fork + PR" for "Mode", marked "from the project"
    And the item editor shows "Off" for "E2E tests", marked "from the project"
    And the item editor shows "Code first" for "Test order", marked "from the project"
    And the item editor shows "Off" for "Screenshots", marked "from the project"
    And the item editor shows "cargo test" for "Test command", marked "from the project"

  @issue-785
  Scenario: The drawer offers three suggestions and "+ options", with no toggle and no options before the answer
    Given the app is open
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    Then the Product Owner suggests only "Analyze the backlog and propose runs", "Build a roadmap" and "Register an issue"
    And the Product Owner offers more suggestions behind "+ options"
    And the Product Owner's drawer has no toggle between planning and registering an issue
    And the Product Owner's drawer shows no options before its answer
    When I open the Product Owner's other suggestions
    Then the Product Owner also suggests
      | suggestion                              |
      | What should not run together?           |
      | Which issues are too big or unclear?    |
      | Which issues are too big to run as one? |
      | Organize the open issues into epics     |

  # #277: the issue has no type label, so the Product Owner proposes one (feat, as its workflow is Feature)
  # with the reason, beside its other estimates
  @issue-785 @issue-806 @issue-95 @issue-277
  Scenario: A recommendation shows its decisions grouped, and Edit changes E2E tests before it goes on the roadmap, saving only that value
    Given the app is open
    And the workspace has a backend fork project "ai-memory" whose backlog has the open issue "Expose the cache metrics"
    When I open "Backlog" in the sidebar
    And I choose the project "ai-memory" beside the menu
    And I open the Product Owner
    And I click the suggested question "Analyze the backlog and propose runs"
    Then the Product Owner answers
    And the recommendation names the workflow "Feature"
    And the Product Owner proposes the type "feat", with its reason
    And the recommendation shows these decisions, with no input chips
      | group       | decision        | value     | source            |
      | How it runs | Mode            | Fork + PR | from the project  |
      | Tests       | E2E tests       | Off       | from the project  |
      | Tests       | Screenshots     | Off       | from the project  |
      | Agents      | Developer model | Opus 5.5  | from the workflow |
    And the recommendation does not show the decision "Test command"
    When I open "More" on the recommendation
    Then the recommendation's decision "Test command" shows "cargo test", marked "from the project"
    When I open "Edit" on the recommendation
    Then "Off" is selected for "E2E tests"
    When I pick "Write" for "E2E tests"
    And I put the recommendation on the roadmap with "Add to roadmap"
    And I close the Product Owner
    And I open the Roadmap
    And I edit the inputs of the roadmap item "Expose the cache metrics"
    Then the item editor shows "Write" for "E2E tests", marked "on this item"
    And the item editor shows "Fork + PR" for "Mode", marked "from the project"
    And the item editor shows "Off" for "Screenshots", marked "from the project"

  # #162: an issue with no complexity label counts as the Product Owner's own estimate from its content (a
  # title-only issue is small), never as 3 each; size warnings are in the interface language and are warnings
  # (a note), never a block. The simulated plan groups issues sharing a label ("ui") up to the strategy's cap
  # (the default strategy's: 6), so three small "ui" issues make one run. An issue labelled
  # complexity:8 alone is over that cap: it can still go to the roadmap, with "Add to roadmap anyway". The
  # warning's pt-BR text ("Complexidade 8: acima de 6") is checked by apps/desktop/test/i18n-ptbr-220.test.js.
  @issue-162
  Scenario: Three small unlabeled issues make one run with no size warning, and it goes to the roadmap
    Given the app is open
    And the workspace has a second project "recipes" whose backlog has the open issue "Change the Save button text"
    And the backlog of "recipes" has the issues:
      | title                       | state | labels |
      | Change the Save button text | open  | ui     |
      | Fix the footer alignment    | open  | ui     |
      | Show the loading icon       | open  | ui     |
    When I open "Backlog" in the sidebar
    And I choose the project "recipes" beside the menu
    And I open the Product Owner
    And I click the suggested question "Analyze the backlog and propose runs"
    Then the Product Owner answers
    And the Product Owner recommends one run holding "Change the Save button text", "Fix the footer alignment" and "Show the loading icon"
    And the recommendation shows no size warning
    And the recommendation's "Add to roadmap" button is enabled and does not look disabled
    When I put the recommendation on the roadmap with "Add to roadmap"
    Then the roadmap of "recipes" plans the issue "Change the Save button text"
    And the roadmap of "recipes" plans the issue "Fix the footer alignment"
    And the roadmap of "recipes" plans the issue "Show the loading icon"

  @issue-162
  Scenario: A run over the strategy's cap shows a warning and still goes to the roadmap "anyway"
    Given the app is open
    And the workspace has a second project "recipes" whose backlog has the open issue "Rewrite the recipe search"
    And the backlog of "recipes" has the issues:
      | title                     | state | labels       |
      | Rewrite the recipe search | open  | complexity:8 |
    When I open "Backlog" in the sidebar
    And I choose the project "recipes" beside the menu
    And I open the Product Owner
    And I click the suggested question "Analyze the backlog and propose runs"
    Then the Product Owner answers
    And the recommendation's warning says "Complexity 8: over 6"
    And the recommendation's "Add to roadmap anyway" button is enabled and does not look disabled
    When I put the recommendation on the roadmap with "Add to roadmap anyway"
    Then the roadmap of "recipes" plans the issue "Rewrite the recipe search"

  # #26: the question box belongs to the project's conversation. Text typed in the demo project's box
  # and not sent is not shown in another project's box, so it is never glued in front of that
  # project's question; after a failed turn the text stays in the same project's box. The second
  # project is added to the demo workspace with its own synced backlog; the Product Owner moves to it
  # when the header's project changes. The question is typed (not filled), as a person types it.
  # journey (#220): text left unsent in demo-app is not in billing-service's box, and its question carries only its text
  # #885: the model that writes issues is the project's own too: set in demo-app, billing-service stays on the default
  @issue-26 @issue-885
  Scenario: Text left unsent in one project's question box is not in another project's box, a question asked there carries only that project's text, and each project keeps its own issue writing model
    Given the app is open
    And the workspace has a second project "billing-service" whose backlog has the open issue "Refund a failed payment"
    When I open "Backlog" in the sidebar
    And I choose the project "demo-app" beside the menu
    And I open the Product Owner
    Then the Product Owner's settings show the issue writing model "Opus 5.5", with an approximate cost per issue beside each model
    When I set the issue writing model to "Fable 5.2" in the Product Owner's settings
    And I type "Página inicial com o ingrediente" in the Product Owner's question box
    And I close the Product Owner
    And I choose the project "billing-service" beside the menu
    And I open the Product Owner
    Then the Product Owner's question box holds ""
    And the Product Owner's settings show the issue writing model "Opus 5.5", with an approximate cost per issue beside each model
    When I type "Mostrar o feedback do reembolso" in the Product Owner's question box
    And I send my question to the Product Owner
    Then the Product Owner answers
    And my last question to the Product Owner reads exactly "Mostrar o feedback do reembolso"
    And no question to the Product Owner mentions "Página inicial"
    When I close the Product Owner
    And I choose the project "demo-app" beside the menu
    And I open the Product Owner
    Then the Product Owner's settings show the issue writing model "Fable 5.2", with an approximate cost per issue beside each model

  @issue-26
  Scenario: After a failed turn the question stays in the same project's box
    Given the app is open
    And the Product Owner's answers fail
    When I open "Backlog" in the sidebar
    And I open the Product Owner
    And I type "Which issues should go first?" in the Product Owner's question box
    And I send my question to the Product Owner
    Then the Product Owner says its answer failed
    And the Product Owner's question box holds "Which issues should go first?"
