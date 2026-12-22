// Type checking ratchet (issue #346): TypeScript's checker on JavaScript with JSDoc types, file by
// file. jsconfig.json keeps checkJs off; a file opts in with `// @ts-check` in its leading comments
// and imports the shared shapes from packages/shared/types.js. jsconfig.pages.json is the same for the
// page scripts (ui-kit, fronts, renderers), with the browser's types and the page globals (#52). test/checks/typecheck-346.test.js runs the
// checker (so `npm test` runs it on every OS) and the ratchet:
//   - CHECKED lists the files that opted in: a file that opted in is recorded here and can't opt out;
//   - NEXT is the owner's list of files to check next: a file leaves it when it opts in;
//   - UNCHECKED lists the other files older than the rule for new files (issue #52): a source file in
//     none of the three lists is new (a moved file too) and starts with `// @ts-check`. Generated and
//     vendored files (a generated/ or vendor/ folder) and tests are out. A deleted file leaves NEXT and UNCHECKED;
//   - SILENCED counts the lines of each opted-in file that silence the checker (`@ts-ignore`,
//     `@ts-expect-error`, `@ts-nocheck`, a cast to `any` or `*`), each with its reason on the line: the
//     count only goes down.
// `--next` ranks the files to opt in next: the commits of the last 60 days that fixed them (a subject
// that starts with "Fix"), then those that changed them, with the errors tsc would report on each.
// `npm run check` runs the ratchet, the silenced lines and the checker (scripts/check.js).
//
//   npm run typecheck                   the plain checker (tsc --noEmit -p jsconfig.json, then the pages)
//   node scripts/typecheck.js           the checker and the ratchets, exit 1 on any problem; the coverage
//   node scripts/typecheck.js --next    the files to check next, most valuable first

const fs = require('fs');
const path = require('path');
const { readHistory } = require('./code-health');
const { sourceFiles } = require('./source-tree');
const { countCommits } = require('@craftorio/shared/architecture-model');

const ROOT = path.join(__dirname, '..');
const CONFIGS = ['jsconfig.json', 'jsconfig.pages.json'];

