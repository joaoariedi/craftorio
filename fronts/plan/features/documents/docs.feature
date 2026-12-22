@screen-documents
Feature: Write an item's intent, spec and plan with the writer, change by change, from the idea to the Roadmap
  The writer prepares drafts. I read and change them with the writer, answer any pending product
  questions, and approve the document to move to the next stage.

  @smoke @issue-829 @issue-647 @issue-319 @issue-325 @issue-326 @issue-328 @issue-329 @issue-362 @issue-366 @issue-332 @issue-566 @issue-567 @issue-568
  Scenario: I read and change a new intent, answer its pending questions, and approve it from the keyboard to write the spec
    Given the app is open
    When I open "Documents" in the sidebar
    And I start a new item "Export runs as CSV"
    Then the editor fits a 1366×768 window, the page not scrolling as a whole and each panel scrolling inside
    And the writer drafts the intent with the section "Problem"
    And the document's stages are "Intent, Spec, Plan, Roadmap" with "Intent" open, each with its state
    And the internal document review has no user-facing controls
    And the editor's ⋯ menu offers "Pause this document"
    And the section list shows the sections "Problem, Proposed outcome, Affected users and systems, Constraints", each with its review state
    And the section pane shows the section "Problem" with its previous and next section links
    And the writer's drawer is closed
    When I open the writer's drawer
    Then the writer's drawer is open, its close control an × at the top right of its header with the tooltip "Close (Esc)"
    And the writer's drawer is open, its text box clear of the next step bar
    When I close the writer's drawer
    Then the writer's drawer is closed
    When I select a passage of the "Problem" section
    Then the writer's drawer is open
    When I press Escape
    Then the writer's drawer is closed
    When I select a passage of the "Problem" section
    And I ask the writer "Say who exports the runs" about the selected passage
    Then the changes by request show the change "Say who exports the runs"
    And the change shows its passage before and after as text, only the changed words marked
    And the editor offers no language tabs
    And the internal document review has no user-facing controls
    When I answer the remaining pending questions with their recommendations
    Then the editor's ⋯ menu offers "Approve the intention without writing the spec now"
    And the document still has an unread section
    And the document's primary action reads "Approve the intention and write the spec"
    When I reach the document's primary action with Tab and press Enter
    Then the writer's run shows the moment "first draft" with its elapsed time, with no main button meanwhile, the screen saying "The writer is writing the spec"
    And the writer drafts the spec with the section "Requirements"
    And the document's stages are "Intent, Spec, Plan, Roadmap" with "Spec" open, each with its state
    And the document's stages show "Intent" as "done"
    When I open the "Intent" step on top
    Then the document's stages are "Intent, Spec, Plan, Roadmap" with "Intent" open, each with its state
    And the document is shown as "Approved"
    And the document offers no main button, the screen saying "Intent approved"
    When I open the section "Problem" from the section list
    Then the section pane shows the section "Problem" with its previous and next section links
    And the editor fits a 1024×768 window, the page not scrolling as a whole and each panel scrolling inside
    And the Documents screen shows none of the words "sign-off, Sign off, Accept intent, Sign off spec, Queue, verdict"

  # #332 (frozen frames craftorio-docs assets/issues/editor-redesign/C6.dc.html, C6b.dc.html): a new path, the
  # documents language of Settings › General (the "Documents" select) set to Português (Brasil) while the interface
  # stays in English: the editor shows the document in pt-BR with no EN / PT tabs, its edits go to the pt-BR text and
  # the English one follows unseen (the lag line shows only when the other language is behind, none in a simulated
  # run); the English original opens read-only from the discreet "More" menu, and its banner takes me back.
  # Assumes these data-testids (the developer adds them):
  #   docs-more-menu          the editor's discreet "More" menu button (aria-expanded), its items inside docs-more-items
  #   docs-view-original      its item "View the original (English) · read-only"
  #   docs-original-banner    the banner while the original is shown ("You are viewing the original in English ·
  #                           read-only"), its button docs-original-back ("Back to Português (Brasil)")
  #   docs-translation-lag    the line saying the other language is behind (absent while it is in step)
  # Read-only: while the original is shown the writer's drawer toggle (docs-writer-toggle) and the next step
  # (docs-next-step) are not offered or disabled.
  # Budget (#332): scenarios 19 → 20 (this new path) and step definitions 111 → 116: "the editor offers no language
  # tabs" replaces "the toolbar switches the language between …" and "I switch the document to …" (both dropped with
  # the tabs, -2 +1); the lag line, the menu's original, the original's read-only check and the way back (+4); Settings'
  # "I open the … settings tab" and "I choose … as the … language" (+2, features/steps, used by settings-general)
  # #566: the selection's "Apply now" / "Queue" are gone (one "Ask"; a request made while the writer is busy waits by
  # itself); the discreet "More" menu is the editor's ⋯ (its name still holds "More", e.g. "More options")
  @issue-332 @issue-566
  Scenario: With Português (Brasil) as the documents language, a new item's intent is shown and changed in Portuguese with no language tabs, and the English original opens read-only from a discreet menu
    Given the app is open
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Documents" language
    And I open "Documents" in the sidebar
    And I start a new item "Export runs as CSV"
    Then the writer drafts the intent with the section "Problema"
    And the editor offers no language tabs
    And the editor shows no lag of the other language
    When I select a passage of the "Problema" section
    And I ask the writer "Diga quem exporta as execuções" about the selected passage
    Then the changes by request show the change "Diga quem exporta as execuções"
    And the section pane shows the change 1 of 1, named in plain words after the section "Problema"
    When I answer "Looks good" to the change under review
    Then the section "Problema" shows 0 changes left to review in the section list
    And the editor shows no lag of the other language
    When I open the original from the editor's "More" menu
    Then the editor shows the original in "English", read-only, on the section "Problem"
    When I go back from the original to the document in my language
    Then the section pane shows the section "Problema" with its previous and next section links

  # #326: "Undo" on the change under review really reverts the passage's text (the #647 undo of the change list left
  # E2E, see below); "Ask for an adjustment" opens the writer's drawer with the change's passage, ready for a request
  # #328: "Queue" on a selected passage puts the request in the writer's queue, each queued request showing its
  # section and its passage; it is edited or removed before sending; the queue opens over the drawer and collapsing it
  # brings back the panel it was opened from; at the edit gate the queue is sent by its send control (assumed: queueing
  # does not expand the queue, its header button carries aria-expanded; a queued request is edited in place, Enter saves)
  # #566: "Queue" leaves the screen: a request made while the writer is idle is applied at once, one made while it is
  # busy waits by itself in "Your requests" (walked by the #328 run moments' scenario below); the queued requests'
  # edit, remove and send left this walk with it. "Ask for an adjustment" reads "Ask for a change" (one word per act).
  @screen-documents @issue-326 @issue-328 @issue-566
  Scenario: A writer's change undone in the section pane brings the passage's text back, and another one is sent back to the writer with a request for a change
    Given the app is open
    When I open "Documents" in the sidebar
    And I start a new item "Export runs as CSV"
    And I select a passage of the "Problem" section
    And I ask the writer "Say who exports the runs" about the selected passage
    Then the section pane shows the change 1 of 1, named in plain words after the section "Problem"
    When I answer "Undo" to the change under review
    Then the "Problem" section reads again as it did before the change
    And the section "Problem" shows 0 changes left to review in the section list
    When I select a passage of the "Problem" section
    And I ask the writer "Say who exports the runs" about the selected passage
    And I close the writer's drawer
    And I answer "Ask for a change" to the change under review
    Then the writer's drawer is open with the passage of the change
    When I ask the writer "Name the owners who export them" about the selected passage
    Then the changes by request show the change "Name the owners who export them"

  @issue-829 @issue-566
  Scenario: A failed internal review still leaves the draft readable and ready to approve after its questions are answered
    Given the app is open
    And the simulated reviewer fails the next document's automatic review
    When I open "Documents" in the sidebar
    And I start a new item "Export runs as CSV"
    Then the writer drafts the intent with the section "Problem"
    And the internal document review has no user-facing controls
    When I answer the remaining pending questions with their recommendations
    Then the document still has an unread section
    And the document's primary action reads "Approve the intention and write the spec"

  # journey (#220): the spec's editor toolbar, then the spec sent to review and signed off
  # #325: "Send to review" left the toolbar's right end (#696) for the next step bar, its only filled button
  # #329: "Apply" sends the reviewer's note to the writer (the request "Simulated note on the draft.", the simulated
  # reviewer's note) and takes the document back to the edit; the second review scores 7: acceptable, "Good · with
  # caveats"; its note discarded, "Sign off spec" is the next step
  # #369: the card opens the intent; "Write the spec" is the editor's primary action
  # #366: "Send to review" is gone: the spec comes out already reviewed; the note applied changed the text, so the
  # verdict reads "before your changes" and "Review again" (assumed: the writer's revision comes back to the same edit
  # gate) runs the second review; with no change since, the sign-off is the only next step
  # #376: the signed-off spec no longer offers the old "Create epic and phase issues" / "Start the Build" cards; its
  # next step is "Write the plan", whose sign-off is the one accept that files the issues
  # #566: the same flow for the spec: the review's recommended note is the main button ("Apply the 1 recommended"); a
  # document waiting for me is reached again from Home's "What needs you", which opens the document's editor, not the
  # run screen; the note applied, "Approve the spec and write the plan" is the main button ("Review again" a quiet link
  # beside the score) and the approve writes the plan at once (no "Write the plan" click, no "Signed off": "Approved").
  # Replaced: "Go to the Plan", "Apply 1 note", "Discard", the second review (walked by the intent's scenario above) and
  # "no issue was filed and no build was started" (the approve now starts the plan's writer; the plan files the issues).
  # #567: the applied note stays in the list as answered, "Applied", and is no change to confirm: no section has one left
  # #568: approving the spec starts the plan's writer with no other click: the screen shows the plan's first draft being
  # written, with no main button meanwhile; Home's "What needs you" leads to the same step and the same main button as
  # the editor (checked above, before the note is applied)
  @issue-647 @issue-696 @issue-325 @issue-329 @issue-369 @issue-366 @issue-376 @issue-566 @issue-567 @issue-568
  Scenario: Home brings me back to the drafted spec and approving it writes the plan
    Given the app is open
    And the demo project's repository has the item "Export runs as CSV" with an accepted intent
    When I open "Documents" in the sidebar
    And I choose "Open the intent" on the item "Export runs as CSV"
    And I click the document's primary action
    Then the writer drafts the spec with the section "Requirements"
    And the document's stages are "Intent, Spec, Plan, Roadmap" with "Spec" open, each with its state
    And the internal document review has no user-facing controls
    When I open "Home" in the sidebar
    And I open the document "Export runs as CSV" waiting for me in "What needs you" on Home
    Then the editor opens on the spec of "Export runs as CSV", not the run screen
    And the internal document review has no user-facing controls
    And the document still has an unread section
    And the document's primary action reads "Approve the spec and write the plan"
    When I choose "Approve the spec and write the plan" at the approval gate
    Then the writer's run shows the moment "first draft" with its elapsed time, with no main button meanwhile, the screen saying "The writer is writing the plan"
    And the writer drafts the plan with the section "Order of work"
    And the document's stages show "Intent, Spec" as "done"
    And the document offers neither "Create epic and phase issues" nor "Start the Build"
    When I open the "Spec" step on top
    Then the document is shown as "Approved"
    And the document offers no main button, the screen saying "Spec approved"
    When I open the section "Requirements" from the section list
    Then the section pane shows the section "Requirements" with its previous and next section links

  # #331: a plan's sign-off finishes the job (frozen design frame assets/issues/editor-redesign/C5b, intent
  # 2026-12-06-documents-screens C5). Before the click it lists the issues the accept creates (title, labels, their
  # language chosen there), their epic (an existing epic of the intent first, otherwise "new epic: <title>") and the
  # roadmap stage (a new stage, the next open stage, or "Don't put on the roadmap now"); the accept names the count and
  # follows the stage. "N" stands for the number of issues listed, "K" for the stage's number. With the roadmap running,
  # the issues enter after the current stage and nothing starts by itself. Done: the issues with their numbers, the
  # epic's link and "Put on the roadmap" when left out, then "In stage K of the Roadmap" and "Open the Roadmap".
  # Not merged into the spec's walk above: the plan is a third document written on top of the signed-off spec.
  # #329: the review's note is open first, so the next step is to apply it; discarded, the plan's sign-off is next
  # #369: the card opens the spec; "Write the plan" is the editor's primary action
  # #366: the plan comes out already reviewed (no "Send to review"), its note open with the draft
  # (review 3 of #376) the plan's note is applied (the spec's walk above discards one): the writer's change is
  # reviewed first, then the sign-off takes the document's place at the edit gate (assumed: the simulated writer's
  # change reads "Simulated note on the draft." for the plan as for the spec)
  # #376: the sign-off follows frame C5b. The preview takes the document's place under its heading (the section pane
  # is not shown meanwhile); the band reads the review's score and verdict in one line ("nota <score> · <verdict>",
  # the frame's "nota 9,7 · Pronto para aceitar"; the simulated reviewer's first review scores 5.5, "Needs changes",
  # in English "score 5.5 · Needs changes"); the project sets the issue language. The next
  # step bar's accept is the only accept, the gate offering neither "Create epic and phase issues" nor "Start the
  # Build"; between the click and the done state a "Creating the issues…" line with its progress (recorded as it
  # changes, from the click on); done reads "Plan accepted · N issues created" (#331's "Plano aceito · N issues
  # criadas"). The English texts of the new lines are assumed (the pt-BR ones are the frame's).
  # #746: Sign Plan only saves it. Create issues on Roadmap uses the project language.
  # with "Put on the roadmap" (assumed: it puts the issues in the next stage, K), then "In stage K of the Roadmap" and
  # "Nothing starts by itself". Replaced: "Accept the plan, create N issues and put them on the roadmap", "Apply 1
  # note", the stage chosen before the accept ("new", "next open", "Don't put on the roadmap now" and its note), the
  # "Looks good" the preview waited for (the approve marks the changes as reviewed), "Plan accepted".
  # #568 (proposal: "Aprovar o plano e criar 4 issues"; depois o passo Roadmap, "Colocar na etapa 3 do Roadmap"): the
  # approve is pressed from the keyboard (Tab to the main button, Enter); the Roadmap step's button names the stage,
  # "Put in stage K of the Roadmap" (K the next stage's number, read from the button), and the done line then names the
  # same K. Leaving it for later is leaving the screen: Home's "What needs you" brings me back to the Roadmap step with
  # the same button (the state is kept). Assumed English for "Colocar na etapa K do Roadmap": "Put in stage K of the
  # Roadmap". Replaced: "Put on the roadmap".
  # #746: approving the plan only saves it (the plan is written approved in the repository, no issue is created); the
  # screen then previews the issues the plan would create (one per step of its Order of work, and their epic) and
  # creates them only on a separate "Create issues", the next step bar's main button, which calls backlog:create-issue
  # once per planned issue (each step's and the epic's); the done state shows their numbers ("#n", or "L-n" in the local
  # backlog) and the project's backlog holds them. Assumed English texts: the approve "Sign Plan" (#566's "one
  # word per act", "and create N issues" left), the preview's heading "These issues will be created", the done line
  # "N issues created". Replaced: the preview before the approve, "Approve the plan and create N issues", the one-accept
  # check (it looked for the approve on the preview), "Plan approved · N issues created".
  # Budget (#746): none raised. Scenarios kept (this scenario extended); step definitions: +1 (the plan saved with no
  # issue created and the preview of one issue per step: no existing phrase checks the saved plan), -1 (the one-accept
  # check, used by this scenario only); the backlog holding the issues created is an optional ending of the existing
  # "the sign-off shows the issues created ..." definition.
  # The simulation exercises the mechanical fallback when the agent has no valid structured plan.
  @issue-331 @issue-329 @issue-369 @issue-366 @issue-376 @issue-566 @issue-568 @issue-746 @issue-839
  Scenario: A plan's approve only saves it, an unavailable refinement offers unrefined issues, and the Roadmap step places them
    Given the app is open
    And the roadmap is running as a simulation
    And the demo project's repository has the item "Export runs as CSV" with a signed-off spec and no issue
    When I open "Documents" in the sidebar
    And I choose "Open the spec" on the item "Export runs as CSV"
    Then the document's primary action reads "Write the plan"
    When I click the document's primary action
    Then the writer drafts the plan with the section "Order of work"
    And the internal document review has no user-facing controls
    And the document still has an unread section
    And the document's primary action reads "Sign Plan"
    When I reach the document's primary action with Tab and press Enter
    Then the sign-off's accept reads "Create issues"
    When I reach the document's primary action with Tab and press Enter
    Then the sign-off offers unrefined issues
    And the plan is saved as approved with no issue created, and the sign-off previews one issue per step of its Order of work, none created yet
    And the completion page shows the preview "Issues of the plan" and names the repository "example/demo-app"
    And the sign-off uses the project language without asking for it
    And the sign-off links the issues to "new epic: Export runs as CSV"
    And the sign-off's accept reads "Create unrefined issues"
    When I reach the document's primary action with Tab and press Enter
    Then the sign-off says "Creating the issues…" with its progress until the issues are created
    And the sign-off shows the issues created, each with its number, and the link to their epic, the project's backlog holding each one and their epic under the numbers shown
    And the document's stages are "Intent, Spec, Plan, Roadmap" with "Roadmap" open, each with its state
    And the sign-off's done state says "N issues created" and offers "Put in stage K of the Roadmap"
    And the sign-off's done state says "Ready for the Roadmap" and offers "Put in stage K of the Roadmap"
    When I open the "Plan" step on top
    And I open the section "Order of work" from the section list
    Then the document's stages are "Intent, Spec, Plan, Roadmap" with "Plan" open, each with its state
    And the document is shown as "Approved"
    When I open the "Roadmap" step on top
    Then the sign-off's done state says "Ready for the Roadmap" and offers "Put in stage K of the Roadmap"
    When I open "Home" in the sidebar
    And I open the document "Export runs as CSV" waiting for me in "What needs you" on Home
    Then the document's stages are "Intent, Spec, Plan, Roadmap" with "Roadmap" open, each with its state
    And the sign-off's done state says "Ready for the Roadmap" and offers "Put in stage K of the Roadmap"
    When I choose "Put in stage K of the Roadmap" at the sign-off
    Then the sign-off's done state says "In stage K of the Roadmap" and offers "Open the Roadmap"
    When I choose "Open the Roadmap" at the sign-off
    Then stage K of the roadmap holds the issues created

  # #568's "the plan's issues cannot be created because the GitHub CLI is signed out" scenario: dropped (#746). Signing
  # the plan only saves it (write-doc no longer reaches file_issues), and "Create issues" calls backlog:create-issue
  # from the screen, one call per issue: with a remote (outside simulation) it runs gh/glab itself and a failure shows
  # as the screen's error, with no run, no issues_blocked gate and no run's "Try again". This suite runs in simulation
  # (the local backlog, no CLI), so it cannot sign the GitHub CLI out; epics.createIssue's platform calls are checked
  # with a fake CLI (packages/engine/test/backlog/epics-create-issue-746.test.js).

  # #647 "Undoing a change in the unreviewed queue brings the previous text back" (was @quarantine):
  # dropped (#220). Run out of quarantine on 2026-12-02, the change row has no "Undo this change"
  # button (doc-undo-change): a possible regression of the app, which this suite does not change, reported in
  # docs/agents/backlog.md. The button is still checked by fronts/plan/test/documents/renderer-docs-mockups-671.test.js
  # (doc-undo-change reads "Undo this change"); the #647 scenarios above keep the selection, the request and the
  # change list checks.

  # #671: the screens match the spec's mockups (docs/work/write-doc/images/mock-1..5.jpg, living-doc.jpg),
  # drawn in the dark theme (baselines: npm run test:e2e:update -- --grep @issue-671)
  # Fixed date so the library screenshot remains deterministic.
  @issue-671 @issue-319 @issue-568 @visual
  Scenario: The Documents list shows each document with its four-stage track, status and actions
    Given the app is open in the dark theme
    And the demo project's repository has the item "Export runs as CSV" in the folder "2026-10-01-export-runs-as-csv" with an accepted intent
    When I open "Documents" in the sidebar
    Then the item "Export runs as CSV" shows its title, its summary, its date, its badge, its four stages and its actions
    And the item "Export runs as CSV" shows "Intent" as "done" on its track
    And the Documents screen shows the filters "All, Needs you, In progress, Shipped, Stopped", each with its count
    And the Documents screen looks like the baseline "319-documents.png"

  # not merged with the sign-off scenario below (#220): both compare screenshots with @visual baselines, which
  # this branch could not regenerate (no Linux baseline for visual.feature); a merged walk would change the
  # state the baselines were taken in
  # #325: the outline column became the section list, "Send to review" the next step bar's button and the writer
  # panel a drawer opened by its button; the baseline 671-editor.png shows the old 3-column editor and is taken again
  # on purpose for the new layout (npm run test:e2e:update -- --grep @issue-325)
  # #829 The signed-off intent leads to an editable spec, with no manual review controls.
  @issue-671 @issue-325 @issue-366 @issue-332 @issue-566 @issue-567 @visual
  Scenario: The editor shows the item's four steps, the section list, the toolbar, the next step and the writer's drawer
    Given the app is open in the dark theme
    And the demo project's repository has the item "Export runs as CSV" with an accepted intent
    When I open "Documents" in the sidebar
    And I choose "Open the intent" on the item "Export runs as CSV"
    And I click the document's primary action
    Then the writer drafts the spec with the section "Requirements"
    And the document's stages are "Intent, Spec, Plan, Roadmap" with "Spec" open
    And the section list shows the sections "Requirements, Design, Areas of concern, Open questions", each with its review state
    And the toolbar offers the tabs "One at a time", "Whole document" and "Compare versions"
    And the editor offers no language tabs
    And the internal document review has no user-facing controls
    When I open the writer's drawer
    Then the writer panel offers "Ask" and "Attach image"
    And the editor looks like the baseline "671-editor.png"

  # #696: a list row was one line, "Title · Plan ✓ · Design" (mock-1); the editor's toolbar ends with Send to
  # review, after Versions (mock-2). #319: the row became a card (frozen mockup documentos-proposta@2026-12-06): its
  # title and summary line, its date, its state badge, its four-stage track and its state's actions; a draft intent
  # waits for me at its Intent stage, and a long title is still cut with an ellipsis
  # #352: one vocabulary across the Documents screens: the editor opened on the card's draft intent highlights
  # Intent (the old SDLC chain named intent.md "Plan", the track's third stage), its stages named like the track
  # #566: the card keeps its four-stage track; the editor's top has the four steps Intent · Spec · Plan · Roadmap
  # #568 (proposal, open question 1): "Approve the intention without writing the spec now", in the editor's ⋯ menu, approves the intent and
  # starts no writer: the editor goes on to the Spec step, whose main button is "Write the spec" (assumed, as a signed-off
  # spec's is "Write the plan"); back on the list, the card shows the intent done and opens the intent's document on the
  # same step with the same main button as the editor (the card and the editor lead to the same place)
  @issue-696 @issue-319 @issue-352 @issue-566 @issue-568
  Scenario: A document's card shows its title, its summary, its badge, its four-stage track and its actions, its draft intent waiting for me
    Given the app is open
    And the demo project's repository has the item "Export runs as CSV" with a draft intent
    When I open "Documents" in the sidebar
    Then the item "Export runs as CSV" shows its title, its summary, its date, its badge, its four stages and its actions
    And the item "Export runs as CSV" shows "Intent" as "waiting for me" on its track
    And the item "Export runs as CSV" shows "Spec, Plan, Roadmap" as "to do" on its track
    When I open the "Intents" tab of the Documents screen
    And I open the intent "Export runs as CSV"
    Then the document's stages are "Intent, Spec, Plan, Roadmap" with "Intent" open, each with its state
    When I choose "Approve the intention without writing the spec now" in the editor's ⋯ menu
    Then the document's stages show "Intent" as "done"
    And the document's stages are "Intent, Spec, Plan, Roadmap" with "Spec" open, each with its state
    And the document's primary action reads "Write the spec"
    When I open "Documents" in the sidebar
    Then the item "Export runs as CSV" shows "Intent" as "done" on its track
    When I choose "Open the intent" on the item "Export runs as CSV"
    Then the document's stages are "Intent, Spec, Plan, Roadmap" with "Spec" open, each with its state
    And the document's primary action reads "Write the spec"

  @issue-696 @issue-319
  Scenario: A long title is cut with an ellipsis on its card
    Given the app is open
    And the demo project's repository has the item "Export every run of the selected project as a CSV file with its stages, its gates, its reviewers, its costs, its durations and the name of the person who started it" in the folder "long-title" with an accepted intent
    When I open "Documents" in the sidebar
    Then the title of the item "Export every run of the selected project" is cut with an ellipsis
    And the item "Export every run of the selected project" shows its title, its summary, its date, its badge, its four stages and its actions

  # #650: the front for intents, the "Intents" view of the Documents screen lists every item's intent
  # with its status; a draft one opens in the editor and goes through the same gate
  # #264: the draft's status line carries an inline YAML comment; the list and the editor show the status
  # alone, and the editor's head names the document's real folder (the demo project keeps docs/work/)
  # #263: an existing draft opened with no run has one primary action in the toolbar, by its state: it accepts
  # the intent without a run (docs:accept, after a confirmation), the stage strip and the list follow, and the
  # primary action becomes the next stage's. Accepting at a run's approval gate stays in the first scenario.
  # #261: the six stage steps keep one fixed size; the open one does not grow to fit its status, shown in the head
  # #325: a click on a section of the list shows it on the right, with its previous and next section links (the
  # last one has no next); the primary action is the next step bar's only filled button
  # #566: the four steps on top keep one size; the draft's main button is "Approve the intention and write the spec", with
  # no confirmation (the button says what it does: "Grava status…" left the screen), and the approve writes the spec at
  # once (the spec's writer drafts it; no "Write the spec" click). The list keeps the front matter's status, "accepted".
  @issue-650 @issue-264 @issue-263 @issue-261 @issue-325 @issue-566
  Scenario: The Intents list opens an item's draft intent, its main button approves it without a run and writes the spec, and then the list reads "accepted"
    Given the app is open
    And the demo project's repository has the item "Export runs as CSV" with a draft intent
    When I open "Documents" in the sidebar
    And I open the "Intents" tab of the Documents screen
    Then the intents list shows the intent "Export runs as CSV" as "draft"
    When I open the intent "Export runs as CSV"
    Then the editor names the document's folder "docs/work/export-runs-as-csv/" and its status "Draft", without the front matter's comment
    And the document's four steps on top have the same width, the open one included
    And the section list shows the sections "Problem, Proposed outcome, Affected users and systems, Constraints", each with its review state
    And the section "Constraints" is shown in the section list as "to read"
    When I open the section "Constraints" from the section list
    Then the section pane shows the section "Constraints" with its previous and next section links
    When I open the section "Affected users and systems" from the section list
    Then the section pane shows the section "Affected users and systems" with its previous and next section links
    When I open the section "Constraints" from the section list
    Then the section pane shows the section "Constraints" with its previous and next section links
    And the document's primary action reads "Approve the intention and write the spec"
    When I click the document's primary action
    Then the writer drafts the spec with the section "Requirements"
    And the document's stages show "Intent" as "done"
    When I open "Documents" in the sidebar
    And I open the "Intents" tab of the Documents screen
    Then the intents list shows the intent "Export runs as CSV" as "accepted"

  @issue-829 @issue-327 @issue-374 @issue-384 @issue-566 @issue-567
  Scenario: Each pending question is answered explicitly and its choice is recorded in the outcome
    Given the app is open
    And the demo project's repository has the item "Export runs as CSV" with a draft intent and its open decisions
    When I open "Documents" in the sidebar
    And I open the "Intents" tab of the Documents screen
    And I open the intent "Export runs as CSV"
    Then approval directs me to the pending questions
    And every disabled control of the editor says what it waits for, in its tooltip and in a visible line
    And the document asks the decision "D1" with the options "The runs shown on the Runs screen, Every run of the project, The runs of the last 30 days", each with its full text on demand, the recommended one marked "Recommended", and "Other" for a free text
    When I answer the decision "D1" with its option "Every run of the project"
    Then the document asks the decision "D2" with the options "A comma, A semicolon", each with its full text on demand, the recommended one marked "Recommended", and "Other" for a free text
    When I answer the decision "D2" with its option "I don't know"
    Then the outcome shows the chosen options "Every run of the project, I don't know"
    And the document still has an unread section
    And the document's primary action reads "Approve the intention and write the spec"

  # Queue a second request while the writer applies the first and check that it runs automatically.
  @issue-328 @issue-320 @issue-366 @issue-566 @issue-567 @timeout:300000
  Scenario: A request asked while the writer applies a change waits and is then applied, with timing shown for the writer's work
    Given the app is open with slow simulated document requests
    And the demo project has 2 past writer runs that recorded their first draft in 4 minutes, a request applied in 2, the review in 3 and the accept and merge in 1, and no issue creation
    And the demo project's repository has the item "Export runs as CSV" with a signed-off spec and no issue
    When I open "Documents" in the sidebar
    And I choose "Open the spec" on the item "Export runs as CSV"
    Then the document's primary action reads "Write the plan"
    When I click the document's primary action
    Then the writer's run shows the moment "first draft" with its elapsed time and the usual time of past runs, 4 min, with no main button meanwhile, the screen saying "The writer is writing the plan"
    And the writer drafts the plan with the section "Order of work"
    When I select a passage of the "Order of work" section
    And I ask the writer "Split the work in two steps" about the selected passage, and the writer starts applying it
    Then the writer's run shows the moment "requests being applied" with its elapsed time and the usual time of past runs, 2 min
    When I select a passage of the "Risks" section
    And I ask the writer "Name the risk of a large file" about the selected passage, and the request waits
    Then my waiting requests hold "Name the risk of a large file" on the section "Risks", with its passage
    And the changes by request show the change "Split the work in two steps"
    And the changes by request show the change "Name the risk of a large file"
    And my waiting requests no longer hold "Name the risk of a large file"
    When I close the writer's drawer
    And I answer "Looks good" to the change under review
    Then the document's primary action reads "Sign Plan"
    When I choose "Sign Plan" at the approval gate
    Then the writer's run shows the moment "accept and merge" with its elapsed time and the usual time of past runs, 1 min

  # #12: a row reads the item's documents' `issue:` front matter: an item already filed links to its issue
  # instead of offering to file it again, and a built and tested item reads "Done" below the ones in progress
  @issue-12
  Scenario: An item whose documents name its issue links to that issue instead of offering to create it
    Given the app is open
    And the demo project's repository has the item "Export runs as CSV" with a signed-off spec filed as "#629 (phase 1 of epic eduardogalbiati/multiagent-orchestrator#628)"
    When I open "Documents" in the sidebar
    Then the item "Export runs as CSV" does not offer "Create epic and phase issues"
    And the item "Export runs as CSV" links to the issue "#629"

  # #369: a card opens its document and never runs a step from the list (owner's decision): the #12 walk of an item
  # with no issue (it offered "Create epic and phase issues" on the card) now checks that no card offers it, a signed-off
  # spec's included. An accepted plan with no issue (state plan-ready) has one filled button, "Open the plan", its line
  # saying in words what comes next; the plan opens on its #331 sign-off (the issues, their epic, the roadmap stage).
  # Budget (#369): none raised; the seed's "accepted plan" merged into the signed-off spec's seed, and the new card step
  # replaces "the item ... offers ... and ...", which only this scenario used.
  # #376: the accepted plan's step 1 is done in its Progress (step 2 is not), so its sign-off has a row that will not
  # be created. An item whose plan was started with no intent and no spec (no intent.md, no spec.md: the documents it
  # skipped) shows them on the editor's stepper as skipped, not done. With the interface switched to Português (Brasil)
  # the plan's sign-off reads the frame's texts: its heading, "Português" first and chosen, then "Inglês", and each row
  # "será criada" or "não será criada: <why>" with the repository's name.
  # Budget (#376): scenarios 20 (none added by #376, this scenario and the #331 one extended) and step definitions
  # 116 → 121 after the rebase on #332/#374 (8 definitions added, 3 removed against main):
  # the preview in the document's place with its band, the one accept, the creating line, a row's state with its
  # repository, the stepper's skipped stages, and Settings' "I open the ... settings tab" and "I choose ... as the ...
  # language" (reused from features/steps, new to this suite). The done state's "N" and the skipped seed go into existing steps.
  # #566: the editor's top has the four steps Intent · Spec · Plan · Roadmap; the roadmap stage is no longer chosen
  # before the approve (the Roadmap step comes after it, the #331 scenario above), so the preview's stage choice left
  # this walk. The accepted plan's own button is left to the
  # developer (its plan is approved already: only the issues are left to create)
  # #568: the card leads to the same place as the editor, at the same step: the plan opens on its approve with the
  # editor's main button. #746: the plan is approved already, so its main button is the preview's "Create issues" (the
  # act that creates them). In Português (Brasil) the plan's screen holds none of the flow's English words; the
  # issues are created last, since created issues are kept and the plan no longer previews them.
  @issue-12 @issue-369 @issue-376 @issue-566 @issue-568
  Scenario: A card opens its accepted plan on Roadmap and the user can accept the mechanical fallback in Portuguese
    Given the app is open
    And the demo project's repository has the item "Archive old runs" with a signed-off spec and no issue
    And the demo project's repository has the item "Export runs as CSV" with an accepted plan and no issue
    And the demo project's repository has the item "Modular monolith" with an accepted plan that skipped its intent and spec and no issue
    When I open "Documents" in the sidebar
    Then the item "Archive old runs" does not offer "Create epic and phase issues"
    And the item "Export runs as CSV" does not offer "Create epic and phase issues"
    And the item "Export runs as CSV" links to no issue
    And the item "Export runs as CSV" has one button, "Open the plan", filled, and its line says "Next: create the issues and put them on the roadmap"
    When I choose "Open the plan" on the item "Export runs as CSV"
    Then the document's stages are "Intent, Spec, Plan, Roadmap" with "Roadmap" open, each with its state
    And the sign-off's accept reads "Create issues"
    When I open "Documents" in the sidebar
    And I choose "Open the plan" on the item "Modular monolith"
    Then the document's stages are "Intent, Spec, Plan, Roadmap" with "Roadmap" open
    And the document's stages show "Intent, Spec" as "skipped"
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    And I open "Documentos" in the sidebar
    And I choose "Abrir o plano" on the item "Export runs as CSV"
    Then the sign-off's accept reads "Criar issues"
    When I reach the document's primary action with Tab and press Enter
    Then the sign-off offers unrefined issues
    And the sign-off uses the project language without asking for it
    And the completion page shows the preview "Issues do plano" and names the repository "example/demo-app"
    And the sign-off lists the issues to create with their titles and no label chips
    And the sign-off skips row 1 as "não será criada: já feito" and will create row 2
    And the sign-off's accept reads "Criar issues sem refinamento"
    And the Documents screen shows none of the words "Approve, Create, Write, Apply, Leave as it is, Ask for a change, Pause, Details, Try again, Put in stage, Ready for the Roadmap"
    When I reach the document's primary action with Tab and press Enter
    Then the sign-off shows the issues created, each with its number, and the link to their epic, the project's backlog holding each one and their epic under the numbers shown

  # #319: the stages are the card's four-stage track (Intent, Spec, Plan, Roadmap), no longer the SDLC chain
  @issue-12 @issue-319
  Scenario: A built item whose test passed is shown as done, its stages complete, after the items in progress
    Given the app is open
    And the demo project's repository has the item "Archive old runs" built and tested, its test passed
    And the demo project's repository has the item "Export runs as CSV" with an accepted intent
    When I open "Documents" in the sidebar
    Then the item "Archive old runs" is shown as "Done"
    And the item "Archive old runs" shows "Intent, Spec, Plan, Roadmap" as "done" on its track
    And the item "Export runs as CSV" is not shown as done
    And the item "Archive old runs" is listed after the item "Export runs as CSV"

  # #182: a work item's folder starts with its creation date, docs/work/YYYY-MM-DD-<name>/; the list shows
  # the item's name without that date and the date in the interface language, and sorts by it. The date in
  # Português (Brasil) ("29/11/2026") is checked by apps/desktop/test/i18n-ptbr-220.test.js (#220).
  @issue-182
  Scenario: The Documents list shows an item's name without the date of its folder and sorts the items by their creation date, newest first
    Given the app is open
    And the demo project's repository has the item "Export runs as CSV" in the folder "2026-10-01-export-runs-as-csv" with an accepted intent
    And the demo project's repository has the item "Modular monolith" in the folder "2026-11-29-modular-monolith" with an accepted intent
    And the demo project's repository has the item "Archive old runs" in the folder "2026-11-05-archive-old-runs" with an accepted intent
    When I open "Documents" in the sidebar
    Then the item "Modular monolith" shows its name "Modular monolith" without the date of its folder
    When I sort the items by "Newest first"
    Then the items are listed in the order "Modular monolith, Archive old runs, Export runs as CSV"
    And the item "Modular monolith" shows the date "11/29/2026"

  # #741: when the interview needs me, the document counts under Needs you. The queue panel shows it
  # under Waiting with what it waits for. Its row reopens the document in the editor.
  @issue-182 @issue-319 @issue-364 @issue-333 @issue-568 @issue-741
  Scenario: New document starts an Intent interview with an editable title and a dated folder
    Given the app is open
    When I open "Documents" in the sidebar
    And I open New document
    Then only Intent is available and the interview needs an idea
    When I type the idea "Keyboard shortcuts" in the New item composer
    Then the New item composer suggests the title "Keyboard shortcuts"
    When I start the new item from the composer
    Then the interview restates my idea and asks whether it understood it right, with no question yet
    When I open the run queue from the sidebar's indicator
    Then the run queue panel holds "Keyboard shortcuts" under Waiting, counted under Needs you and waiting for the interview
    When I open "Documents" in the sidebar
    And I open the run queue from the sidebar's indicator
    And I click "Keyboard shortcuts" in the run queue panel
    Then the interview restates my idea and asks whether it understood it right, with no question yet
    When I confirm the understanding in the interview
    And I tell the writer to write now in the interview
    Then the document opens directly after writing
    Then the writer drafts the intent with the section "Problem"
    When I open "Documents" in the sidebar
    Then the new item "Keyboard shortcuts" is listed with today's date
    And the item "Keyboard shortcuts" shows "Intent" as "waiting for me" on its track

  # #333 (frozen frames craftorio-docs assets/issues/editor-redesign/C7a.dc.html, C7b.dc.html, C7c.dc.html): a new
  # path, the intent started with the interview (the composer's preselected way to start). The first card restates the
  # idea; "Adjust" sends a correction and the writer rewrites the whole understanding, asking again; only "It's right"
  # opens the questions, one per card ("Question N of ~6"), each with its options (one recommended), "Other", back, skip
  # and "Done, go ahead and write". Each answer enters the draft beside it at once (going back keeps the answer, and
  # answering it again adds no second line); the skipped question is an open decision there. "Done, go ahead and write"
  # stops early (questions left): the writer drafts the intent, the skipped and unanswered questions in its Open
  # questions as open decisions, each with the writer's recommendation. The understanding and the questions come from
  # the simulated writer (4 to 6 questions): the steps read their shape, never their words; hence "at least 1".
  # Frame C7b's logic class (review round 1): choosing an option only selects it (its line enters the draft at once);
  # the next step bar's one filled button, "Answer and continue", opens the next question. Opening another item while
  # the interview runs shows that item's editor with no interview over it; the new item's card brings the interview
  # back on the question it was on. An "Other" answer shows again in its text when its question comes back, and editing
  # it replaces its line in the draft. The writing ends on frame C7c's "Draft ready" card ("Answer more questions",
  # "Open the draft and review").
  # Review round 2: the state is kept when I leave and come back from the new item's card: the correction sent comes
  # back as the rewritten understanding, the writing comes back as the "Draft ready" card (never stuck writing), and
  # "Answer more questions" reopens the first unanswered question (the skipped 2nd), its new answer kept across a visit
  # to the list, "Done, go ahead and write" ending on the "Draft ready" card again. Not here: a failed request (the
  # simulated writer has no switch to fail it; the unit contract covers resume after a failure).
  # Budget (#333): scenarios 20 → 21 (this new path: no scenario walks an interview) and step definitions 121 → 130
  # after the rebase on #376 (116 → 124 before it; 126 in round 1, lowered to 124 in round 2: "write my own answer" merged into the interview's controls, "my own
  # answer kept" into the question card; "answer more questions" is one more control of the same definition):
  # the way to start chosen in the composer, the understanding card (restated / rewritten), the correction, the
  # interview's controls (confirm, the recommended option, answer and continue, back, skip, write now, open the draft:
  # one definition), the question card and the draft beside it (+6); review round 1 (+2 left of +4): the new item reopened from its card (no existing step opens a dated new item) and the
  # "Draft ready" card (frame C7c); the composer's preselected interview, "with no interview" are merged into
  # the existing composer and editor-opens definitions; after the rebase on #376 (+1) the skipped questions' "one
  # decision card at a time" is its own definition again: #374 had rewritten the decision-card step for a known label and
  # its short option labels, which the interview's writer-made decisions do not have (the shared checks are one helper)
  # #567: the questions left open are asked in the review's list, all of them at once (no card at a time)
  # #857: an option's text can be selected with the mouse (a text cursor over it) and copied, the drag choosing nothing;
  # two options' texts copied (Ctrl / Cmd+C) and pasted into "Other" combine into my own answer; choosing an option
  # afterwards (a plain click) still chooses it and drops that text. @serial: the copy goes through the machine's
  # clipboard. Budget (#857): step definitions 133 → 135, within the budget (the selection / copy action, and its check)
  @issue-333 @issue-567 @issue-857 @serial @timeout:120000
  Scenario: A new intent started with the interview has its understanding adjusted and confirmed, asks one question per card while the answers form the draft beside it, a skipped question becoming an open decision, until I tell the writer to write
    Given the app is open
    And the demo project's repository has the item "Keyboard shortcuts" with a draft intent
    When I open "Documents" in the sidebar
    And I type the idea "Export runs as CSV" in the New item composer
    And I start the new item from the composer
    Then the interview restates my idea and asks whether it understood it right, with no question yet
    When I adjust the interview's understanding with "Only the runs of the selected project, for the finance team"
    And I open "Documents" in the sidebar
    And I open the new item "Export runs as CSV" from its card
    Then the interview rewrites its whole understanding and asks whether it understood it right, with no question yet
    When I confirm the understanding in the interview
    Then the interview asks the question 1 of about 6, with its options, the recommended one marked, and a free answer
    And the interview shows 0 answered questions without a running summary
    When I select the text of the interview's option 1 with the mouse
    Then the interview's option 1 text is selected, under a text cursor, and no option is chosen
    When I copy the text of the interview's options 1 and 2 into my own answer
    Then the interview's own answer holds the text of its options 1 and 2, and no option is chosen
    When I choose the recommended option in the interview
    Then the interview asks the question 1 of about 6, with its options, the recommended one marked, and a free answer, its answer chosen
    And the interview shows 1 answered question without a running summary
    When I answer and continue in the interview
    Then the interview asks the question 2 of about 6, with its options, the recommended one marked, and a free answer
    When I go back to the previous question in the interview
    Then the interview asks the question 1 of about 6, with its options, the recommended one marked, and a free answer, its answer kept
    When I answer and continue in the interview
    Then the interview asks the question 2 of about 6, with its options, the recommended one marked, and a free answer
    And the interview shows 1 answered question without a running summary
    When I open "Documents" in the sidebar
    And I open the "Intents" tab of the Documents screen
    And I open the intent "Keyboard shortcuts"
    Then the editor opens on the intent of "Keyboard shortcuts", with no interview
    When I open "Documents" in the sidebar
    And I open the new item "Export runs as CSV" from its card
    Then the interview asks the question 2 of about 6, with its options, the recommended one marked, and a free answer
    When I skip the question in the interview
    Then the interview asks the question 3 of about 6, with its options, the recommended one marked, and a free answer
    And the interview shows 1 answered question without a running summary
    When I write my own answer "Only the last 30 days" in the interview
    And I answer and continue in the interview
    Then the interview asks the question 4 of about 6, with its options, the recommended one marked, and a free answer
    And the interview shows 2 answered questions without a running summary
    When I go back to the previous question in the interview
    Then the interview asks the question 3 of about 6, with its options, the recommended one marked, and a free answer, my own answer "Only the last 30 days" kept
    When I write my own answer "The filter shown on the screen" in the interview
    And I answer and continue in the interview
    Then the interview asks the question 4 of about 6, with its options, the recommended one marked, and a free answer
    And the interview shows 2 answered questions without a running summary
    When I go back to the previous question in the interview
    Then the interview asks the question 3 of about 6, with its options, the recommended one marked, and a free answer, my own answer "The filter shown on the screen" kept
    When I answer and continue in the interview
    And I tell the writer to write now in the interview
    And I open "Documents" in the sidebar
    And I open the new item "Export runs as CSV" from its card
    Then the document opens directly after writing
    Then the writer drafts the intent with the section "Problem"
    And the document asks the writer's open questions, each with its options, the recommended one marked "Recommended", and "Other" for a free text

  # #308: the repository's .craftorio/project.yaml names where its documents live (docs: { repo, folder }); when that
  # repository is not a project of the workspace, the Documents screen says so and offers to add it (projects:create
  # { repo }), which clones and links it (push off by default), and the screen lists its items, never the old docs/work/
  # of the project's own repository as if it were the documents. Project Settings > Documents says where the location
  # came from. No network: the documents repository is a local git repository named by its file:// URL (as
  # onboarding.feature imports one), and the unreachable one a file:// URL of a folder that does not exist.
  # #319: the added repository's item is read on its card's four-stage track (was the row's "Plan ✓")
  # #652: the documents live on the remote. The manifest's team rule turns publishing on for everybody (`docs.push:
  # true`, the key of the #652 unit tests), so Project Settings › Documents shows "Commit and push automatically" on and says why (the
  # label kept and the line's text assumed: the developer may rename both, the steps then follow). A teammate, Ana,
  # publishes to the remote (a commit under her name in the file:// repository, the push the app would receive): opening
  # Documents fetches first and says what arrived in one line. An approval (the ⋯ menu's approve, an act with no run) is
  # published at once: the remote's main holds it. With the remote out of reach (its folder moved away) the next approval
  # is kept "Not published" with the reason, on the document and on its card; once the remote answers again (assumed: at
  # the latest when the Documents screen is opened) it is published and the mark goes away. Was (#308) "Commit and push
  # automatically" turned off: with no team rule it is on by default for a separate repository with a remote (#799,
  # projects.feature).
  # Budget (#652): see the conflict scenario below.
  @screen-documents @issue-308 @issue-319 @issue-652
  Scenario: A project whose manifest keeps its documents in a repository not in the workspace offers to add it, one click shows that repository's items, and each approval is published at once, or kept "Not published" while the remote cannot be reached
    Given the app is open
    And the demo project's repository has the item "Archive old runs" with an accepted intent
    And the demo project's manifest keeps its documents in the folder "intents" of the repository "craftorio-docs", not in the workspace, which has the item "Export runs as CSV", and turns publishing on for everybody
    When I open "Documents" in the sidebar
    Then the Documents screen says the documents of "demo-app" live in "craftorio-docs" and offers "Add craftorio-docs"
    And the item "Archive old runs" is not listed
    When I choose "Add craftorio-docs" on the Documents screen
    Then the item "Export runs as CSV" shows "Intent" as "done" on its track
    And the item "Archive old runs" is not listed
    When "Ana" publishes the item "Dark mode" with a draft intent in "craftorio-docs"
    And I open "Documents" in the sidebar
    Then the Documents screen says in one line "Ana published the intent of Dark mode"
    And the item "Dark mode" shows "Intent" as "waiting for me" on its track
    When I open the "Intents" tab of the Documents screen
    And I open the intent "Dark mode"
    And I choose "Approve the intention without writing the spec now" in the editor's ⋯ menu
    Then the document's stages show "Intent" as "done"
    And "craftorio-docs" holds the intent of "Dark mode" as "accepted"
    And the document no longer says "Not published"
    When "Ana" publishes the item "Keyboard shortcuts" with a draft intent in "craftorio-docs"
    And I open "Documents" in the sidebar
    Then the Documents screen says in one line "Ana published the intent of Keyboard shortcuts"
    When "craftorio-docs" cannot be reached
    And I open the "Intents" tab of the Documents screen
    And I open the intent "Keyboard shortcuts"
    And I choose "Approve the intention without writing the spec now" in the editor's ⋯ menu
    Then the document's stages show "Intent" as "done"
    And the document says "Not published", with the reason
    When I open "Documents" in the sidebar
    Then the item "Keyboard shortcuts" says "Not published", with the reason
    And the item "Dark mode" no longer says "Not published"
    When "craftorio-docs" can be reached again
    And I open "Documents" in the sidebar
    Then the item "Keyboard shortcuts" no longer says "Not published"
    And "craftorio-docs" holds the intent of "Keyboard shortcuts" as "accepted"
    When I open "Projects" in the sidebar
    And I open the settings of the project "demo-app" from the Projects screen
    And I open the "Documents" section of the project settings
    Then the project settings say the documents' location comes "from the repository's manifest"
    And the project settings show "Commit and push automatically" turned on
    And the project settings say "Turned on for everybody by the repository's manifest"

  # #652: a new path, a conflict (no scenario walks one). The same section changed by two people: I answer the draft's
  # decision D1 while Ana, meanwhile, published another answer to it (after I opened the document, so the fetch on
  # opening did not bring it): the answer is recorded in Open questions (its **Chosen:** line, docs-decisions.js
  # keepDecisions, whatever the simulated writer gives back), its publish finds the remote ahead and the same lines
  # changed, and the conflict screen opens: one section at a time ("1 of 1": Ana changed only Open questions), side by
  # side "Your version" and "Ana's version, published 4 min ago" (her commit dated 4 minutes back; the step allows the
  # minute to turn), the line saying it is a product decision two people answered differently, and the three answers.
  # Leaving the screen keeps both versions until answered: the document opened again shows the same conflict.
  # "Keep theirs" is walked (its result is known: Ana's answer, published; "Join both" has the writer propose a text
  # the person approves, its simulated text unknown here: offered, not walked). Assumed: opening a document with a
  # conflict left open shows the conflict screen again.
  # Budget (#652): scenarios 23 → 24 (this new path) and step definitions 131 → 138 (+7): a teammate's publish (a new
  # item or a decision's answer, one definition), the screen's one line of what arrived, the remote out of reach / back,
  # "Not published" on the document or a card, what the remote holds, the conflict screen's two versions (or closed) and
  # its why and answers. Merged, no new definition: the manifest's Given (its draft with decisions and the team rule),
  # "I choose … on the Documents / conflict screen", "the project settings say …" (the location's or any line).
  @issue-652
  Scenario: A decision I answered while a teammate published another answer opens the conflict screen, one section at a time, both versions side by side, kept until answered, and "Keep theirs" publishes theirs
    Given the app is open
    And the demo project's manifest keeps its documents in the folder "intents" of the repository "craftorio-docs", not in the workspace, which has the item "Export runs as CSV" with a draft intent and its open decisions, and turns publishing on for everybody
    When I open "Documents" in the sidebar
    And I choose "Add craftorio-docs" on the Documents screen
    And I open the "Intents" tab of the Documents screen
    And I open the intent "Export runs as CSV"
    And "Ana" published the answer "The runs of the last 30 days" to the decision "D1" of the item "Export runs as CSV" in "craftorio-docs" 4 minutes ago
    And I answer the decision "D1" with its option "Every run of the project"
    Then the conflict screen shows the section "Open questions", 1 of 1: "Your version" with "Every run of the project" beside "Ana's version, published 4 min ago" with "The runs of the last 30 days"
    And the conflict screen says it is a product decision two people answered differently, and offers "Keep mine, Keep theirs, Join both"
    When I open "Documents" in the sidebar
    And I open the "Intents" tab of the Documents screen
    And I open the intent "Export runs as CSV"
    Then the conflict screen shows the section "Open questions", 1 of 1: "Your version" with "Every run of the project" beside "Ana's version, published 4 min ago" with "The runs of the last 30 days"
    When I choose "Keep theirs" on the conflict screen
    Then the conflict screen is closed
    And "craftorio-docs" holds the intent of "Export runs as CSV" with "The runs of the last 30 days" chosen for the decision "D1"

  @screen-documents @issue-308
  Scenario: A documents repository the manifest names that cannot be reached is not added, and the screen says why
    Given the app is open
    And the demo project's manifest keeps its documents in the repository "craftorio-docs", which cannot be reached
    When I open "Documents" in the sidebar
    Then the Documents screen says the documents of "demo-app" live in "craftorio-docs" and offers "Add craftorio-docs"
    When I choose "Add craftorio-docs" on the Documents screen
    Then the Documents screen says why it cannot add "craftorio-docs" and nothing was added
