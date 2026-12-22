// @ts-check
// The releases module's public entry (#176): what other modules may use of packages/engine/domains/releases/.
// A file outside the module requires this entry, never one of the module's files (scripts/layers.js, the
// deep-import rule). Each export is read from its file when it is first used, so requiring the entry loads no
// more than the old deep require did. Its types are the implementation's (typeof import), the module's contract.
// The engine (packages/engine/engine/) may not require a domain module, so its few deep requires stay listed in
// EXCEPTIONS of scripts/layers.js and counted by the deep-import ratchet.

module.exports = {
  /**
   * The base's commits since a tag with the issues they close or name (#686).
   * @returns {typeof import('./release-import').baseCommitsSince}
   */
  get baseCommitsSince() { return require('./release-import').baseCommitsSince; },
  /**
   * A shipped release run's summary file, made from its run when no review wrote one (#685).
   * @returns {typeof import('./release-summary').leaveRunSummary}
   */
  get leaveRunSummary() { return require('./release-summary').leaveRunSummary; },
  /**
   * Reads how a project releases today (tags, CI, platform releases) and the flow it matches.
   * @returns {typeof import('./release-analysis').analyzeReleaseProcess}
   */
  get analyzeReleaseProcess() { return require('./release-analysis').analyzeReleaseProcess; },
  /**
   * What each long-lived branch does, read from the merges: where work enters, where a version goes (#581).
   * @returns {typeof import('./branch-roles').branchRoles}
   */
  get branchRoles() { return require('./branch-roles').branchRoles; },
  /**
   * The branches the project's CI deploys from: a push to them runs a line that goes to the clients (#581).
   * @returns {typeof import('./release-analysis').deployBranches}
   */
  get deployBranches() { return require('./release-analysis').deployBranches; },
  /**
   * Whether the repository has a CI file a version tag starts (#687: a release waits for it).
   * @returns {typeof import('./release-analysis').ciOnTag}
   */
  get ciOnTag() { return require('./release-analysis').ciOnTag; },
  /**
   * The release flow the analysis suggests, with its reasons.
   * @returns {typeof import('./release-analysis').flowSuggestion}
   */
  get flowSuggestion() { return require('./release-analysis').flowSuggestion; },
  /**
   * The repository's tags, newest first.
   * @returns {typeof import('./release-city').listTags}
   */
  get listTags() { return require('./release-city').listTags; },
  /**
   * The tag a release comes after.
   * @returns {typeof import('./release-city').previousTag}
   */
  get previousTag() { return require('./release-city').previousTag; },
  /**
   * The Release city of a tag: the code changed since the previous one.
   * @returns {typeof import('./release-city').readReleaseCity}
   */
  get readReleaseCity() { return require('./release-city').readReleaseCity; },
  /**
   * The repository's latest commits.
   * @returns {typeof import('./release-city').recentCommits}
   */
  get recentCommits() { return require('./release-city').recentCommits; },
  /**
   * The project entry once its release flow is switched.
   * @returns {typeof import('./release-flow-templates').projectAfterFlowSwitch}
   */
  get projectAfterFlowSwitch() { return require('./release-flow-templates').projectAfterFlowSwitch; },
  /**
   * The release flows a project may follow.
   * @returns {typeof import('./release-flow-templates').RELEASE_FLOWS}
   */
  get RELEASE_FLOWS() { return require('./release-flow-templates').RELEASE_FLOWS; },
  /**
   * A release-flow template file's text.
   * @returns {typeof import('./release-flow-templates').templateText}
   */
  get templateText() { return require('./release-flow-templates').templateText; },
  /**
   * The tags that contain a commit.
   * @returns {typeof import('./release-import').containingTags}
   */
  get containingTags() { return require('./release-import').containingTags; },
  /**
   * Craftorio's release history with the project's existing releases merged in by tag.
   * @returns {typeof import('./release-import').mergeHistory}
   */
  get mergeHistory() { return require('./release-import').mergeHistory; },
  /**
   * The labels of issues as the platform has them (#686: an unsynced backlog's next release).
   * @returns {typeof import('./release-import').readIssueLabels}
   */
  get readIssueLabels() { return require('./release-import').readIssueLabels; },
  /**
   * The platform's releases of a repository.
   * @returns {typeof import('./release-import').readPlatformReleases}
   */
  get readPlatformReleases() { return require('./release-import').readPlatformReleases; },
  /**
   * The repository's release tags.
   * @returns {typeof import('./release-import').readTags}
   */
  get readTags() { return require('./release-import').readTags; },
  /**
   * Whether a tag name is already taken.
   * @returns {typeof import('./release-import').takenTag}
   */
  get takenTag() { return require('./release-import').takenTag; },
  /**
   * The Releases screen's overview of a project.
   * @returns {typeof import('./release-overview').buildOverview}
   */
  get buildOverview() { return require('./release-overview').buildOverview; },
  /**
   * #613: what a two-branch project's next version takes to production (commits, issues, what it leaves out).
   * @returns {typeof import('./release-production').whatGoesUp}
   */
  get whatGoesUp() { return require('./release-production').whatGoesUp; },
  /**
   * The release flow of each release workflow variant.
   * @returns {typeof import('./release-overview').FLOW_OF}
   */
  get FLOW_OF() { return require('./release-overview').FLOW_OF; },
  /**
   * The release flow a project follows.
   * @returns {typeof import('./release-overview').flowOf}
   */
  get flowOf() { return require('./release-overview').flowOf; },
  /**
   * The code statistics between two tags.
   * @returns {typeof import('./release-overview').readCodeBetweenTags}
   */
  get readCodeBetweenTags() { return require('./release-overview').readCodeBetweenTags; },
  /**
   * The commits since a tag.
   * @returns {typeof import('./release-overview').readCommitsSinceTag}
   */
  get readCommitsSinceTag() { return require('./release-overview').readCommitsSinceTag; },
  /**
   * The release candidates since the last stable release.
   * @returns {typeof import('./releases').candidatesSinceStable}
   */
  get candidatesSinceStable() { return require('./releases').candidatesSinceStable; },
  /**
   * Why the release history could not be read, or null.
   * @returns {typeof import('./releases').historyError}
   */
  get historyError() { return require('./releases').historyError; },
  /**
   * The release history as text.
   * @returns {typeof import('./releases').historyText}
   */
  get historyText() { return require('./releases').historyText; },
  /**
   * Holds a release candidate back.
   * @returns {typeof import('./releases').holdCandidate}
   */
  get holdCandidate() { return require('./releases').holdCandidate; },
  /**
   * The commits of the intents since a release.
   * @returns {typeof import('./releases').intentCommits}
   */
  get intentCommits() { return require('./releases').intentCommits; },
  /**
   * The intents shipped since a release.
   * @returns {typeof import('./releases').intentSince}
   */
  get intentSince() { return require('./releases').intentSince; },
  /**
   * A project's last release.
   * @returns {typeof import('./releases').lastRelease}
   */
  get lastRelease() { return require('./releases').lastRelease; },
  /**
   * The product a project releases by default.
   * @returns {typeof import('./releases').mainProduct}
   */
  get mainProduct() { return require('./releases').mainProduct; },
  /**
   * Marks a release as shipped.
   * @returns {typeof import('./releases').markReleased}
   */
  get markReleased() { return require('./releases').markReleased; },
  /**
   * The merges since the last stable release.
   * @returns {typeof import('./releases').mergesSinceStable}
   */
  get mergesSinceStable() { return require('./releases').mergesSinceStable; },
  /**
   * The next release of a project.
   * @returns {typeof import('./releases').nextRelease}
   */
  get nextRelease() { return require('./releases').nextRelease; },
  /**
   * A product's tag of a version.
   * @returns {typeof import('./releases').productTag}
   */
  get productTag() { return require('./releases').productTag; },
  /**
   * Promotes a release candidate to stable.
   * @returns {typeof import('./releases').promoteRelease}
   */
  get promoteRelease() { return require('./releases').promoteRelease; },
  /**
   * A project's release history.
   * @returns {typeof import('./releases').readReleases}
   */
  get readReleases() { return require('./releases').readReleases; },
  /**
   * Records a release candidate.
   * @returns {typeof import('./releases').recordCandidate}
   */
  get recordCandidate() { return require('./releases').recordCandidate; },
  /**
   * Records a release.
   * @returns {typeof import('./releases').recordRelease}
   */
  get recordRelease() { return require('./releases').recordRelease; },
  /**
   * The release cards the Releases screen shows.
   * @returns {typeof import('./releases').releaseCards}
   */
  get releaseCards() { return require('./releases').releaseCards; },
  /**
   * #312 the initiatives a shipped release holds an issue of.
   * @returns {typeof import('./release-items').releaseItems}
   */
  get releaseItems() { return require('./release-items').releaseItems; },
  /**
   * A release's notes.
   * @returns {typeof import('./releases').releaseNotes}
   */
  get releaseNotes() { return require('./releases').releaseNotes; },
  /**
   * The summary a shipped release run leaves when no review turn wrote one (#685).
   * @returns {typeof import('./release-summary').releaseRunSummary}
   */
  get releaseRunSummary() { return require('./release-summary').releaseRunSummary; },
  /**
   * The tag of a release.
   * @returns {typeof import('./releases').releaseTagOf}
   */
  get releaseTagOf() { return require('./releases').releaseTagOf; },
  /**
   * Saves the next release's notes.
   * @returns {typeof import('./releases').saveNextNotes}
   */
  get saveNextNotes() { return require('./releases').saveNextNotes; },
  /**
   * The stable version of a release name.
   * @returns {typeof import('./releases').stableVersion}
   */
  get stableVersion() { return require('./releases').stableVersion; },
  /**
   * Tags a release.
   * @returns {typeof import('./releases').tagRelease}
   */
  get tagRelease() { return require('./releases').tagRelease; },
  /**
   * The test results of a release.
   * @returns {typeof import('./releases').testResults}
   */
  get testResults() { return require('./releases').testResults; },
  /**
   * Compares two semver versions (negative, 0 or positive).
   * @returns {typeof import('./semver').compareSemver}
   */
  get compareSemver() { return require('./semver').compareSemver; },
  /**
   * The newest stable semver version of a list.
   * @returns {typeof import('./semver').newestStableSemver}
   */
  get newestStableSemver() { return require('./semver').newestStableSemver; },
  /**
   * The semver version of a release name, or null.
   * @returns {typeof import('./semver').releaseSemver}
   */
  get releaseSemver() { return require('./semver').releaseSemver; },
};