// files that opted in with // @ts-check (sorted, one per line)
const CHECKED = [
  'apps/desktop/host/console-pipe.js',
  'fronts/ai/views/oracle/oracle.js',
  'fronts/analyser/entries/city-and-quality.js',
  'fronts/analyser/views/project/po-queue.js',
  'fronts/analyser/views/project/project-probe.js',
  'fronts/analyser/views/project/project-security-file.js',
  'fronts/analyser/views/project/project-security-view.js',
  'fronts/analyser/views/project/project-security.js',
  'fronts/analyser/views/project/project-settings-how.js',
  'fronts/analyser/views/project/project-settings-types.js',
  'fronts/build/entries/backlog.js',
  'fronts/build/entries/roadmap.js',
  'fronts/build/entries/run.js',
  'fronts/build/views/backlog/backlog-issue-type.js',
  'fronts/build/views/backlog/backlog-new-issue.js',
  'fronts/build/views/backlog/backlog-po-reorganize.js',
  'fronts/build/views/backlog/backlog-roadmap-base-files.js',
  'fronts/build/views/backlog/backlog-roadmap-meters.js',
  'fronts/build/views/backlog/backlog-roadmap.js',
  'fronts/build/views/projects/project-import-answers.js',
  'fronts/build/views/projects/project-import-diagrams.js',
  'fronts/build/views/projects/project-import-docs.js',
  'fronts/build/views/projects/project-import-folder.js',
  'fronts/build/views/projects/project-import-new-folder.js',
  'fronts/build/views/projects/project-import-questions.js',
  'fronts/build/views/projects/project-import-repos.js',
  'fronts/build/views/projects/project-import-screens.js',
  'fronts/build/views/projects/project-import-summary.js',
  'fronts/build/views/projects/project-import-workflows.js',
  'fronts/build/views/projects/project-import.js',
  'fronts/build/views/projects/project-probe-offer.js',
  'fronts/build/views/pulls/pulls-actions.js',
  'fronts/build/views/pulls/pulls-diff.js',
  'fronts/build/views/pulls/pulls-preview.js',
  'fronts/build/views/pulls/pulls-review-as.js',
  'fronts/build/views/pulls/pulls-review.js',
  'fronts/build/views/releases/releases-source.js',
  'fronts/build/views/releases/releases.js',
  'fronts/build/views/run/run-accounts.js',
  'fronts/build/views/run/run-activity-model.js',
  'fronts/build/views/run/run-activity.js',
  'fronts/build/views/run/run-deliveries.js',
  'fronts/build/views/run/run-diagnostics.js',
  'fronts/build/views/run/run-events.js',
  'fronts/build/views/run/run-flaky-tests.js',
  'fronts/build/views/run/run-full-text-popover.js',
  'fronts/build/views/run/run-header.js',
  'fronts/build/views/run/run-hotfix-banner.js',
  'fronts/build/views/run/run-metrics.js',
  'fronts/build/views/run/run-overview.js',
  'fronts/build/views/run/run-security-notes.js',
  'fronts/build/views/run/run-session-dialog.js',
  'fronts/build/views/run/run-timeline.js',
  'fronts/build/views/supervisor/supervisor.js',
  'fronts/build/views/workflows/workflows-runs-data.js',
  'fronts/build/views/workflows/workflows-runs.js',
  'fronts/plan/entries/discovery.js',
  'fronts/plan/views/docs/docs-answers.js',
  'fronts/plan/views/docs/docs-changes.js',
  'fronts/plan/views/docs/docs-conflict.js',
  'fronts/plan/views/docs/docs-decisions.js',
  'fronts/plan/views/docs/docs-draft-refused.js',
  'fronts/plan/views/docs/docs-interview.js',
  'fronts/plan/views/docs/docs-language.js',
  'fronts/plan/views/docs/docs-notes.js',
  'fronts/plan/views/docs/docs-remote.js',
  'fronts/plan/views/docs/docs-requests.js',
  'fronts/plan/views/docs/docs-run.js',
  'fronts/plan/views/docs/docs-signoff.js',
  'fronts/plan/views/docs/docs-writer.js',
  'fronts/plan/views/inbox/inbox-issue-type.js',
  'fronts/plan/views/mockups/mockups-designer.js',
  'fronts/plan/views/mockups/mockups-freeze.js',
  'fronts/plan/views/mockups/mockups-kit-drawer.js',
  'fronts/plan/views/mockups/mockups-kit.js',
  'fronts/plan/views/mockups/mockups-link.js',
  'fronts/plan/views/mockups/mockups-shell.js',
  'fronts/plan/views/mockups/mockups-toolbar.js',
  'packages/contract/node-globals.js',
  'packages/contract/page-globals.js',
  'packages/engine/bin/engine-server.js',
  'packages/engine/domains/accounts/agent-turn.js',
  'packages/engine/domains/accounts/alternating.js',
  'packages/engine/domains/accounts/choice.js',
  'packages/engine/domains/accounts/connections.js',
  'packages/engine/domains/accounts/cost-policy.js',
  'packages/engine/domains/accounts/exclusive.js',
  'packages/engine/domains/accounts/guarded-turn.js',
  'packages/engine/domains/accounts/import.js',
  'packages/engine/domains/accounts/ledger.js',
  'packages/engine/domains/accounts/limits.js',
  'packages/engine/domains/accounts/readings.js',
  'packages/engine/domains/accounts/run-choice.js',
  'packages/engine/domains/accounts/smart.js',
  'packages/engine/domains/accounts/store.js',
  'packages/engine/domains/accounts/support-turn.js',
  'packages/engine/domains/agents/learnings-inbox.js',
  'packages/engine/domains/backlog/claims.js',
  'packages/engine/domains/backlog/issue-author.js',
  'packages/engine/domains/backlog/issue-filing.js',
  'packages/engine/domains/backlog/issue-links.js',
  'packages/engine/domains/backlog/kept-estimates.js',
  'packages/engine/domains/chat/index.js',
  'packages/engine/domains/chat/speech.js',
  'packages/engine/domains/cli/cli-models-cache.js',
  'packages/engine/domains/events/engine-events.js',
  'packages/engine/domains/events/event-access.js',
  'packages/engine/domains/events/event-catalog.js',
  'packages/engine/domains/events/event-cursor.js',
  'packages/engine/domains/events/event-hub.js',
  'packages/engine/domains/events/event-router.js',
  'packages/engine/domains/events/index.js',
  'packages/engine/domains/events/occurrences.js',
  'packages/engine/domains/machine/engine-guard.js',
  'packages/engine/domains/machine/engine-watchdog-board.js',
  'packages/engine/domains/machine/engine-watchdog-worker.js',
  'packages/engine/domains/machine/engine-watchdog.js',
  'packages/engine/domains/machine/git-identity.js',
  'packages/engine/domains/machine/instance-identity.js',
  'packages/engine/domains/machine/pool.js',
  'packages/engine/domains/machine/python-probe.js',
  'packages/engine/domains/machine/tool-download.js',
  'packages/engine/domains/mockup/mockup-serve.js',
  'packages/engine/domains/monitor/index.js',
  'packages/engine/domains/night/retrospective-evidence-worker.js',
  'packages/engine/domains/night/retrospective-evidence.js',
  'packages/engine/domains/oracle/oracle-advice.js',
  'packages/engine/domains/oracle/oracle-args.js',
  'packages/engine/domains/oracle/oracle-attachments.js',
  'packages/engine/domains/oracle/oracle-gate-brief.js',
  'packages/engine/domains/oracle/oracle-gate-evidence.js',
  'packages/engine/domains/oracle/oracle-gate-turn.js',
  'packages/engine/domains/oracle/oracle-question.js',
  'packages/engine/domains/oracle/oracle-read.js',
  'packages/engine/domains/oracle/oracle-review-turn.js',
  'packages/engine/domains/oracle/oracle-run-context.js',
  'packages/engine/domains/oracle/oracle-run-review.js',
  'packages/engine/domains/oracle/oracle-run-saved.js',
  'packages/engine/domains/oracle/oracle-session.js',
  'packages/engine/domains/platform/index.js',
  'packages/engine/domains/po/issue-mockup-links.js',
  'packages/engine/domains/po/issue-refresh.js',
  'packages/engine/domains/po/po-backlog-report.js',
  'packages/engine/domains/po/po-issue-type.js',
  'packages/engine/domains/po/po-item-files.js',
  'packages/engine/domains/po/po-labels.js',
  'packages/engine/domains/po/po-mock-epics.js',
  'packages/engine/domains/po/po-outside.js',
  'packages/engine/domains/po/po-prioritized.js',
  'packages/engine/domains/po/po-reorganize.js',
  'packages/engine/domains/po/po-run-logs.js',
  'packages/engine/domains/po/po-size.js',
  'packages/engine/domains/po/po-split-files.js',
  'packages/engine/domains/po/po-triage-labels.js',
  'packages/engine/domains/probe/probe-steps.js',
  'packages/engine/domains/probe/report-store.js',
  'packages/engine/domains/probe/report.js',
  'packages/engine/domains/probe/step-outcome.js',
  'packages/engine/domains/probe/test-target-guard.js',
  'packages/engine/domains/project/default-branch-update.js',
  'packages/engine/domains/project/docs-location.js',
  'packages/engine/domains/project/folder-import.js',
  'packages/engine/domains/project/git-history.js',
  'packages/engine/domains/project/import-readings.js',
  'packages/engine/domains/project/index.js',
  'packages/engine/domains/project/lock-entries.js',
  'packages/engine/domains/project/npm-workspaces.js',
  'packages/engine/domains/project/project-branches.js',
  'packages/engine/domains/project/project-file.js',
  'packages/engine/domains/project/project-grades.js',
  'packages/engine/domains/project/project-map.js',
  'packages/engine/domains/project/project-onboarding.js',
  'packages/engine/domains/project/project-says-turn.js',
  'packages/engine/domains/project/said-and-seen.js',
  'packages/engine/domains/project/what-the-project-says.js',
  'packages/engine/domains/providers/index.js',
  'packages/engine/domains/refactor/refactor-proposals-steps.js',
  'packages/engine/domains/releases/branch-roles.js',
  'packages/engine/domains/releases/index.js',
  'packages/engine/domains/releases/release-analysis.js',
  'packages/engine/domains/releases/release-filters.js',
  'packages/engine/domains/releases/release-flow-templates.js',
  'packages/engine/domains/releases/release-import.js',
  'packages/engine/domains/releases/release-items.js',
  'packages/engine/domains/releases/release-machine.js',
  'packages/engine/domains/releases/release-notes.js',
  'packages/engine/domains/releases/release-overview.js',
  'packages/engine/domains/releases/release-production.js',
  'packages/engine/domains/releases/release-steps.js',
  'packages/engine/domains/releases/release-summary.js',
  'packages/engine/domains/roadmap/roadmap-fallback.js',
  'packages/engine/domains/roadmap/roadmap-files.js',
  'packages/engine/domains/roadmap/roadmap-findings.js',
  'packages/engine/domains/roadmap/roadmap-issues.js',
  'packages/engine/domains/roadmap/roadmap-pickable.js',
  'packages/engine/domains/roadmap/roadmap-release-remove.js',
  'packages/engine/domains/roadmap/roadmap-reorganize.js',
  'packages/engine/domains/roadmap/roadmap-schedule.js',
  'packages/engine/domains/roadmap/roadmap-status.js',
  'packages/engine/domains/roadmap/roadmap-text.js',
  'packages/engine/domains/roadmap/roadmap.js',
  'packages/engine/domains/run/index.js',
  'packages/engine/domains/run/paged.js',
  'packages/engine/domains/run/pull-detail.js',
  'packages/engine/domains/run/pull-drafts.js',
  'packages/engine/domains/run/pull-files.js',
  'packages/engine/domains/run/pull-gitlab.js',
  'packages/engine/domains/run/review-refusal.js',
  'packages/engine/domains/run/run-composition.js',
  'packages/engine/domains/run/run-costs.js',
  'packages/engine/domains/run/run-filters.js',
  'packages/engine/domains/run/run-steps.js',
  'packages/engine/domains/security-store/security-store.js',
  'packages/engine/domains/security/allow-scripts.js',
  'packages/engine/domains/security/dependency-guard.js',
  'packages/engine/domains/security/index.js',
  'packages/engine/domains/security/review-gate.js',
  'packages/engine/domains/security/security-demo.js',
  'packages/engine/domains/security/security-filters.js',
  'packages/engine/domains/security/security-findings.js',
  'packages/engine/domains/security/security-issue.js',
  'packages/engine/domains/security/security-packages.js',
  'packages/engine/domains/security/security-parsers.js',
  'packages/engine/domains/security/security-rerun-step.js',
  'packages/engine/domains/security/security-run.js',
  'packages/engine/domains/security/security-tools.js',
  'packages/engine/domains/security/security-workflow.js',
  'packages/engine/domains/supervisor/supervisor-tools.js',
  'packages/engine/domains/triggers/index.js',
  'packages/engine/domains/usage/cost-estimate.js',
  'packages/engine/domains/workflow/workflow-compose.js',
  'packages/engine/domains/workspace-files/atomic-state.js',
  'packages/engine/domains/workspace-files/settings.js',
  'packages/engine/domains/workspace/guard-history.js',
  'packages/engine/domains/workspace/index.js',
  'packages/engine/domains/workspace/release-check.js',
  'packages/engine/domains/workspace/settings.js',
  'packages/engine/domains/writing/slop-check.js',
  'packages/engine/engine/base-ref.js',
  'packages/engine/engine/base-update.js',
  'packages/engine/engine/blocking.js',
  'packages/engine/engine/branch-update.js',
  'packages/engine/engine/build-cache.js',
  'packages/engine/engine/cargo-affected.js',
  'packages/engine/engine/check-findings.js',
  'packages/engine/engine/check-logs.js',
  'packages/engine/engine/check-tools.js',
  'packages/engine/engine/ci-reports.js',
  'packages/engine/engine/ci-triggers.js',
  'packages/engine/engine/closing-trailer.js',
  'packages/engine/engine/conventional-commits.js',
  'packages/engine/engine/deps-install.js',
  'packages/engine/engine/docs-publish.js',
  'packages/engine/engine/docs-push.js',
  'packages/engine/engine/e2e-wide.js',
  'packages/engine/engine/edit-scopes.js',
  'packages/engine/engine/engine-git.js',
  'packages/engine/engine/expected-files.js',
  'packages/engine/engine/filtered-command.js',
  'packages/engine/engine/flaky-tests.js',
  'packages/engine/engine/format-only.js',
  'packages/engine/engine/front-module-selection.js',
  'packages/engine/engine/git-exec.js',
  'packages/engine/engine/git-head.js',
  'packages/engine/engine/history-clean.js',
  'packages/engine/engine/import-graph-worker.js',
  'packages/engine/engine/import-graph.js',
  'packages/engine/engine/import-specifiers.js',
  'packages/engine/engine/issue-contract.js',
  'packages/engine/engine/issue-labels.js',
  'packages/engine/engine/issue-mockups.js',
  'packages/engine/engine/json-file.js',
  'packages/engine/engine/light-path.js',
  'packages/engine/engine/login-path.js',
  'packages/engine/engine/manifests.js',
  'packages/engine/engine/measure-step.js',
  'packages/engine/engine/mock-interview.js',
  'packages/engine/engine/mock-plan.js',
  'packages/engine/engine/mock-spec.js',
  'packages/engine/engine/mock-tasks.js',
  'packages/engine/engine/mockup-files.js',
  'packages/engine/engine/output-lines.js',
  'packages/engine/engine/package-script.js',
  'packages/engine/engine/pr-closing.js',
  'packages/engine/engine/pr-review.js',
  'packages/engine/engine/pr-watcher.js',
  'packages/engine/engine/project-document.js',
  'packages/engine/engine/project-folders.js',
  'packages/engine/engine/project-instructions.js',
  'packages/engine/engine/project-pages.js',
  'packages/engine/engine/project-version.js',
  'packages/engine/engine/provider-limits.js',
  'packages/engine/engine/providers.js',
  'packages/engine/engine/push-access.js',
  'packages/engine/engine/push-refusal.js',
  'packages/engine/engine/python-deps.js',
  'packages/engine/engine/read-once.js',
  'packages/engine/engine/refactor-contract.js',
  'packages/engine/engine/repository-language.js',
  'packages/engine/engine/run-log.js',
  'packages/engine/engine/run/accounts.js',
  'packages/engine/engine/run/affected-round.js',
  'packages/engine/engine/run/break-on-purpose.js',
  'packages/engine/engine/run/checkout.js',
  'packages/engine/engine/run/closing-issues.js',
  'packages/engine/engine/run/commit-check-step.js',
  'packages/engine/engine/run/context-allowance.js',
  'packages/engine/engine/run/corrections.js',
  'packages/engine/engine/run/costs.js',
  'packages/engine/engine/run/delegation.js',
  'packages/engine/engine/run/delivered-issues.js',
  'packages/engine/engine/run/delivery-history.js',
  'packages/engine/engine/run/dependency-check-step.js',
  'packages/engine/engine/run/field-rules.js',
  'packages/engine/engine/run/first-agent.js',
  'packages/engine/engine/run/format-check-step.js',
  'packages/engine/engine/run/gate-shape.js',
  'packages/engine/engine/run/gates.js',
  'packages/engine/engine/run/history-guard.js',
  'packages/engine/engine/run/human-text.js',
  'packages/engine/engine/run/issue-preconditions.js',
  'packages/engine/engine/run/load.js',
  'packages/engine/engine/run/machine-steps.js',
  'packages/engine/engine/run/measure-step.js',
  'packages/engine/engine/run/orchestrator-choice.js',
  'packages/engine/engine/run/outputs.js',
  'packages/engine/engine/run/plain-machine-steps.js',
  'packages/engine/engine/run/pr-auto-merge.js',
  'packages/engine/engine/run/pr-conflict.js',
  'packages/engine/engine/run/pr-draft.js',
  'packages/engine/engine/run/pr-evidence.js',
  'packages/engine/engine/run/pr-fix.js',
  'packages/engine/engine/run/pr-footer.js',
  'packages/engine/engine/run/pr-monitor-seed.js',
  'packages/engine/engine/run/pr-template-default.js',
  'packages/engine/engine/run/project-commands.js',
  'packages/engine/engine/run/project-map-steps.js',
  'packages/engine/engine/run/push-base-output.js',
  'packages/engine/engine/run/rebase-guard.js',
  'packages/engine/engine/run/record-release-step.js',
  'packages/engine/engine/run/resume.js',
  'packages/engine/engine/run/schema-text.js',
  'packages/engine/engine/run/secret-scan-step.js',
  'packages/engine/engine/run/sessions.js',
  'packages/engine/engine/run/setup.js',
  'packages/engine/engine/run/ship-transition.js',
  'packages/engine/engine/run/start-then.js',
  'packages/engine/engine/run/step-registry.js',
  'packages/engine/engine/run/steps.js',
  'packages/engine/engine/run/suite-round-state.js',
  'packages/engine/engine/run/supervision.js',
  'packages/engine/engine/run/templates.js',
  'packages/engine/engine/run/test-requests.js',
  'packages/engine/engine/run/throwaway-copy.js',
  'packages/engine/engine/run/transitions.js',
  'packages/engine/engine/run/turns.js',
  'packages/engine/engine/run/wait-probe.js',
  'packages/engine/engine/secret-scan.js',
  'packages/engine/engine/suite-classes.js',
  'packages/engine/engine/suite-command-parts.js',
  'packages/engine/engine/suite-commands.js',
  'packages/engine/engine/suite-counts.js',
  'packages/engine/engine/suite-environment.js',
  'packages/engine/engine/suite-failures.js',
  'packages/engine/engine/suite-flaky.js',
  'packages/engine/engine/suite-run-command.js',
  'packages/engine/engine/suite-stall.js',
  'packages/engine/engine/suite-test-files.js',
  'packages/engine/engine/suite-text.js',
  'packages/engine/engine/task-list.js',
  'packages/engine/engine/test-commands.js',
  'packages/engine/engine/turn-account.js',
  'packages/engine/engine/untrusted.js',
  'packages/engine/engine/work-item.js',
  'packages/engine/engine/workflow.js',
  'packages/engine/fronts/analyser/areas/probe.js',
  'packages/engine/fronts/analyser/channels/probe.js',
  'packages/engine/fronts/analyser/channels/security.js',
  'packages/engine/fronts/build/areas/runs-board.js',
  'packages/engine/fronts/build/channels/runs-board.js',
  'packages/engine/fronts/build/domains/runs-board-model.js',
  'packages/engine/fronts/plan/channels/plan-signoff.js',
  'packages/engine/fronts/plan/domains/docs-images.js',
  'packages/engine/fronts/plan/domains/docs-join.js',
  'packages/engine/fronts/plan/domains/kit-fonts.js',
  'packages/engine/fronts/plan/domains/mockup-links.js',
  'packages/engine/fronts/plan/domains/plan-issue-draft.js',
  'packages/engine/fronts/plan/domains/plan-issue-epic.js',
  'packages/engine/fronts/plan/domains/plan-issue-job.js',
  'packages/engine/fronts/plan/domains/plan-issue-mockups.js',
  'packages/engine/fronts/plan/domains/plan-signoff.js',
  'packages/engine/fronts/plan/domains/run-files.js',
  'packages/engine/service/areas/accounts.js',
  'packages/engine/service/areas/engine-load.js',
  'packages/engine/service/areas/engine-stalls.js',
  'packages/engine/service/areas/events.js',
  'packages/engine/service/areas/hotfix-verify.js',
  'packages/engine/service/areas/oracle.js',
  'packages/engine/service/areas/pr-review.js',
  'packages/engine/service/areas/project-onboarding.js',
  'packages/engine/service/areas/roadmap.js',
  'packages/engine/service/areas/runs.js',
  'packages/engine/service/channels/accounts.js',
  'packages/engine/service/channels/nightwatch.js',
  'packages/engine/service/channels/roadmap.js',
  'packages/engine/service/claude-console.js',
  'packages/engine/service/claude-key-login.js',
  'packages/engine/service/claude-quota.js',
  'packages/engine/service/codex-quota.js',
  'packages/engine/service/event-policies.js',
  'packages/engine/service/groups.js',
  'packages/engine/service/issue-refresh.js',
  'packages/engine/service/license-usage.js',
  'packages/engine/service/project-import-deployments.js',
  'packages/engine/service/project-onboarding-deep-analysis.js',
  'packages/engine/service/project-onboarding-e2e.js',
  'packages/engine/service/project-onboarding-install-failures.js',
  'packages/engine/service/project-onboarding-log.js',
  'packages/engine/service/project-onboarding-push.js',
  'packages/engine/service/project-onboarding-readings.js',
  'packages/engine/service/project-onboarding-refusal.js',
  'packages/engine/service/project-onboarding-restart.js',
  'packages/engine/service/project-onboarding-simulated-repos.js',
  'packages/engine/service/project-platform-inputs.js',
  'packages/engine/service/retrospective-wake.js',
  'packages/engine/service/roadmap-files.js',
  'packages/engine/service/run-pr-actions.js',
  'packages/engine/service/run-queue-push.js',
  'packages/engine/service/run-queue.js',
  'packages/engine/service/runs-overview.js',
  'packages/engine/service/upstream-facts.js',
  'packages/shared/doc-automatic-review.js',
  'packages/shared/event-record.js',
  'packages/shared/import-rules-data.js',
  'packages/shared/import-rules.js',
  'packages/shared/issue-complexity.js',
  'packages/shared/issue-links.js',
  'packages/shared/issue-model.js',
  'packages/shared/issue-refs.js',
  'packages/shared/issue-types.js',
  'packages/shared/keep-awake-label.js',
  'packages/shared/onboarding-model.js',
  'packages/shared/oracle-advice-contract.js',
  'packages/shared/oracle-ready-answers.js',
  'packages/shared/orchestrator-models.js',
  'packages/shared/plan-step-size.js',
  'packages/shared/platforms/github.js',
  'packages/shared/platforms/gitlab.js',
  'packages/shared/pr-auto-merge.js',
  'packages/shared/project-branches.js',
  'packages/shared/review-step.js',
  'packages/shared/roadmap-model.js',
  'packages/shared/run-attempts.js',
  'packages/shared/security-finding-state.js',
  'packages/shared/security-review.js',
  'packages/shared/suite-result.js',
  'packages/shared/tool-labels.js',
  'packages/shared/types.js',
  'packages/shared/ui-files.js',
  'packages/shared/unified-patch.js',
  'packages/shared/untrusted-text.js',
  'packages/ui-kit/dialog.js',
  'packages/ui-kit/dom.js',
  'packages/ui-kit/entries/design-kit.js',
  'packages/ui-kit/entries/frame.js',
  'packages/ui-kit/entries/page-api.js',
  'packages/ui-kit/entries/run-kit.js',
  'packages/ui-kit/file-view.js',
  'packages/ui-kit/fork-sync.js',
  'packages/ui-kit/icons.js',
  'packages/ui-kit/lab-panel.js',
  'packages/ui-kit/last-state.js',
  'packages/ui-kit/page-boot.js',
  'packages/ui-kit/page-state.js',
  'packages/ui-kit/probe-start.js',
  'packages/ui-kit/question.js',
  'packages/ui-kit/release-banner.js',
  'packages/ui-kit/views/settings/settings-accounts-actions.js',
  'packages/ui-kit/views/settings/settings-accounts-add.js',
  'packages/ui-kit/views/settings/settings-accounts-distribution.js',
  'packages/ui-kit/views/settings/settings-accounts-exclusive-banner.js',
  'packages/ui-kit/views/settings/settings-accounts-exclusive.js',
  'packages/ui-kit/views/settings/settings-accounts-usage.js',
  'packages/ui-kit/views/settings/settings-accounts-v2.js',
  'packages/ui-kit/views/settings/settings-experimental.js',
  'packages/ui-kit/views/settings/settings-release.js',
  'packages/ui-kit/workflow-tiles.js',
];

