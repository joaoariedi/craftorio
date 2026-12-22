@screen-settings-general
Feature: Settings › General and About: time zone, languages, workspace folder and sandbox
  Settings save as soon as a choice is made, and the choice survives a reload.

  # Settings › General has a "Time zone" select (data-testid="settings-time-zone") of IANA zones, the
  # computer's zone until one is chosen, saved as `timeZone` in the workspace's settings (#273). A
  # design-system select with more than 10 options opens a list with a search box (data-testid=
  # "select-search", role="searchbox"); typing filters the listed options (#383). The "Language" group
  # (data-testid="settings-language") holds an "AI agents" select (language.agents, #327) and an "Issues"
  # select (language.issues, its help tied with aria-describedby, #328); both default to the interface's
  # language, named: "Same as the interface (English)" in E2E (#424, #110).
  # #332: the group also holds a "Documents" select (aria-label "Documents"), the language the Documents editor shows
  # an item's documents in, set once; it defaults to the interface's language like the others. Assumed: it lists
  # only the languages a document is kept in (English and Português (Brasil)), after the default option.
  # #412: the menu's entries take one line each, so its 11 sections show without scrolling in the app's
  # 1400x900 window (the size the app opens at in E2E); each section's header says changes are saved
  # automatically.
  # #503: Settings draws its icons with the UI kit's icon set
  # #984: the menu is the sidebar's; the page has none of its own
  @issue-273 @issue-327 @issue-328 @issue-383 @issue-332 @issue-412 @issue-503 @issue-984
  Scenario: The languages and the time zone are the interface's and the computer's until chosen; the time zone is kept and its list has a search box
    Given the app is open
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    Then the General settings show a "Language" group
    And the "AI agents" language is "Same as the interface (English)"
    And the "AI agents" language list offers "Same as the interface (English), English, Português (Brasil), Español, Français, Deutsch, Italiano, 日本語, 中文, 한국어"
    And the "Issues" language is "Same as the interface (English)"
    And the "Issues" language list offers "Same as the interface (English), English, Português (Brasil), Español, Français, Deutsch, Italiano, 日本語, 中文, 한국어"
    And the "Issues" language's help names issues, PR/MR descriptions and commit messages
    And the "Documents" language is "Same as the interface (English)"
    And the "Documents" language list offers "Same as the interface (English), English, Português (Brasil)"
    And the time zone is the computer's time zone
    And the time zone list offers "Asia/Tokyo"
    And the time zone list offers "America/Sao_Paulo"
    When I choose the time zone "Asia/Tokyo"
    Then the workspace settings keep the time zone "Asia/Tokyo"
    When I reload the app
    And I open "Settings" in the sidebar
    And I open the "General" settings tab
    Then the time zone is "Asia/Tokyo"
    When I search the time zone list for "Tokyo"
    Then the time zone list shows "Asia/Tokyo"
    And the time zone list hides "Europe/London"
    And in a 1400x900 window the Settings menu shows "General, Interface, Notifications, Agents & CLIs, Execution, Backlog and roadmap, Budget, Oracle, Data and cache, Advanced, About" without scrolling
    And the "General" settings section is open and says changes are saved automatically
    And Settings offers its sections only in the sidebar, with "General" open and nothing cut sideways
    And every icon on the screen comes from the kit

  # #412: a labelled "Search settings" field (role="searchbox") finds a setting by its name across the
  # sections and opens its section with the setting in view; a name no setting has shows an empty state
  # (data-testid="settings-search-empty"). Settings opens on General, so "Developer mode" (Advanced) is in
  # another section. Assumed: Enter opens the best match's section (a search that opens as you type takes
  # the Enter too). One scenario for both cases: one app launch.
  # The first two searches start from a fresh visit (General open): About's release check and Notifications'
  # phone page are drawn only when their section opens, and the search still finds them (#412 review).
  # #984: at the narrowest supported width, typing lists the sections holding a match and one opens by keyboard,
  # with the sidebar and without it. While the sidebar is collapsed a compact select on the page
  # (data-testid="settings-nav-select") offers the 11 sections in the sidebar's groups; it goes when the sidebar
  # returns, the open section unchanged. Listing "" is an empty list: with a name no setting has, the empty state
  # shows; with an empty field, it does not.
  # Budget (shell/settings-general): stepDefinitions raised 54 -> 58 for #984: +5 phrases no definition of the suite
  # says (the sections are only in the sidebar or the compact select; the search lists the sections; a result opened
  # by keyboard; collapse / expand the sidebar, build/projects'; the app open in a given window, build's), -1 merged
  # ("Settings search says no setting matches" is the search that lists ""). The title keeps #412's words: the #984 steps walk the same path.
  @issue-412 @issue-984
  Scenario: Searching Settings by a setting's name opens its section with the setting in view; a name no setting has shows an empty state
    Given the app is open in a 1100x900 window
    When I open "Settings" in the sidebar
    And I search Settings for "Check for new releases"
    Then the "About" settings section is open and says changes are saved automatically
    And the "Check for new releases" setting is in view
    When I search Settings for "Serve the gates page"
    Then the "Notifications" settings section is open and says changes are saved automatically
    And the "Serve the gates page" setting is in view
    When I search Settings for "Developer mode"
    Then the "Advanced" settings section is open and says changes are saved automatically
    And the "Developer mode" setting is in view
    And the Settings search for "no such setting xyz" lists the sections ""
    And the Settings search for "Live roadmap" lists the sections "Backlog and roadmap, Budget"
    When I open "Budget" from the Settings search results by keyboard
    Then the "Budget" settings section is open and says changes are saved automatically
    And the "Live roadmap daily budget in USD" setting is in view
    And the Settings search for "" lists the sections ""
    And Settings offers its sections only in the sidebar, with "Budget" open and nothing cut sideways
    When I collapse the sidebar
    Then Settings offers its sections only in the compact select, with "Budget" open and nothing cut sideways
    When I open the "Agents & CLIs" settings tab
    Then the "Agents & CLIs" settings section is open and says changes are saved automatically
    And the Settings search for "Developer mode" lists the sections "Advanced"
    When I open "Advanced" from the Settings search results by keyboard
    Then the "Advanced" settings section is open and says changes are saved automatically
    And the "Developer mode" setting is in view
    And the Settings search for "" lists the sections ""
    When I expand the sidebar
    Then Settings offers its sections only in the sidebar, with "Advanced" open and nothing cut sideways

  # A run started at 01:14 UTC: 22:14 in São Paulo (UTC-3), 10:14 in Tokyo (UTC+9). The run list's
  # "started" time is data-testid="run-list-started" in its row (#273), and names the zone it is in in its
  # tooltip ("with the zone in tooltips where it matters").
  # #332: the documents language chosen is kept like the others
  @issue-273 @issue-327 @issue-328 @issue-332
  Scenario: The languages chosen for the AI agents, for issues and for documents are kept after a reload, and the run list shows a run's start in the chosen time zone
    Given the app is open
    And the demo workspace gains a finished run "tzr00273" started at "01:14" UTC three days ago
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "AI agents" language
    And I choose "Español" as the "Issues" language
    And I choose "Português (Brasil)" as the "Documents" language
    And I open "Runs" in the sidebar
    And I reload the app
    And I open "Settings" in the sidebar
    And I open the "General" settings tab
    Then the "AI agents" language is "Português (Brasil)"
    And the "Issues" language is "Español"
    And the "Documents" language is "Português (Brasil)"
    When I choose the time zone "America/Sao_Paulo"
    And I open "Runs" in the sidebar
    And I search the runs for "tzr00273"
    Then the run "tzr00273" shows it started at "22:14"
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose the time zone "Asia/Tokyo"
    And I open "Runs" in the sidebar
    And I search the runs for "tzr00273"
    Then the run "tzr00273" shows it started at "10:14"
    And the run "tzr00273"'s start time names the time zone "Asia/Tokyo" in its tooltip

  # #329: the "Interface" select (aria-label "Interface", the same in both catalogs) lists the languages
  # with a catalog. E2E runs in English. A change re-renders the window at once: no reload between the
  # choice and the checks. Portuguese labels: Settings → "Configurações", General → "Geral". #424: the AI
  # agents' "Same as the interface" option names the language it resolves to, in the interface language;
  # the select's name and the option's words are read from the catalogs
  # (features/steps/interface-language.steps.js); it follows a change of the interface language at once.
  @issue-329 @issue-424
  Scenario: The Interface language is English from the languages with a catalog; Português (Brasil) and back to English switch the text and the AI agents' default at once
    Given the app is open
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    Then the "Interface" language is "English"
    And the "Interface" language list offers "English, Português (Brasil)"
    When I choose "Português (Brasil)" as the "Interface" language
    Then Settings offers the "Geral" tab
    And the "AI agents" language reads "Same as the interface" naming "Português (Brasil)", in "Português (Brasil)"
    When I choose "English" as the "Interface" language
    Then the sidebar offers "Settings"
    And the sidebar no longer offers "Configurações"
    And Settings offers the "General" tab
    And Settings no longer offers the "Geral" tab
    And the "Interface" language is "English"
    And the "AI agents" language reads "Same as the interface" naming "English", in "English"
    And the "AI agents" language is "Same as the interface (English)"

  # #106: Settings › General › Workspace folder › Change… takes an empty folder or an existing Craftorio
  # workspace; a folder holding other files is refused with a message saying why, in the interface
  # language, and nothing is written into it. The native folder picker is stubbed in the main process
  # (dialog.showOpenDialog answers the scenario's folder). data-testid="settings-workspace-path" on the
  # folder shown and data-testid="workspace-folder-error" (role="alert") on the refusal. Steps:
  # features/steps/settings-workspace-folder.steps.js
  @issue-329 @issue-106
  Scenario: Português (Brasil) for the interface translates the sidebar and Settings at once, is kept, and the refusal of a folder with other files is in Portuguese
    Given the app is open
    And a folder that holds another project's files
    When I open "Settings" in the sidebar
    And I open the "General" settings tab
    And I choose "Português (Brasil)" as the "Interface" language
    Then the sidebar offers "Configurações"
    And the sidebar no longer offers "Settings"
    And Settings offers the "Geral" tab
    And Settings no longer offers the "General" tab
    When I reload the app
    And I open "Configurações" in the sidebar
    Then Settings offers the "Geral" tab
    And the "Interface" language is "Português (Brasil)"
    When I change the workspace folder to the folder that holds another project's files
    Then Settings says the workspace folder must be empty or a Craftorio workspace, in Portuguese
    And the workspace folder shown is still the demo workspace
    And the folder that holds another project's files is exactly as it was

  # #476 (SEC-11): the Linux AppImage's launcher starts the app without Chromium's sandbox when the
  # system forbids it, and then sets CRAFTORIO_NO_SANDBOX=1 (the scenario sets it as the launcher
  # would). Settings › About then shows data-testid="settings-sandbox-warning": that the app runs
  # without the sandbox, with the documented alternative, the sysctl
  # kernel.apparmor_restrict_unprivileged_userns=0 (README, Install on Linux)
  @issue-476 @issue-106
  Scenario: Started normally, About shows no sandbox warning; a workspace folder with other files is refused and left as it was, an empty one is taken
    Given the app is open
    And a folder that holds another project's files
    And an empty folder
    When I open "Settings" in the sidebar
    And I open the "About" settings tab
    Then Settings shows no sandbox warning
    When I open the "General" settings tab
    And I change the workspace folder to the folder that holds another project's files
    Then Settings says the workspace folder must be empty or a Craftorio workspace, in English
    And the workspace folder shown is still the demo workspace
    And the folder that holds another project's files is exactly as it was
    When I change the workspace folder to the empty folder
    Then the workspace folder shown is the empty folder
    And Settings shows no workspace folder error

  @issue-476
  Scenario: Started without the Chromium sandbox, Settings › About warns and gives the alternative
    Given the app was started without the Chromium sandbox
    When I open "Settings" in the sidebar
    And I open the "About" settings tab
    Then Settings warns that the app runs without the sandbox
    And the sandbox warning mentions "kernel.apparmor_restrict_unprivileged_userns=0"
