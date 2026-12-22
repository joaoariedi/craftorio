@screen-city-and-quality-quality
Feature: A project's Health tab tells the owner where the code hurts and what to refactor first
  The Architecture tab of a project's page (Projects › <project> › Architecture) shows facts read
  from git (a hotspot table: file, lines, commits, rank, top co-changing file) and what those numbers
  cannot tell. One action, "Analyze this project" (#381), shows its cost estimate (≈ US$, or "no
  estimate yet" before the first real run) and starts one run with no gate: the cartographer maps
  the project into a city plan, then the Oracle analyses it and saves a report: a summary, findings
  marked new or gone since the previous report, each with "Send to Refactor". The tab follows the
  run ("Analyzing this project" with its step) and shows the report when it ends. It says when the
  folder is not a git repository, when the range has no commits, when the project was never
  analysed, how many runs finished since the analysis, and when the analysis failed. The app runs in
  simulation: the run is simulated, never a real model. The demo project "demo-app"
  (features/support/app.js) is a plain folder, not a git repository. The tab advises a refresh of
  the map, without starting one, when more than 5% of the drawn files match no district or a new
  top-level folder appears.
  A "Facts | City" switch shows the project as a 3D city instead (#373), remembered per window: a
  header with the project, files, zones and districts, "Colour by" with its legend, and without a
  city plan the folders as districts with the same "Analyze this project" action and its estimate.
  The City view shows the agents of the project's runs in progress (#374), read from their
  events.jsonl: "<agent> · <step>" on the building the agent last changed, a building two runs in
  progress change marked as a collision risk with a link to the Conflict map, and "No agent is
  working on this project" when none runs. Runs of other projects are not shown.
  Complexity (#385): JavaScript and TypeScript are measured inside the app, with no tool to install;
  other languages need lizard. Without it the tab names the languages not measured and how to
  install the tool (`pip install lizard`, which needs Python); a file not measured never shows zero.
  These scenarios are skipped on a machine where lizard is installed.
  The Facts view reads for a human (#386): a one-row summary first (a one-line verdict, up to 3 risk
  cards with a 0-100 score, the Danger Zone count, a languages bar with percentages), each finding one
  line with a score and its details behind "Read more", filters by severity, "Send all to Refactor"
  that skips findings already sent, and the caveats behind an ⓘ button.
  #730: the Architecture tab and its "Facts | City" switch are gone. The City tab holds the city with its
  "Analyze this project" (a refresh once there is a plan, with the refresh advice and the estimate); the
  Health tab holds the facts, the Oracle's report and its findings, each with "Create issue" and "Create
  issue and prioritize" instead of "Send to Refactor", and "Create issues" instead of "Send all to Refactor".

  @issue-356
  Scenario: A project whose folder is not a git repository has no facts and nothing to analyse
    Given the app is open
    When I open "Projects" in the sidebar
    And I open the project "demo-app" from the Projects screen
    And I open the "Quality" project tab
    Then the project tab "Quality" is selected
    And the Health tab says the project folder is not a git repository
    And the Health tab offers no "Analyze this project" button

  @issue-356
  Scenario: A saved report leads the tab, its findings marked new, above the git hotspots
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    Then the Health tab shows the report summary "Billing rules are split between the API and the export script."
    And the Health tab lists the finding "Discount rule duplicated in the API and the export" marked "new" with a "Create issue" control
    And the Health hotspot table lists "src/billing.js" and "tools/export.py" below the report summary
    And the Health tab says what the numbers cannot tell

  # #730: the run starts on the City; the Health tab reads the saved report the first time it is opened.
  @issue-356 @issue-381 @issue-730
  Scenario: Analyzing a never-analysed project from its City starts one run, and Health shows its report when it ends
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and no architecture report
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab offers the "Analyze this project" button
    When I click "Analyze this project" on the city
    Then a project map run has started
    And the City tab shows the analysis running
    And the project map run waits at no gate
    And the City tab no longer shows the analysis running
    When I open the "Quality" project tab
    Then the Health tab shows a report summary

  @issue-385
  Scenario: Without lizard the JavaScript file still has a measured complexity
    Given the complexity tool lizard is not installed on this machine
    And the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and no architecture report
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    Then the Health hotspot table shows a measured complexity for "src/billing.js"

  @issue-385
  Scenario: Without lizard the tab names the language not measured and how to install the tool, never a zero
    Given the complexity tool lizard is not installed on this machine
    And the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and no architecture report
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    Then the Health tab lists "Python" as the only language whose complexity is not measured
    And the Health tab says how to measure it with "pip install lizard", which needs Python
    And the Health hotspot table shows the complexity of "tools/export.py" as not measured, not zero

  @issue-386
  Scenario: The Health tab leads with a one-row summary and keeps its caveats behind a button
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    Then the Health tab leads with a one-line verdict above the findings
    And the summary shows at most 3 risk cards, each with a score from 0 to 100
    And the summary shows how many files are in the Danger Zone
    And the summary shows a languages bar whose legend gives "JavaScript" and "Python" in percent
    And the Health tab keeps what the numbers cannot tell out of sight
    When I open the caveats of the Health tab
    Then the Health tab shows what the numbers cannot tell

  @issue-386 @issue-257
  # the project screen's tabs: the owner wants the problem and the proposal in sight, no longer behind "Read more"
  # #257: the finding's header names its first file (the folder shortened from the left, the full path as its
  # tooltip, "+1" for its second file); each "<path>:<lines>" of the open finding opens a read-only file view at
  # the finding's lines, marked, with the finding's title, kind and severity. tools/export.py gets one more commit
  # after the report (its first lines unchanged), so its view says it changed since the analysis; src/billing.js
  # is as the analysis read it.
  Scenario: A finding shows one line with its problem and proposal open, and folds on demand
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    And the file "tools/export.py" of the project "billing-service" changed since the analysis
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    Then the finding "Discount rule duplicated in the API and the export" shows a score and a one-line summary
    And the details of the finding "Discount rule duplicated in the API and the export" show its evidence and its refactor
    And the finding "Discount rule duplicated in the API and the export" shows its file as "billing.js", its full path "src/billing.js" as a tooltip, and "+1" for the other files
    When I open "src/billing.js:1-3" of the finding "Discount rule duplicated in the API and the export"
    Then the file view shows "src/billing.js" read-only, with lines 1 to 3 marked
    And the file view shows the finding's title "Discount rule duplicated in the API and the export", kind "duplicated-rule" and severity "high"
    And the file view does not say the file changed since the analysis
    When I close the file view
    And I open "tools/export.py:1-2" of the finding "Discount rule duplicated in the API and the export"
    Then the file view shows "tools/export.py" read-only, with lines 1 to 2 marked
    And the file view says the file changed since the analysis
    When I close the file view
    And I click "Read less" on the finding "Discount rule duplicated in the API and the export"
    Then the details of the finding "Discount rule duplicated in the API and the export" are hidden
    When I filter the findings by "high" severity
    Then the Health tab lists only the 2 high-severity findings

  # #730: "Create issues" replaces "Send all to Refactor": it files the findings shown that have no issue
  # yet, into the project's synced backlog in simulation (the backlog issue gives it one), never with gh/glab.
  @issue-386 @issue-730
  Scenario: Create issues files only the findings that have no issue yet
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    And I click "Create issue" on the Health finding "Billing module changes in every commit"
    Then the Health finding "Billing module changes in every commit" shows the link to its issue instead of its buttons
    When I create the issues of all the findings of the Health tab
    Then the toast says "Created 3 issues"
    And every finding of the Health tab shows the link to its own issue
    And the synced backlog of "billing-service" has the open issue of "Discount rule duplicated in the API and the export" labelled "refactor"

  # "Create issue and prioritize" (#435, #730, which replaced Send to Refactor; #132): the click files a
  # `refactor` issue and puts it on the roadmap ENABLED, in a new stage at the end of the roadmap (where the
  # cadence puts it), never in a disabled stage named like "Refactor (waiting for your OK)" (#132 retired
  # the waiting stage). The toast says the issue went on the roadmap ("Created issue #432 and added it to
  # the roadmap: #432 · stage 117"), with no "waiting for your OK". The finding then shows its issue's link
  # and a badge naming the issue and the stage ("#432 · stage 117") where its buttons were. The backlog
  # issues give the project a synced GitHub backlog; in simulation the issue is never filed with gh. The
  # new/kept badges follow the interface language (#447).
  @issue-435 @issue-730 @issue-132
  Scenario: "Create issue and prioritize" files the finding and puts it on the roadmap in an enabled stage at the end
    Given the app is open
    And prioritizing uses the quick rule
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js"
    And the backlog of "billing-service" has the open issue "Round the export totals" whose body cites "tools/export.py"
    And the roadmap of "billing-service" has the planned stage "Billing fixes" with the items "Change the discount rule" and "Round the export totals"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    And I click "Create issue and prioritize" on the Health finding "Billing module changes in every commit"
    Then the toast says "added it to the roadmap", without "waiting"
    And the Health finding "Billing module changes in every commit" shows the link to its issue instead of its buttons
    And the Health finding "Billing module changes in every commit" names its issue and its roadmap stage, without "waiting"
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Roadmap
    Then the roadmap's last stage comes after "Billing fixes", is enabled, has a name without "waiting" and holds "Billing module changes in every commit"

  # #132 in Português (Brasil): the same click says "Issue #432 criada e adicionada ao roadmap: #432 · etapa
  # 117", never "aguardando seu OK"; the finding's badge reads "#432 · etapa 117"; the roadmap's new last
  # stage is enabled and its name is not "Refactor (aguardando seu OK)".
  @issue-132
  Scenario: In Português (Brasil), "Create issue and prioritize" puts the issue on the roadmap enabled, never "aguardando seu OK"
    Given the app is open
    And prioritizing uses the quick rule
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js"
    And the backlog of "billing-service" has the open issue "Round the export totals" whose body cites "tools/export.py"
    And the roadmap of "billing-service" has the planned stage "Billing fixes" with the items "Change the discount rule" and "Round the export totals"
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    And I open "Projetos" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Qualidade" project tab
    And I click "Create issue and prioritize" on the Health finding "Billing module changes in every commit"
    Then the toast says "adicionada ao roadmap", without "aguardando"
    And the Health finding "Billing module changes in every commit" shows the link to its issue instead of its buttons
    And the Health finding "Billing module changes in every commit" names its issue and its roadmap stage, without "aguardando"
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Roadmap
    Then the roadmap's last stage comes after "Billing fixes", is enabled, has a name without "aguardando" and holds "Billing module changes in every commit"

  @issue-447
  Scenario: In Português (Brasil) the findings' new and kept badges read "novo" and "mantido"
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and two saved architecture reports, the later one keeping "Discount rule duplicated in the API and the export" and adding "Billing module changes in every commit"
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    And I open "Projetos" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Qualidade" project tab
    Then the status badge of the finding "Billing module changes in every commit" reads "novo"
    And the status badge of the finding "Discount rule duplicated in the API and the export" reads "mantido"

  # #730: the Health tab (Saúde) takes over the Architecture tab's facts and the Refactor tab: the git facts on
  # top, then the Oracle's latest report (its summary, a verdict per area) and its findings. A finding's "Create
  # issue" files it as a `refactor` issue and nothing more; afterwards the finding shows the issue's link where its
  # buttons were. In simulation the issue is filed into the project's synced backlog with the next free number,
  # never with gh/glab (packages/engine/fronts/analyser/channels/refactor.js simulatedFiler): the backlog issue below gives
  # the project its synced GitHub backlog (#1), so the finding's issue is #2.
  @issue-730
  Scenario: Health shows the git facts above the Oracle's report, and a finding's "Create issue" turns into its issue's link
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    Then the project tab "Quality" is selected
    And the Health tab shows the Oracle's report above the git facts of "src/billing.js" and "tools/export.py", folded until opened
    And the Health tab shows the report summary "Billing rules are split between the API and the export script." with a verdict for the areas "src" and "tools"
    And the Health finding "Billing module changes in every commit" offers "Create issue" and "Create issue and prioritize"
    When I click "Create issue" on the Health finding "Billing module changes in every commit"
    Then the Health finding "Billing module changes in every commit" shows the link to its issue instead of its buttons
    And the synced backlog of "billing-service" has the open issue of "Billing module changes in every commit" labelled "refactor"
    And the roadmap of "billing-service" does not plan the issue of "Billing module changes in every commit"
    And the Health finding "Discount rule duplicated in the API and the export" offers "Create issue" and "Create issue and prioritize"

  # #137: the Health tab's Refresh (top) fetches the project's remote, fast-forwards its default branch, recomputes the
  # facts and runs the report again: a real-model turn, so it shows its estimate as "Run the report again" does (the
  # saved report's real cost gives ≈ US$ 0.42); in simulation the new report is the simulated one. The remote is a bare
  # repository next to the checkout with one commit the checkout does not have yet.
  @issue-137
  Scenario: Refresh shows its estimate, brings the checkout up to its remote and runs the report again
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report
    And the remote of "billing-service" has a commit the checkout does not have yet
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    Then the Health tab's Refresh button shows its cost estimate or says there is none yet
    When I click Refresh on the Health tab
    Then the checkout of "billing-service" is fast-forwarded to the commit of its remote
    And the Health tab shows a new simulated report at the commit of the remote of "billing-service"

  # #137: a checkout that cannot be fast-forwarded (here: an uncommitted change) is left as it is; the tab says why
  # and which commit it analyzes.
  @issue-137
  Scenario: Refresh on a checkout with uncommitted changes says it cannot fast-forward and which commit it analyzes
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report
    And the remote of "billing-service" has a commit the checkout does not have yet
    And the checkout of "billing-service" has an uncommitted change
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    And I click Refresh on the Health tab
    Then the Health tab says the checkout of "billing-service" could not be fast-forwarded because of uncommitted changes, and analyzes its own commit
    And the checkout of "billing-service" is still at its own commit with its uncommitted change

  # #137: a finding filed with "Create issue and prioritize" shows "new" and "#<n> · stage <n>"; once its issue is
  # closed by a merged pull request (in the synced backlog, as a sync would bring it), the finding shows that state
  # instead, until the next report.
  @issue-137
  Scenario: A filed finding whose issue is closed and pull request merged shows that instead of "new" and its stage
    Given the app is open
    And prioritizing uses the quick rule
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report with high, medium and low findings
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js"
    And the backlog of "billing-service" has the open issue "Round the export totals" whose body cites "tools/export.py"
    And the roadmap of "billing-service" has the planned stage "Billing fixes" with the items "Change the discount rule" and "Round the export totals"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    And I click "Create issue and prioritize" on the Health finding "Billing module changes in every commit"
    Then the Health finding "Billing module changes in every commit" names its issue and its roadmap stage, without "waiting"
    And the status badge of the finding "Billing module changes in every commit" reads "new"
    When the issue of the finding "Billing module changes in every commit" of "billing-service" is closed and its pull request merged
    And I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Quality" project tab
    Then the Health finding "Billing module changes in every commit" shows its issue closed and its pull request merged, instead of "new" and its stage

  # #847: with the interface in Português (Brasil) the Health tab's facts read in Portuguese: the excluded files'
  # line (nothing excluded in this project), the complexity line (JavaScript measured inside the app, Python not
  # without lizard, as in the #385 scenarios: skipped on a machine with lizard) and the quality gate's chips (no
  # gate configured). The texts below are the English ones the owner found left on the tab.
  @issue-847
  Scenario: With the interface in Português (Brasil), the Health tab's excluded files, complexity and quality gate read in Portuguese
    Given the complexity tool lizard is not installed on this machine
    And the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and no architecture report
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    And I open "Projetos" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Qualidade" project tab
    Then the Health tab shows none of these English texts:
      | Excluídos: nothing                                           |
      | Complexity: measured for JavaScript; not measured for Python |
      | Complexity · missing                                         |
      | Coverage · missing                                           |
      | Duplication · missing                                        |
