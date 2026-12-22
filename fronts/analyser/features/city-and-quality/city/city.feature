@screen-city-and-quality-city
Feature: A project's City draws its code as a city, with its analysis, its modes and its panels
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

  @issue-372 @issue-381
  Scenario: "Analyze this project" shows its estimate and starts the project map run with no confirmation and no gate
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and no project map
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab offers the "Analyze this project" button
    And the "Analyze this project" button shows its cost estimate or says there is none yet
    And no project map run has started
    When I click "Analyze this project" on the city
    Then a project map run has started
    And the project map run waits at no gate

  @issue-372 @issue-730
  Scenario: A project with a saved map offers the action as a refresh and starts nothing on its own
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a project map that covers both files
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab offers the "Analyze again" button
    And the City tab does not advise refreshing the map
    And no project map run has started

  @issue-372
  Scenario: The City advises refreshing the map when files match no district and a new top-level folder appears
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a project map that only covers the JavaScript file
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab advises refreshing the map
    And the City tab offers the "Analyze this project" button
    And no project map run has started

  @issue-429 @issue-556
  Scenario: After a run the impact card names the source of each hit and miss and compares issues with and without the section
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan
    And the backlog of "billing-service" has the open issue "Round the export totals" whose body cites "tools/export.py"
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body is:
      """
      The discount is applied twice.

      ## Expected files
      - `src/billing.js`: the discount rule lives here
      - `tools/export.py`: the export repeats the rule
      """
    And a finished run of "billing-service" for the issue "Round the export totals" changed "src/billing.js"
    And a finished run of "billing-service" for the issue "Change the discount rule" changed "src/billing.js"
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Board as a list
    And I click "Show on the map" on the Backlog issue "Round the export totals"
    Then the city impact card shows the hit rate of the run
    When I close the city modal
    And I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Board as a list
    And I click "Show on the map" on the Backlog issue "Change the discount rule"
    Then the city impact card credits the hit "src/billing.js" to "Expected files"
    And the city impact card credits the miss "tools/export.py" to "Expected files"
    And the city impact card gives an average hit rate of 50% with an Expected files section and 0% without

  # In the city modal (#430) the mode's Close closes the modal, back to the Backlog under it (#556).
  @issue-440 @issue-556
  Scenario: Closing an issue's impact preview goes back to the Backlog and leaves no impact behind on the city
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js"
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Board as a list
    And I click "Show on the map" on the Backlog issue "Change the discount rule"
    Then the city is in the "Issue impact" mode titled "Issue #1"
    And the city impact header names the issue "Change the discount rule"
    And the city legend has the "Cited in the issue" row
    When I close the city's mode
    Then no city modal is open
    And the Backlog screen is shown
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the city is in the "Explore" mode titled "billing-service"
    And the city shows no "Impact preview" panel
    And the city shows the "Most connected" panel
    And the city legend has no "Cited in the issue" row

  # City panels (#441): every panel has a chevron that minimizes it to its title row and expands it with
  # its content as it was; the legend closes and a small "Legend" button brings it back; what is
  # minimized is remembered per mode.
  @issue-441
  Scenario: A minimized panel keeps only its title row and expands with its content as it was
    Given the app is open
    And the workspace has a git project "shop" tagged "1.1.0", "1.1.1" and "1.1.2" that shipped the release "1.1.2" with the issues "#12" and "#13"
    When I open "Releases" in the sidebar
    And I choose the project "shop" beside the menu
    And I click "Show on the map" on the release "1.1.2"
    And I pick the issue "#12" in the release's issue filter
    Then the city release header counts 1 added, 0 changed and 0 removed
    When I minimize the city's "Release" panel
    Then the city's "Release" panel shows only its title row
    When I expand the city's "Release" panel
    Then the city's "Release" panel is expanded
    And the release's issue filter still shows "#12"
    And the city release header counts 1 added, 0 changed and 0 removed

  # In the city modal (#430) the mode's Close closes the modal, so the side bar is reachable again (#556).
  @issue-441 @issue-556
  Scenario: A panel minimized in the release mode is still minimized when a release opens again, not in Explore
    Given the app is open
    And the workspace has a git project "shop" tagged "1.1.0", "1.1.1" and "1.1.2" that shipped the release "1.1.2" with the issues "#12" and "#13"
    When I open "Releases" in the sidebar
    And I choose the project "shop" beside the menu
    And I click "Show on the map" on the release "1.1.2"
    And I minimize the city's "Release" panel
    And I close the city's mode
    Then no city modal is open
    When I open "Projects" in the sidebar
    And I open the project "shop" from the Projects screen
    And I open the "City" project tab
    Then the city is in the "Explore" mode titled "shop"
    And the city's "Most connected" panel is expanded
    When I open "Releases" in the sidebar
    And I choose the project "shop" beside the menu
    And I click "Show on the map" on the release "1.1.2"
    Then the city is in the "Release" mode titled "Release 1.1.1 → 1.1.2"
    And the city's "Release" panel shows only its title row

  # #782: a plan that matches the code and its commit is current: the action is a quiet "Analyze again" with the
  # analysis's date and commit. A commit landed since then brings back the primary action with the reason.
  @issue-782
  Scenario: A current plan offers "Analyze again" as secondary with its date, and a new commit brings back the primary action
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file, a city plan and a saved architecture report
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab offers the "Analyze again" button
    And the City tab's analysis button is secondary
    And the "Analyze again" button shows its cost estimate or says there is none yet
    And the city says when "billing-service" was analyzed and at which commit
    When a new commit lands on "billing-service"
    And I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the city says "1 commit since the last analysis" with the analysis button next to it
    And the City tab offers the "Analyze this project" button
    And the City tab's analysis button is primary

  # #847: the "Most connected" panel ("Mais conectados") of a city whose drawn files import nothing from each other
  # (a JavaScript and a Python file) says so in one Portuguese sentence, not a Portuguese start with the English
  # reason glued after it.
  @issue-847
  Scenario: With the interface in Português (Brasil), the city's "Most connected" panel says in one Portuguese sentence that it has nothing to list
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    And I open "Projetos" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Cidade" project tab
    Then the city shows the "Most connected" panel
    And the city's "Most connected" panel says in one sentence that it has nothing to list, with none of these English texts:
      | import between the drawn files was found |
      | No connections to list                   |

  # ---- #221: the city's WebGL journeys ------------------------------------------------------------
  # The city draws with WebGL: these journeys run in the release lane (@webgl, software WebGL in
  # features/steps/fixtures.js), never on the WSL engine host. Each merges up to four scenarios of
  # #373, #374, #375, #381, #427, #429, #440, #441, #449, #450, #732 and #782 (the list is in the PR).
  # The demo project "demo-app" has no git repository and no city plan, so the city's project is the
  # seeded "billing-service" (src/billing.js in the district Billing of the zone Backend,
  # tools/export.py in Export of Tooling) with its own synced backlog and roadmap. Since #430 "Show on
  # the map" opens the city in a modal over the screen it was asked from (#556).

  @webgl @issue-373 @issue-381 @issue-374 @issue-441
  Scenario: The City tab draws the project as a city with its header and legend, expands over the window, and in Live says no agent is working
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab shows the project city
    And the city header names "billing-service" with 2 files, 2 zones and 2 districts
    When I colour the city by "Zone"
    Then the city legend lists "Backend" and "Tooling"
    When I close the city legend
    Then the city shows no legend but a "Legend" button
    When I bring the city legend back with its "Legend" button
    Then the city legend has the "Backend" row
    And the city legend has the "Tooling" row
    And the city shows no "Legend" button for the legend
    When I expand the city
    Then the city covers the whole window
    When I press Escape on the city
    Then the city is back inside the tab
    When I turn the city's Live switch on
    Then the city says "No agent is working on this project"

  # City v2 (#449): each file is a building of one of six kinds (shed, pavilion, hall, block, tower,
  # complex) instead of a plain box; its cards and the overlays behave as before. #782: the city draws its
  # labels only for what is pointed at. The window.ProjectCity.stats() of the city gives no building's
  # position on screen, so the search flies to the building first (its label must show), then the pointer
  # goes to the middle of the city, where the flight left it. Zone labels stay.
  @webgl @issue-449 @issue-782 @issue-427 @issue-556
  Scenario: The city draws each file as a building labelled only when pointed at, and "Show on the map" highlights the issue's building without counting a file the repository lacks
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan with the landmark "The till" on "src/billing.js"
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js" and "1792597401661-0000.json"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab shows the project city
    And the city header names "billing-service" with 2 files, 2 zones and 2 districts
    And the city draws its 2 files as buildings of the new kinds
    And the city shows no building or district labels
    When I search the city for "src/billing.js"
    Then the city card of "src/billing.js" names its district "Billing" and its zone "Backend" and offers "Open in Facts"
    And the city labels "src/billing.js" as "The till" in the district "Billing"
    When I close the city card
    Then pointing at the middle of the city shows the hover card of "src/billing.js"
    And the city labels "src/billing.js" as "The till" in the district "Billing"
    When I move the pointer off the city
    Then the city shows no building or district labels
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Board as a list
    And I click "Show on the map" on the Backlog issue "Change the discount rule"
    Then the city opens in a modal over the "Backlog" screen
    And the city impact header names the issue "Change the discount rule"
    And the city highlights the building "src/billing.js" and greys "tools/export.py"
    And the city impact header counts 1 file, in the district "Billing" and the zone "Backend"
    And the city lists no new file for the issue
    And the city impact header does not mention "1792597401661-0000.json"

  # City life (#450): a "City life" switch in the city header (a tree and a lamp) shows or hides the
  # trees, benches, lamps, cars and lamp pools without rebuilding the city, on by default in the City
  # tab; a "Glow" switch turns the bloom off. Two runs in progress change the same file (#374).
  @webgl @issue-450 @issue-374
  Scenario: City life and Glow switch off and on without rebuilding the city, and two runs changing the same file mark a collision risk that links to the Conflict map
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan
    And a run in progress of "billing-service" where the "developer" agent of step "implement" edits "src/billing.js"
    And a run in progress of "billing-service" where the "refactorer" agent of step "refactor" edits "src/billing.js"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab shows the project city
    And the "City life" switch of the city is on
    And the city shows its trees, benches, lamps and cars
    When I turn the "City life" switch of the city off
    Then the "City life" switch of the city is off
    And the city shows no trees, benches, lamps or cars
    And the city on screen is the same one, not rebuilt, with its 2 buildings
    When I turn the "City life" switch of the city on
    Then the "City life" switch of the city is on
    And the city shows its trees, benches, lamps and cars
    And the city on screen is the same one, not rebuilt, with its 2 buildings
    And the "Glow" switch of the city is on
    When I turn the "Glow" switch of the city off
    Then the "Glow" switch of the city is off
    And the city on screen is the same one, not rebuilt, with its 2 buildings
    When I turn the city's Live switch on
    Then the city shows the agent "developer · implement"
    And the city shows the agent "refactorer · refactor"
    And the city marks "src/billing.js" as a collision risk with a link to the Conflict map
    When I follow the city's link to the Conflict map
    Then the project tab "Conflict map" is selected

  # City modes (#440): the city is in one mode at a time (Explore by default, Live, Run replay, Issue
  # impact, Stage, Release); opening one replaces the previous one's layers, panels and legend rows; the
  # title names the mode. Runs of other projects are not shown (#374).
  @webgl @issue-440 @issue-374 @issue-449
  Scenario: The city opens in Explore titled with the project, and Live shows the agent at work on its building, not a run of another project
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan
    And a run in progress of "billing-service" where the "developer" agent of step "implement" edits "src/billing.js"
    And a run in progress of "demo-app" where the "tester" agent of step "write_tests" edits "src/billing.js"
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab shows the project city
    And the city is in the "Explore" mode titled "billing-service"
    And the city shows the "Most connected" panel
    And the city shows no "Agents at work" panel
    And the city's Live switch is off
    When I turn the city's Live switch on
    Then the city is in the "Live" mode titled "Live"
    And the city shows the "Agents at work" panel
    And the city shows the agent "developer · implement"
    And the city does not show the agent "tester · write_tests"
    And the city shows no collision risk
    And the city highlights the building "src/billing.js" and greys "tools/export.py"
    And the city shows no "Most connected" panel

  # #375, #427, #429: an issue's footprint on the map. The first issue's Expected files section is read
  # as its own source (#429); the second cites paths with line ranges, counted as the files they name
  # (#427). The release project "shop" is the tagged repository of
  # fronts/analyser/features/steps/release-city.steps.js; the city modal covers the side bar (#430), so it
  # is closed before the Releases screen opens (#556).
  # @serial: three cities and a release city drawn in software WebGL; next to the parallel lane it ran past the 180 s
  # scenario timeout on its last steps (2026-12-03)
  @webgl @issue-375 @issue-429 @issue-427 @issue-440 @issue-556 @serial
  Scenario: "Show on the map" opens an issue's expected footprint with its sources, counts line ranges as their files, and a release opened next shows the release mode alone
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body is:
      """
      The export in `tools/export.py` shows the old discount.

      ## Expected files
      - `src/billing.js`: the discount rule lives here
      - `src/refunds.js` (new): refunds get their own module
      """
    And the backlog of "billing-service" has the open issue "Round the export totals" whose body cites "src/billing.js:10-20", "tools/export.py:4–9" and "src/billing.js:30-32:4"
    And the workspace has a git project "shop" tagged "1.1.0", "1.1.1" and "1.1.2" that shipped the release "1.1.2" with the issues "#12" and "#13"
    And the backlog of "shop" has the open issue "Add the new module" whose body cites "src/new.js"
    And a run in progress of "shop" where the "developer" agent of step "implement" edits "src/edit.js"
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Board as a list
    And I click "Show on the map" on the Backlog issue "Change the discount rule"
    Then the city opens in a modal over the "Backlog" screen
    And the city impact header names the issue "Change the discount rule"
    And the city impact header counts 2 files, in the districts "Billing" and "Export" and the zones "Backend" and "Tooling"
    And the city impact header gives the share of the files in the Danger Zone as a percentage
    And the city lists "src/refunds.js" apart as a new file expected in "Billing"
    And the city legend lists "Expected files" and "Cited in the issue"
    And the city legend gives "Expected files" a colour of its own, apart from "Cited in the issue"
    When I close the city modal
    And I click "Show on the map" on the Backlog issue "Round the export totals"
    Then the city opens in a modal over the "Backlog" screen
    And the city impact header counts 2 files, in the districts "Billing" and "Export" and the zones "Backend" and "Tooling"
    And the city lists no new file for the issue
    When I close the city modal
    And I choose the project "shop" beside the menu
    And I open the Board as a list
    And I click "Show on the map" on the Backlog issue "Add the new module"
    Then the city is in the "Issue impact" mode titled "Issue #1"
    And the city legend has the "Cited in the issue" row
    When I close the city modal
    And I open "Releases" in the sidebar
    And I choose the project "shop" beside the menu
    And I click "Show on the map" on the release "1.1.2"
    Then the city opens in a modal over the "Releases" screen
    And the city is in the "Release" mode titled "Release 1.1.1 → 1.1.2"
    And the city release header compares "1.1.1" to "1.1.2"
    And the city shows no "Agents at work" panel
    And the city shows no "Most connected" panel
    And the city shows no "Impact preview" panel
    And the city legend has the "Added" row
    And the city legend has no "Cited in the issue" row

  # #375, #427: a stage's footprint. Both items cite src/billing.js with line ranges (one file, a
  # conflict); only the second cites tools/export.py.
  @webgl @issue-375 @issue-427 @issue-556
  Scenario: "Show the stage on the map" colours the stage's items and marks the file both cite with line ranges as a conflict
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a city plan
    And the backlog of "billing-service" has the open issue "Change the discount rule" whose body cites "src/billing.js:10-20"
    And the backlog of "billing-service" has the open issue "Round the export totals" whose body cites "src/billing.js:40–52" and "tools/export.py"
    And the roadmap of "billing-service" has the planned stage "Billing fixes" with the items "Change the discount rule" and "Round the export totals"
    When I open "Backlog" in the sidebar
    And I choose the project "billing-service" beside the menu
    And I open the Roadmap
    And I click "Show the stage on the map" on the roadmap stage "Billing fixes"
    Then the city opens in a modal over the "Roadmap" screen
    And the city legend lists "Change the discount rule" and "Round the export totals"
    And the city marks "src/billing.js" as a conflict of the stage
    And the city does not mark "tools/export.py" as a conflict of the stage

  # #373, #381, #732: a project with a saved report and no city plan shows its folders as a city with
  # "Analyze this project" and its estimate; once its folder is gone from this machine (moved aside while
  # its City is on screen, no reload) the City says why in the interface language and what to do, with no
  # cost estimate on a retry that cannot work.
  @webgl @issue-373 @issue-381 @issue-732
  Scenario: A project without a city plan shows its folders as a city with "Analyze this project", and in Português (Brasil) a project with no folder on this machine says so with no estimate
    Given the app is open
    And the workspace has a git project "billing-service" with a JavaScript and a Python file and a saved architecture report
    When I open "Projects" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "City" project tab
    Then the City tab shows the project city
    And the city header counts 2 files
    And the city offers "Analyze this project" with a cost estimate in US$
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    And I open "Projetos" in the sidebar
    And I open the project "billing-service" from the Projects screen
    And I open the "Cidade" project tab
    Then the City tab shows the project city
    And the city offers "Analisar este projeto" with a cost estimate in US$
    When the folder of the project "billing-service" is gone from this machine
    And I click "Analisar este projeto" on the city
    Then the city says the analysis failed with "O projeto não tem pasta nesta máquina", to clone the project again or to point its folder from the "Configurações" tab
    And the city's retry shows no cost estimate in US$

  # #732: "Analyze" on the City reads the project's own folder, not the window's cached project list. A project
  # the import just activated (#607: a local git repository, its file:// URL, no reload) analyses at once instead
  # of failing with "The project has no folder".
  @webgl @issue-732 @issue-607
  Scenario: A project just imported is analysed from its City without a "no folder" error
    Given the app is open
    And a local git repository of "one person with a develop branch" is ready to import
    When I open the new project import
    And I import the local repository by its address
    And I go on to what the import understood
    And I confirm what the import understood
    And I go on with every answer already marked in the import
    And I activate the project in the import
    Then the project page of "Calendar App" is open
    When I open the "City" project tab
    Then the City tab shows the project city
    # Activate drew the map in the import's own background job, not as a run; the click below is the first run
    And no project map run has started
    When I click "Analyze again" on the city
    Then the city shows no analysis error
    And a project map run has started

  # #782: a project with more than half of its files not measured has no useful Quadrant, so it opens in Churn
  # and the legend says what is missing and why. 5 of the 6 files are Rust: 83%. With lizard on the machine the
  # Rust files are measured, so the scenario skips itself there, as the #385 ones do. The reload makes sure the
  # owner's choice is kept, not just still in the open window.
  @webgl @issue-782
  Scenario: A mostly unmeasured project opens in Churn, says what is not measured, and going back to Quadrant is kept
    Given the complexity tool lizard is not installed on this machine
    And the app is open
    And the workspace has a git project "engine-782" with mostly Rust files, a city plan and a saved architecture report
    When I open "Projects" in the sidebar
    And I open the project "engine-782" from the Projects screen
    And I open the "City" project tab
    Then the City tab shows the project city
    And the city is coloured by "Churn"
    And the city legend says "83% not measured: Rust needs clippy or rust-code-analysis"
    And the city legend says it opened in Churn because most files are not measured
    And the city legend says how to get "clippy"
    And the city offers to colour by "Quadrant"
    When I accept the city's offer to colour by "Quadrant"
    Then the city is coloured by "Quadrant"
    And the city legend says "83% not measured: Rust needs clippy or rust-code-analysis"
    And the city offers to colour by "Churn"
    When I reload the app
    And I open "Projects" in the sidebar
    And I open the project "engine-782" from the Projects screen
    And I open the "City" project tab
    Then the City tab shows the project city
    And the city is coloured by "Quadrant"
