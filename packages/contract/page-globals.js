// @ts-check
// Types only, no page loads this file: the globals the page scripts share without a module (#52), so
// a screen can opt in to the type checker. A `var` of a script is a global for the checker, also as
// `window.X`. A module of packages/shared has its own type; a front module with an entry (#246,
// fronts/modules.json `entry`) types the globals it offers from its entry, below; another kit's or
// front's global has none yet (any) until its file opts in. Add a global here when a screen that opts in
// uses it. Only the page scripts see these names and the browser's: jsconfig.pages.json, not jsconfig.json.
/* eslint no-unused-vars: 0 */

// ---- packages/shared ----
/** @type {typeof import('../shared/architecture-facts-view')} */
var ArchitectureFactsView;
/** @type {typeof import('../shared/chain-model')} */
var ChainModel;
/** @type {typeof import('../shared/default-workflow')} */
var DefaultWorkflow;
/** @type {typeof import('../shared/release-version')} */
var ReleaseVersion;
/** @type {typeof import('../shared/display-name').displayName} */
var displayName;
/** @type {typeof import('../shared/i18n')} */
var I18n;
/** @type {typeof import('../shared/import-rules')} */
var ImportRules;
/** @type {typeof import('../shared/issue-types')} */
var IssueTypes;
/** @type {typeof import('../shared/mockup-model')} */
var MockupModel;
/** @type {typeof import('../shared/onboarding-model')} */
var OnboardingModel;
/** @type {typeof import('../shared/oracle-advice-contract')} */
var OracleAdviceContract;
/** @type {typeof import('../shared/oracle-ready-answers')} */
var OracleReadyAnswers;
/** @type {typeof import('../shared/platforms/github')} */
var PlatformGitHub;
/** @type {typeof import('../shared/platforms/gitlab')} */
var PlatformGitLab;
/** @type {typeof import('../shared/platforms')} */
var Platforms;
/** @type {typeof import('../shared/providers')} */
var Providers;
/** @type {typeof import('../shared/roadmap-model')} */
var RoadmapModel;
/** @type {typeof import('../shared/roadmap-summary')} */
var RoadmapSummary;
/** @type {typeof import('../shared/run-inputs')} */
var RunInputs;
/** @type {typeof import('../shared/run-progress-model')} */
var RunProgress;
/** @type {typeof import('../shared/security-review')} */
var SecurityReview;
/** @type {typeof import('../shared/session-cost')} */
var SessionCost;
/** @type {typeof import('../shared/setup-model')} */
var SetupModel;
/** @type {typeof import('../shared/i18n').t} */
var t;
/** @type {typeof import('../shared/time-zone')} */
var TimeZone;
/** @type {typeof import('../shared/tool-labels')} */
var ToolLabels;

// ---- the engine's channels (apps/desktop/host/preload.js, apps/web/renderer/api-http.js) ----
/** @type {Record<string, (...args: any[]) => any>} */
var api;

// ---- the front modules' entries (#246): the globals each offers, typed from its entry ----
// Each offered global keeps the type of the script that defines it; a module's public globals as one
// type, e.g. `RunKitGlobals['runLabel']` (an entry offering a name no script defines fails here).
/** @typedef {typeof DesignKitEntry} DesignKitGlobals */
/** @typedef {typeof FrameEntry} FrameGlobals */
/** @typedef {typeof RunKitEntry} RunKitGlobals */
/** @typedef {typeof PageApiEntry} PageApiGlobals */
/** @typedef {typeof BacklogEntry} BacklogGlobals */
/** @typedef {typeof RunScreenEntry} RunScreenGlobals */
/** @typedef {typeof RoadmapEntry} RoadmapGlobals */
/** @typedef {typeof DiscoveryEntry} DiscoveryGlobals */
/** @typedef {typeof CityAndQualityEntry} CityAndQualityGlobals */

