// @ts-check
// The project module's public entry (#178): what other modules may use of packages/engine/domains/project/.
// Each export is read from its file when it is first used; its types are the implementation's (typeof
// import), the module's contract, hashed by `npm run contract` and checked by test/project/contract.test.js.
// Other modules still require its files directly: those deep imports are counted in scripts/deep-imports.json
// and may only go down (scripts/layers.js).

module.exports = {
  /**
   * The quality and architecture facts of a project's folder (lizard when installed) (#600).
   * @returns {typeof import('./architecture-facts')}
   */
  get architectureFacts() { return require('./architecture-facts'); },
  /**
   * The main language of a project's folder.
   * @returns {typeof import('./project-inputs').detectLanguage}
   */
  get detectLanguage() { return require('./project-inputs').detectLanguage; },
  /**
   * Where a project's documents live.
   * @returns {typeof import('./docs-location').docsLocation}
   */
  get docsLocation() { return require('./docs-location').docsLocation; },
  /**
   * What git tells of a repository's people and of how its changes land (#581, #844, #599).
   * @returns {typeof import('./git-history')}
   */
  get gitHistory() { return require('./git-history'); },
  /**
   * The project panel's grades, A to E, from the analyses' facts, with three suggestions (#597).
   * @returns {typeof import('./project-grades').gradeProject}
   */
  get gradeProject() { return require('./project-grades').gradeProject; },
  /**
   * The files and lines of a conflict map that many runs change (#150, #307).
   * @returns {typeof import('./conflict-map').hotSpots}
   */
  get hotSpots() { return require('./conflict-map').hotSpots; },
  /**
   * The import's readings by code and what each import question waits for (#599).
   * @returns {typeof import('./import-readings')}
   */
  get importReadings() { return require('./import-readings'); },
  /**
   * Keeps on the project's record whether its import's dependency install failed and is still open (#1017).
   * @returns {typeof import('./projects').keepInstallFailure}
   */
  get keepInstallFailure() { return require('./projects').keepInstallFailure; },
  /**
   * Keeps what a probe checked and adjusted on the project's record (#627).
   * @returns {typeof import('./projects').keepProbeState}
   */
  get keepProbeState() { return require('./projects').keepProbeState; },
  /**
   * The entries of a lock file's packages.
   * @returns {typeof import('./lock-entries').lockEntries}
   */
  get lockEntries() { return require('./lock-entries').lockEntries; },
  /**
   * The project map's facts by code: its files, folders and manifests, no model (#600).
   * @returns {typeof import('./project-map').mapFacts}
   */
  get mapFacts() { return require('./project-map').mapFacts; },
  /**
   * The message of a project whose base branch is unknown (#579).
   * @returns {typeof import('./project-inputs').noBaseBranch}
   */
  get noBaseBranch() { return require('./project-inputs').noBaseBranch; },
  /**
   * The branch a project works on: its saved Base branch, else its folder's default branch, or null (#579).
   * @returns {typeof import('./project-inputs').projectBaseBranch}
   */
  get projectBaseBranch() { return require('./project-inputs').projectBaseBranch; },
  /**
   * projectBaseBranch read synchronously with the caller's git reader (#579).
   * @returns {typeof import('./project-inputs').projectBaseBranchNow}
   */
  get projectBaseBranchNow() { return require('./project-inputs').projectBaseBranchNow; },
  /**
   * A project's work and production branches, and whether they are two (#588).
   * @returns {typeof import('./project-branches').projectBranches}
   */
  get projectBranches() { return require('./project-branches').projectBranches; },
  /**
   * A project's platform: its linked repository's, else its `origin` host's, or null (#579).
   * @returns {typeof import('./project-inputs').projectPlatformOf}
   */
  get projectPlatformOf() { return require('./project-inputs').projectPlatformOf; },
  /**
   * The import's one short AI turn on the README: what the project is for, read as data, its cost recorded (#582).
   * @returns {typeof import('./project-says-turn')}
   */
  get projectSaysTurn() { return require('./project-says-turn'); },
  /**
   * A project's manifest (.craftorio/project.yaml).
   * @returns {typeof import('./project-manifest').readManifest}
   */
  get readManifest() { return require('./project-manifest').readManifest; },
  /**
   * A project of the workspace, or null.
   * @returns {typeof import('./projects').readProject}
   */
  get readProject() { return require('./projects').readProject; },
  /**
   * A project's grades from what the workspace's analyses already keep (#597).
   * @returns {typeof import('./project-grades').readProjectGrades}
   */
  get readProjectGrades() { return require('./project-grades').readProjectGrades; },
  /**
   * Where a run starts, lands and is brought afterwards: an urgent fix from and to production (#588).
   * @returns {typeof import('./project-branches').runBranches}
   */
  get runBranches() { return require('./project-branches').runBranches; },
  /**
   * The import's answers compared with what the probe saw: adjust, undo, check (#601).
   * @returns {typeof import('./said-and-seen')}
   */
  get saidAndSeen() { return require('./said-and-seen'); },
  /**
   * A project's id from its name.
   * @returns {typeof import('./projects').slugify}
   */
  get slugify() { return require('./projects').slugify; },
  /**
   * A folder's project subfolders (dot folders and node_modules aside) a predicate keeps.
   * @returns {typeof import('./npm-workspaces').subfolders}
   */
  get subfolders() { return require('./npm-workspaces').subfolders; },
  /**
   * Changes a project's saved settings (#627).
   * @returns {typeof import('./projects').updateProject}
   */
  get updateProject() { return require('./projects').updateProject; },
  /**
   * A run's inputs with the repository's language.
   * @returns {typeof import('./project-manifest').withRepositoryLanguage}
   */
  get withRepositoryLanguage() { return require('./project-manifest').withRepositoryLanguage; },
  /**
   * The npm workspaces' folders of a project.
   * @returns {typeof import('./npm-workspaces').workspaceFolders}
   */
  get workspaceFolders() { return require('./npm-workspaces').workspaceFolders; },
};
