// @ts-check
// The entry of the front module base/design-kit (#246): the page globals it offers to the other modules,
// each with its JSDoc. Types only: no page loads this file (scripts/front-page.js loads a workspace's root
// files and views/<view>/, nothing deeper). The checker (jsconfig.pages.json) types each offered global
// from the script that defines it; another module reading a global this entry does not offer fails the
// `layers` rule of npm run check (scripts/layers.js). How a module offers a global:
// docs/agents/renderer/loading-and-composition.md.
/* eslint no-unused-vars: 0 */

/** The globals base/design-kit offers (dom.js, command-hint.js, toast.js). */
const DesignKitEntry = {
  /** The first element matching a CSS selector (document.querySelector). */
  $,
  /** Whether a suggested command can run here (the browser UI may run on another computer, #319). */
  canRunCommands,
  /** Hides a modal by its selector. */
  closeModal,
  /** A CLI command shown as code with its copy and run buttons (a sign-in confirmed with fitting words, #319). */
  commandHint,
  /** The app's confirm modal: resolves true on yes (`tone`, `command` and the labels as options). */
  confirmDialog,
  /** An ISO date as a short local date and time, in the interface language and the workspace's time zone. */
  dateOf,
  /** The readable message of an error (or of a thrown value). */
  errMsg,
  /** A value escaped for HTML text and attributes. */
  esc,
  /** A cost in dollars in the interface language ('—' without one; `approx` prefixes ≈). */
  fmtCost,
  /** A duration in milliseconds as people read it ("3 m 20 s"). */
  fmtDur,
  /** A number in the interface language's format. */
  fmtNum,
  /** How long ago, in the interface language: just now, N min ago, N h ago, else the local date. */
  fmtRelative,
  /** Whether an error message says the engine lacks the channel (an older engine). */
  missingChannel,
  /** Calls `fn` when a suggested command's terminal exits (#319). */
  onSuggestedCommandExit,
  /** Shows a modal by its selector. */
  openModal,
  /** Runs a suggested command in the dock: resolves to its tab, or null (#319). */
  runSuggestedCommand,
  /** Closes the toast now, its countdown included (#388). */
  hideToast,
  /** Shows a toast: title, detail, the run and gate it is about, an optional action. */
  showToast,
  /** An ISO date's local time, in the workspace's time zone (#273). */
  timeOf,
  /** Calls `fn` once, when the dock tab's process exits or the tab is closed (#920). */
  followTabEnd,
  /** The locale numbers, costs and dates are shown in: the interface language's, English stays en-US (#329). */
  uiLocale,
};