// ---- the UI kit and the fronts (no types of their own yet) ----
/** @typedef {Record<string, any>} PageObject */
/** @typedef {(...args: any[]) => any} PageFunction */
/** @type {PageObject} */ var AccountsSettings; // packages/ui-kit/views/settings/settings-accounts.js
/** @type {PageObject} */ var Actions;
/** @type {PageObject} */ var ActivityLine;
/** @type {PageObject} */ var AgentChat;
/** @type {PageObject} */ var ArtifactsPanel;
/** @type {PageObject} */ var AgentColors;
/** @type {PageObject} */ var AgentLooks;
/** @type {PageObject} */ var AgentOverrides;
/** @type {PageObject} */ var AgentRequest;
/** @type {PageObject} */ var AgentsWindow;
/** @type {PageFunction} */ var analyticsContext;
/** @type {PageObject} */ var BacklogActions;
/** @type {PageObject} */ var BacklogIssueType;
/** @type {PageObject} */ var BacklogLive;
/** @type {PageObject} */ var BacklogNewIssue;
/** @type {PageObject} */ var BacklogOutside;
/** @type {PageObject} */ var BacklogPO;
/** @type {PageObject} */ var BacklogPoOptions;
/** @type {PageObject} */ var BacklogPoReorganize;
/** @type {PageObject} */ var BacklogRoadmap;
/** @type {PageObject} */ var BacklogSimulated;
/** @type {PageFunction} */ var builderContext;
/** @type {PageObject} */ var ChainPicker;
/** @type {PageObject} */ var CurrentProject;
/** @type {PageObject} */ var Dialog;
/** @type {PageObject} */ var DiscoveryColumns;
/** @type {PageObject} */ var DocsList;
/** @type {PageObject} */ var Estimates;
/** @type {PageObject} */ var FileView;
/** @type {PageObject} */ var GateOracle;
/** @type {PageObject} */ var Icons;
/** @type {PageObject} */ var InboxIssueType;
/** @type {PageObject} */ var LiveTurn;
/** @type {PageObject} */ var Menu;
/** @type {PageObject} */ var MockupsActions;
/** @type {PageObject} */ var MockupsDesigner;
/** @type {PageObject} */ var MockupsFreeze;
/** @type {PageObject} */ var MockupsKit;
/** @type {PageObject} */ var MockupsKitDrawer;
/** @type {PageObject} */ var MockupsLink;
/** @type {PageObject} */ var MockupsShell;
/** @type {PageObject} */ var MockupsToolbar;
/** @type {PageFunction} */ var openSupervisorChat;
/** @type {PageObject} */ var NavGroups;
/** @type {PageObject} */ var OracleChat;
/** @type {PageObject} */ var OracleChatModel;
/** @type {PageObject} */ var PageBoot;
/** @type {PageObject} */ var PasteImage;
/** @type {PageObject} */ var PoQueue;
/** @type {PageObject} */ var PrCard;
/** @type {PageObject} */ var ProjectCityAgents;
/** @type {PageObject} */ var ProjectCityImpact;
/** @type {PageObject} */ var ProjectCityRelease;
/** @type {PageObject} */ var ProjectConflictMap;
/** @type {PageObject} */ var ProjectHealth;
/** @type {PageObject} */ var ProjectImport;
/** @type {PageFunction} */ var ProjectImportAnswers;
/** @type {PageFunction} */ var ProjectImportCosts;
/** @type {PageObject} */ var ProjectImportDiagrams;
/** @type {PageFunction} */ var ProjectImportDocs;
/** @type {PageFunction} */ var ProjectImportFolder;
/** @type {PageFunction} */ var ProjectImportNewFolder;
/** @type {PageFunction} */ var ProjectImportQuestions;
/** @type {PageFunction} */ var ProjectImportRepos;
/** @type {PageFunction} */ var ProjectImportScreens;
/** @type {PageFunction} */ var ProjectImportSummary;
/** @type {PageFunction} */ var ProjectImportTerminal;
/** @type {PageObject} */ var ProjectImportTray;
/** @type {PageFunction} */ var ProjectImportWorkflows;
/** @type {PageObject} */ var ProbeStart; // packages/ui-kit/probe-start.js (#627: the probe's words, choice and start)
/** @type {PageObject} */ var ProjectProbe; // fronts/analyser/views/project/project-probe.js (#627: the Probe screen)
/** @type {PageObject} */ var ProjectSecurity;
/** @type {PageObject} */ var ProjectSecurityFile;
/** @type {PageObject} */ var ProjectSecurityView;
/** @type {PageObject} */ var ProjectSettingsHow;
/** @type {PageObject} */ var ProjectSettingsTypes;
/** @type {PageObject} */ var ProjectsView;
/** @type {PageObject} */ var PullsActions;
/** @type {PageObject} */ var PullsCraftorioReview;
/** @type {PageObject} */ var PullsDiff;
/** @type {PageObject} */ var PullsPreview;
/** @type {PageObject} */ var PullsReviewAs;
/** @type {PageObject} */ var PullsView;
/** @type {PageObject} */ var Question;
/** @type {any} */ var SetupRows;
/** @type {PageFunction} */ var refreshBacklog;
/** @type {PageObject} */ var ReleaseName;
/** @type {PageObject} */ var ReleasesSource; // fronts/build/views/releases/releases-source.js (#270)
/** @type {PageFunction} */ var renderSupervisorFab;
/** @type {PageObject} */ var LastState; // packages/ui-kit/last-state.js (#657: what a list showed last)
/** @type {PageObject} */ var RunQueue; // packages/ui-kit/run-queue.js (#424: the sidebar's queue indicator)
/** @type {PageObject} */ var RunsBoard; // fronts/build/views/workflows/workflows-runs.js (Workflows › Runs)
/** @type {PageObject} */ var RunsBoardData; // fronts/build/views/workflows/workflows-runs-data.js
/** @type {PageObject} */ var RoadmapBaseNotice;
/** @type {PageObject} */ var RoadmapFiles; // fronts/build/views/backlog/backlog-roadmap-base-files.js (#640)
/** @type {PageObject} */ var RoadmapMergeWait;
/** @type {PageObject} */ var RoadmapMeters;
/** @type {PageObject} */ var RoadmapPrCard;
/** @type {PageObject} */ var RoadmapTestStage;
/** @type {PageObject} */ var Robots;
/** @type {PageObject} */ var RunChatModel;
/** @type {PageObject} */ var RunAccounts;
/** @type {PageObject} */ var RunActivity;
/** @type {PageObject} */ var RunActivityModel;
/** @type {PageObject} */ var RunDeliveries;
/** @type {PageObject} */ var RunDiagnostics;
/** @type {PageObject} */ var DiffViewer;
/** @type {PageObject} */ var DiffViewerModel;
/** @type {PageObject} */ var RunMetrics;
/** @type {PageObject} */ var RunOverview;
/** @type {PageObject} */ var RunTimeline;
/** @type {PageObject} */ var Select;
/** @type {PageObject} */ var SessionsView;
/** @type {PageObject} */ var SettingsAccountsActions; // packages/ui-kit/views/settings/settings-accounts-actions.js
/** @type {PageObject} */ var SettingsAccountsAdd; // packages/ui-kit/views/settings/settings-accounts-add.js
/** @type {PageObject} */ var SettingsAccountsDistribution; // packages/ui-kit/views/settings/settings-accounts-distribution.js
/** @type {PageObject} */ var SettingsAccountsExclusive; // packages/ui-kit/views/settings/settings-accounts-exclusive.js
/** @type {PageObject} */ var SettingsAccountsExclusiveBanner; // packages/ui-kit/views/settings/settings-accounts-exclusive-banner.js
/** @type {PageObject} */ var SettingsAccountsUsage; // packages/ui-kit/views/settings/settings-accounts-usage.js
/** @type {PageObject} */ var SettingsAccountsV2; // packages/ui-kit/views/settings/settings-accounts-v2.js
/** @type {PageObject} */ var SettingsExperimental; // packages/ui-kit/views/settings/settings-experimental.js
/** @type {PageObject} */ var StatusPill;
/** @type {PageFunction} */ var supervisorChatBusy;
/** @type {PageFunction} */ var supervisorScreenContext;
/** @type {PageObject} */ var ViewRegistry;
/** @type {PageObject} */ var WorkflowInputs;
/** @type {PageObject} */ var WorkflowTiles;