// files the owner wants checked next (sorted, one per line); a file leaves this list when it opts in
const NEXT = [
  'packages/engine/domains/roadmap/live-roadmap.js',
  'packages/engine/domains/run/runs.js',
  'packages/engine/domains/usage/budget.js',
  'packages/shared/run-record.js',
];

// source files older than the rule for new files that did not opt in yet and are not in NEXT (sorted,
// one per line); a file leaves this list when it opts in, and no file enters it
// the list is data, kept in scripts/typecheck-unchecked.json (sorted, one path per line) so this file stays under the size cap
const UNCHECKED = require('./typecheck-unchecked.json');

// opted-in file -> its lines that silence the checker, each with its reason on the line; only lower it
const SILENCED = {
  'packages/shared/types.js': 1,
};

const TS_CHECK = /^\/\/\s*@ts-check\b/;
const NOT_CHECKED = /(^|\/)(generated|vendor)\//;
const NEXT_WINDOW = '60.days';
const FIX = /^Fix(es|ed)?\b/i;

const readSource = (root, rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
// the files the checker is for: the sources but the generated and vendored ones
const checkable = (root) => sourceFiles(root).filter((rel) => !NOT_CHECKED.test(rel));

// true when `// @ts-check` is among the comments before the first line of code
function optsIn(text) {
  let block = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (block) {
      if (line.includes('*/')) block = false;
      continue;
    }
    if (!line || line.startsWith('#!')) continue;
    if (TS_CHECK.test(line)) return true;
    if (line.startsWith('//')) continue;
    if (line.startsWith('/*')) {
      block = !line.includes('*/');
      continue;
    }
    return false;
  }
  return false;
}

