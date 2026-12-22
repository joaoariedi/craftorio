@screen-run-chat
Feature: Every message of the run chat in one mould, each with its author
  The Activity feed uses one column for messages and an avatar for each speaker.
  The gate above the feed is the only place to answer. The history identifies the
  question and my reply together on the right.

  @issue-201
  Scenario: A Security run's chat shows the gate, the orchestrator's messages and my answer in the same mould
    Given the app is open
    And a simulated Security run of the package "next" that only a major upgrade to "15.5.28" fixes is open
    When I open the run's chat
    Then the run chat asks me a question at the major upgrade gate, waiting for my answer
    And every message of the run chat has its author, its avatar and the same width
    And the orchestrator's messages in the run chat show the orchestrator's console
    When I answer the run chat's question with "take_major"
    Then the run chat's question says it was answered
    And my answer appears as mine in the original question on the right
