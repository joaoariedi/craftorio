## CI/CD

A push to `main` builds nothing; a pull request to `main` runs CI, and the full E2E suite runs every
night (owner decisions of 2026-10-31 and 2026-12-07).

- `.github/workflows/ci.yml`: on every pull request to `main`, and by hand (Actions › CI › Run
  workflow), in parallel jobs since #428 (one job ran it all in series, and the ~27-minute unit suite
  pushed it past its time limit): `audit` (a syntax check, the generated files, Rust format and lints,
  a production `npm audit`; Ubuntu), `unit` (`npm test` in shards, 3 on Ubuntu and 6 on Windows and macOS, checks `unit (<os>, <i>/<n>)`,
  `CRAFTORIO_TEST_SHARD`), `ui-screenshots` (every view under Electron, in 2 parts; Linux and Windows) and `e2e`
  (below). It plans per PR: Ubuntu and Windows, macOS too when the PR touches a
  platform-sensitive path (worktrees, processes, terminals, packaging, dependencies, CI) or has the
  `ci:macos` label (from the next push). A PR from a branch of this repository itself (its own runs; not a fork's
  nor a bot's) runs on Ubuntu alone, with Windows too under the `ci:windows` label; its `ci/tested` status says
  "(Linux only)", so a release still tests the other systems. A docs-only PR
  (`.md` files other than `AGENTS.md`, `CLAUDE.md`, `docs/agents/`, `skills/`, `docs/screens/` and `docs/features/`,
  which the tests read) runs no
  tests. A new push to a PR cancels the previous run. The `test` check is green only when every
  job is, on every planned OS (a failed or cancelled one fails it): use that name in branch protection. Each run records a `ci/tested` commit status
  on the PR head (a PR's checks belong to GitHub's merge commit, not the head): pending when it
  starts, then success or failure, so only the latest run counts. The
  plan lives in `scripts/ci-plan.js`. Its `e2e` jobs (Ubuntu, so the `-linux` visual baselines apply)
  run the `@smoke` set and the E2E scenarios of the screens the PR touched: the changed files mapped to the
  `@screen-<suite>` suites of `e2e-suites.json` by `scripts/e2e-affected.js`; none touched runs the
  smoke set only, with a note. A large selection runs in shards of whole suites, about 40 scenarios
  each, at most 15 (`e2e (<i>/<n>)`, #563); each shard's summary says when it ran out of time and how
  many scenarios were left. `test` requires every shard; failure traces are uploaded as an artifact.
- `.github/workflows/e2e-nightly.yml`: the full E2E suite on `main` every night (06:17 UTC) and by hand
  (`all_lanes` adds `@slow` and `@webgl`). A failure uploads the results and traces and opens, or
  comments on, the issue "Nightly E2E failed on main" with the failing scenarios
  (`scripts/e2e-failures.js`) and the run link.
- `.github/workflows/unit-nightly.yml` (#521): the whole unit suite on `main`, on Linux and Windows (#696), every night (05:47 UTC)
  and by hand. A run's gate is its selected tests, so this is the net for a failure the selection
  missed: a red suite opens, or comments on, the issue "Nightly unit suite failed on main" with the
  run link.
- `.github/workflows/preview.yml`: test environment. Triggered by the Deployer, publishes the
  pre-release `preview-pr-<n>` from the PR branch: the Windows build by default, `-f os=macos`,
  `linux` or `all` for the others. It keeps the builds a pre-release of the same commit already has
  (`-f rebuild=true` forces them) and skips `npm test` when the PR head has `ci/tested`.
- `.github/workflows/deploy.yml`: production. A pushed `vX.Y.Z` tag (the app's **Promote to stable**
  pushes it) packages the app on `windows-latest` (win32 x64), `macos-latest` (darwin arm64),
  `macos-15-intel` (darwin x64) and `ubuntu-latest` (linux x64, AppImage and tar.gz), runs
  `npm test` on each, launches each package in simulation until it quits by itself
  (`scripts/smoke-package.js`, `xvfb-run` on Linux; a failure stops the release) and publishes all of
  them as the release `vX.Y.Z`, marked latest. A manual run on `main` publishes a prerelease
  `vX.Y.Z-rc.N` instead, to try a build before tagging it. A job skips `npm test` only when the PR's
  CI tested the same tree.
- `.github/workflows/release-engine.yml`: the engine. A pushed `engine-vX.Y.Z` tag publishes the engine
  package, on Linux only.

**Releasing the app or the engine** (#46): this repository has two products
(`products` in `.craftorio/project.yaml`), each with its own version, changelogs and tag.

1. Check that every change to mention has a changeset (`npx changeset`, named `<slug>-<issue>.md`). The
   release run lists the merged issues without one before its suites and in its Ship gate.
2. Start the **Release** workflow: from Code & Build › Releases or a roadmap's cut line for the app, from
   the Start panel (Advanced parameters) for either one, with Product `app` or `engine` and the Version
   the changesets lead to (`1.2.0`). A wrong version stops the run before the suites and says both.
3. The run writes the version (`node scripts/release-product-version.js app|engine`): the app's in the
   root `package.json`, `apps/desktop` and the packages of its fixed group; the engine's in
   `packages/engine` only; both with their changelogs and the lockfile. Then both suites run on it.
4. Answer the Ship gate. **Ship** pushes the local `main` and the product's tag only: `vX.Y.Z` starts
   `deploy.yml`, `engine-vX.Y.Z` starts `release-engine.yml`. Nothing is published before that.

The first release of a product, or one whose version was set by hand, is released as it is when its
version is already the one asked: no changeset, no version commit, only the tag.

Standard GitHub-hosted runners are free for public repositories; CI still runs only what a change
needs, so it stays fast, and every job has a `timeout-minutes`. A pull request from a fork gets the
same tests and a green or red `test` check, but records no `ci/tested` status (its token is
read-only), so preview and deploy run the tests themselves. Never use a self-hosted runner
(`runs-on: self-hosted`) on a public repository: a fork's pull request could run its code on that
machine.

**Actions quota in the app.** The Usage screen has a **GitHub Actions** card: this month's quota
minutes (multipliers applied) against the included ones (`actionsIncludedMinutes` in
`settings.json`, 2,000 by default for GitHub Free), per runner, with a warning at 80%. It reads
`gh api users/<login>/settings/billing/usage`, which needs gh's `user` scope
(`gh auth refresh -s user`, optional: without it the card says so). When the quota is exhausted,
the `ci` step of `software-development` does not wait for checks that never start: it finishes as
`failed` with `failure_class: infra` and "GitHub Actions quota exhausted until <date>", and goes
straight to the `ci_failed` gate (no fix round).

The CI/CD agents use the GitHub CLI (`gh`) or the GitLab CLI (`glab`), which must be
authenticated (`gh auth login` / `glab auth login`).