// sorted source paths (scripts/source-tree.js) of the files that carry // @ts-check
function findOptedIn({ root = ROOT } = {}) {
  return sourceFiles(root)
    .filter((rel) => optsIn(readSource(root, rel)))
    .sort();
}

// { checked, total }: the files that opted in, of those the checker is for
function coverage({ root = ROOT } = {}) {
  const files = checkable(root);
  const optedIn = new Set(findOptedIn({ root }));
  return { checked: files.filter((f) => optedIn.has(f)).length, total: files.length };
}

// [{ file, kind: 'opted-out' | 'unlisted' | 'leave-list' | 'new-file', message }]; UNCHECKED holds on any
// checkout, but a file of it that another root does not have is no problem there (unless it is given)
function checkRatchet({ root = ROOT, checked = CHECKED, next = NEXT, unchecked = UNCHECKED } = {}) {
  const mustExist = { NEXT: next, UNCHECKED: root !== ROOT && unchecked === UNCHECKED ? [] : unchecked };
  const optedIn = new Set(findOptedIn({ root }));
  const problems = [];
  for (const file of checked) {
    if (!optedIn.has(file)) problems.push({ file, kind: 'opted-out', message: `${file} is in CHECKED but lost its // @ts-check: a file that opted in cannot opt out` });
  }
  for (const file of optedIn) {
    if (!checked.includes(file)) problems.push({ file, kind: 'unlisted', message: `${file} opted in with // @ts-check: add it to CHECKED in scripts/typecheck.js` });
    if (next.includes(file)) problems.push({ file, kind: 'leave-list', message: `${file} opted in with // @ts-check: remove it from NEXT in scripts/typecheck.js` });
    if (unchecked.includes(file)) problems.push({ file, kind: 'leave-list', message: `${file} opted in with // @ts-check: remove it from UNCHECKED in scripts/typecheck-unchecked.json` });
  }
  for (const [name, list] of Object.entries(mustExist)) {
    for (const file of list) {
      if (!fs.existsSync(path.join(root, ...file.split('/')))) problems.push({ file, kind: 'leave-list', message: `${file} does not exist any more: remove it from ${name} in scripts/typecheck.js` });
    }
  }
  const known = new Set([...checked, ...next, ...unchecked]);
  for (const file of checkable(root)) {
    if (!optedIn.has(file) && !known.has(file)) problems.push({ file, kind: 'new-file', message: `${file} is a new source file without // @ts-check: start it with // @ts-check and add it to CHECKED in scripts/typecheck.js` });
  }
  return problems;
}

