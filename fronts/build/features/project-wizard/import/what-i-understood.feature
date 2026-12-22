Feature: New project import › what I understood: every line can be corrected, and the screens go on without AI
  When everything needed is read, "What I understood" says what the import learned in short plain sentences, in two
  blocks, "The project" and "The team", each sentence with its own "Correct", never a raw key nor an English value in
  another language (#720). A correction stays when the person leaves the import and comes back, and the
  recommendation it changes says it comes from the correction, never "What I read". A repository with its own
  workflows offers to accept them right there. Without an AI on the machine, or when the AI's analysis fails, the
  screens go on with what code read and say so plainly: no line waits for the AI.

  # #720: the work branch's question recommends the corrected branch, from the correction
  @screen-project-wizard-import @issue-606 @issue-720
  Scenario: A corrected line keeps the correction after leaving the import and coming back, and the question it changes recommends it from my correction
    Given the app is open
    And a local git repository is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    Then the import's understanding reads, in "English", as plain sentences in two blocks, the project and the team, each with its own Correct
    When I correct the understood line "baseBranch" to "develop"
    Then the understood line "baseBranch" reads "develop", marked as corrected
    When I continue later in the import
    And I open "Projects" in the sidebar
    And I continue the onboarding of the project "sample-repo" from the Projects screen
    Then the new project import is open on its "understood" screen
    And the understood line "baseBranch" reads "develop", marked as corrected
    When I confirm what the import understood
    And I accept the marked answers up to the "work_branch" import question
    Then the import recommends "develop", already marked, from my correction

  # #720: in Portuguese, no raw key ("baseBranch") nor English value ("reviewed", "none") is left in a sentence
  @screen-project-wizard-import @issue-606 @issue-720
  Scenario: A repository with its own workflows offers to accept them in what the import understood, said in the person's language
    Given the app is open
    And a local git repository whose manifest declares its own workflows "shop-feature" and "shop-fix" is ready to import
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    And I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    Then the import's understood workflows line offers to accept the repository's workflows "shop-feature" and "shop-fix"
    And the import's understanding reads, in "Português (Brasil)", as plain sentences in two blocks, the project and the team, each with its own Correct

  @screen-project-wizard-import @issue-606 @issue-607 @issue-720
  Scenario Outline: With <no AI>, the import goes on with what code read, says so plainly, and still recommends and answers
    Given <the app>
    And a local git repository is ready to import
    When I open the new project import
    And I import the local repository by its address
    Then the import shows the fact "people" seen in "git log"
    When I go on to what the import understood
    Then the import says plainly that the AI did not help, and no line waits for it
    When I confirm what the import understood
    And I accept the marked answers up to the "changes" import question
    Then the import recommends "Alone", already marked, and says why
    And the import's Oracle answers the ready question "What is a pull request?" with "a request to merge"

    Examples:
      | no AI                     | the app                                                     |
      | no AI CLI on the machine  | the app is open on a machine with no AI CLI                 |
      | the AI's analysis failing | the app is open where the "ways of working" analysis fails |