// #654: CHECKED and NEXT are sorted, without duplicates, and no file is in both (the rule of
// typecheck-346.test.js, run by the check command; a file that is gone is checkRatchet's):
// [{ file, kind: 'list', message }]
function checkLists({ checked = CHECKED, next = NEXT } = {}) {
  const problems = [];
  for (const [name, list] of [['CHECKED', checked], ['NEXT', next]]) {
    const sorted = [...list].sort();
    const at = list.findIndex((f, i) => f !== sorted[i]);
    if (at >= 0) problems.push({ file: list[at], kind: 'list', message: `${name} in scripts/typecheck.js is not sorted at ${list[at]}: keep it sorted` });
    for (const file of new Set(list.filter((f, i) => list.indexOf(f) !== i))) problems.push({ file, kind: 'list', message: `${file} is twice in ${name} in scripts/typecheck.js: remove one` });
  }
  for (const file of next.filter((f) => checked.includes(f))) problems.push({ file, kind: 'list', message: `${file} is in CHECKED and NEXT: remove it from NEXT in scripts/typecheck.js` });
  return problems;
}

// What silences the checker on a line: a comment that is a @ts-ignore, @ts-expect-error or @ts-nocheck
// directive, or a cast to any (`*` is any too). The reason is the text after the directive, or a // comment after the cast.
const DIRECTIVE = /(?:^|\s|\*)(?:\/\/+|\/\*+|\*)\s*@ts-(?:ignore|expect-error|nocheck)\b(.*)$/;
const ANY_CAST = /\/\*\*\s*@type\s*\{\s*(?:any|\*)\s*\}\s*\*\/\s*\(/g;

// { line, reason } of each silencing line of a text (line is 1-based)
function silencedLines(text) {
  return text.split(/\r?\n/).flatMap((source, i) => {
    const directive = DIRECTIVE.exec(source);
    if (directive) return [{ line: i + 1, reason: /\w/.test(directive[1].replace(/\*\/.*$/, '')) }];
    const casts = [...source.matchAll(ANY_CAST)];
    if (!casts.length) return [];
    const last = casts[casts.length - 1];
    return [{ line: i + 1, reason: /\s\/\/.*\w/.test(source.slice(last.index + last[0].length)) }];
  });
}

// [{ file, line?, kind: 'no-reason' | 'more' | 'fewer', message }] for the opted-in files
function checkSilenced({ root = ROOT, recorded = SILENCED } = {}) {
  const problems = [];
  const found = new Map(findOptedIn({ root }).map((file) => [file, silencedLines(readSource(root, file))]));
  for (const [file, lines] of found) {
    for (const { line } of lines.filter((l) => !l.reason)) problems.push({ file, line, kind: 'no-reason', message: `${file}:${line} silences the type checker without its reason: say why on the line, or fix the type` });
    const listed = recorded[file] || 0;
    if (lines.length > listed) problems.push({ file, kind: 'more', message: `${file} has ${lines.length} line(s) that silence the type checker, ${listed} recorded: fix the types (the count in SILENCED of scripts/typecheck.js only goes down)` });
  }
  for (const [file, listed] of Object.entries(recorded)) {
    const count = (found.get(file) || []).length;
    if (count < listed) problems.push({ file, kind: 'fewer', message: `${file} has ${count} line(s) that silence the type checker, fewer than the ${listed} recorded: lower it in SILENCED in scripts/typecheck.js` });
  }
  return problems;
}

// [{ file, line, column, message }] from the checker on one jsconfig of root (line and column are 1-based)
function typecheckConfig(configPath, checkJs) {
  const ts = require('typescript');
  const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  if (!parsed) return [{ file: configPath, line: 0, column: 0, message: `${path.basename(configPath)} cannot be read` }];
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: { ...parsed.options, checkJs }, projectReferences: parsed.projectReferences });
  const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
  return diagnostics
    .filter((d) => d.category === ts.DiagnosticCategory.Error)
    .map((d) => {
      const message = ts.flattenDiagnosticMessageText(d.messageText, '\n');
      if (!d.file) return { file: configPath, line: 0, column: 0, message };
      const { line, character } = d.file.getLineAndCharacterOfPosition(d.start || 0);
      return { file: d.file.fileName, line: line + 1, column: character + 1, message };
    });
}

// the errors of the jsconfigs of root, each once (a module both check is in both); `checkJs` true
// checks every file, opted in or not
function typecheck({ root = ROOT, checkJs = false } = {}) {
  const [main, ...others] = CONFIGS.map((name) => path.join(root, name));
  const errors = [main, ...others.filter((file) => fs.existsSync(file))].flatMap((file) => typecheckConfig(file, checkJs));
  return Promise.resolve([...new Map(errors.map((e) => [`${e.file}:${e.line}:${e.column} ${e.message}`, e])).values()]);
}

const relative = (root, file) => path.relative(root, file).replace(/\\/g, '/');

// [{ file, fixes, changes, errors }] of the files that have not opted in, most valuable first: the
// commits of the last 60 days (null when git cannot say) and what tsc would report on each
async function nextFiles({ root = ROOT } = {}) {
  const optedIn = new Set(findOptedIn({ root }));
  const files = checkable(root).filter((f) => !optedIn.has(f));
  const { walked } = readHistory(root, files, { since: NEXT_WINDOW });
  const count = (keep) => (walked ? countCommits(walked, files, keep).commits : {});
  const changes = count((c) => !c.ignored);
  const fixes = count((c) => !c.ignored && FIX.test(c.subject));
  const errors = {};
  for (const e of await typecheck({ root, checkJs: true })) {
    const file = relative(root, e.file);
    errors[file] = (errors[file] || 0) + 1;
  }
  return files
    .map((file) => ({ file, fixes: fixes[file] ?? null, changes: changes[file] ?? null, errors: errors[file] || 0 }))
    .sort((a, b) => b.fixes - a.fixes || b.changes - a.changes || (a.file < b.file ? -1 : 1));
}

async function printNext() {
  console.log('fixes changes errors file (commits of the last 60 days, - when git cannot say; the errors with // @ts-check)');
  const cell = (value, width) => String(value ?? '-').padStart(width);
  for (const r of await nextFiles()) console.log(`${cell(r.fixes, 5)} ${cell(r.changes, 7)} ${cell(r.errors, 6)} ${r.file}`);
}

async function main() {
  const errors = await typecheck();
  const problems = [...checkRatchet(), ...checkSilenced()];
  for (const e of errors) console.error(`${relative(ROOT, e.file)}:${e.line} ${e.message}`);
  for (const p of problems) console.error(p.message);
  const { checked, total } = coverage();
  console.log(`${checked} of ${total} files checked, ${NEXT.length} next; ${errors.length} type errors, ${problems.length} ratchet problems`);
  process.exitCode = errors.length || problems.length ? 1 : 0;
}

if (require.main === module) (process.argv.includes('--next') ? printNext : main)();

module.exports = {
  CHECKED,
  checkLists,
  checkRatchet,
  checkSilenced,
  coverage,
  findOptedIn,
  NEXT,
  nextFiles,
  SILENCED,
  typecheck,
  UNCHECKED,
};
