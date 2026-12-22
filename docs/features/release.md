---
order: 252
---

<!-- section:workflows -->
## Release (`workflows/release.yaml`)

Code & Build (#630: the old `e2e-release.yaml` name still runs it; the whole E2E suite is part of
every release). Decides "this set is good, ship it" (#260): the work of many runs merges into the
local base one after another, and a release run checks their sum. For a Node project (a
`package.json`), it first writes the release's version (a semver such as `1.2.0` or `v1.2.0`) into
`package.json` and the root of its lockfile and commits it on the run's branch, so the suites check
the commit Ship tags (#325; a name that is not a semver, a project without `package.json` or a lower
version writes nothing and the run log says why). It runs the project's whole unit suite, then its
whole E2E suite (`e2e_suite: skip` for a project without one), then its exploratory suite (#222:
`exploratory_suite`, off by default and turned on by the Releases screen and a cut line for a
project with a `test:e2e:exploratory` script; a failure blocks like any red suite), in its own worktree of the local
base, with no agent while they are green; a test that fails there is never waved through as
"failing on the base too". A red suite calls the developer with the history since the last release
(the runs, their issues, decisions and handoff notes, the commits). First comes a **triage** (#258):
each failure is classified, with no file changed, as a stale test (the issue or commit that changed
the behaviour on purpose), a regression (the commit, run, issue that broke it), the environment or a
flaky test (it passes run alone, or passed on the last green whole run of the same code). The release
is the first place where the `@slow` / `@webgl` lanes and the exploratory battery run, so a failure
is often not a regression. Environment only: the red suite runs once more with no change, then
`regression_failed`. Stale tests: **fix_tests**, the only step where the developer may edit tests
(`edits_tests: true` there alone), updates just those tests with their evidence and never production
code. A regression: **fix**, the production fix, tests untouched. Then both suites run again, at
most `max_rounds`: the unit suite whole, the E2E suite first only on
the feature files that failed in its previous round, then whole once they pass (#324: only a green
whole pass leads to Ship). Then the **Ship** gate, yours only (never the supervisor, a timeout or
`--auto-approve`): **Ship** merges the run's version commit and fix, pushes the local base to
origin (never forced), tags it with the release's name and runs the optional `build_command`; it
is refused when the local base moved since the suites ran (another
run merged: check the release again) or when the tag already names another commit. **Hold** ends
the run with nothing pushed (resume it from the gate to ship later).

When the run needed a fix or a second round, a **Release summary** step runs before Ship (#290): a
cheap read-only agent (Sonnet, one turn, 5 minutes, no edit, no web) gets the round-by-round trail,
every triage round's classes and evidence, every test updated as stale (the Ship gate lists them too,
to read before shipping), every fix round's `summary`, `regression`, `test_notes` and commit, both suites' results, the fix
branch's `git log --stat`, the release's version, the project's version and its last tags, and
writes a verdict line, a Timeline table, The fixes (what, why, and whether each was a regression, an
older defect or the machine), Before you ship (the diff's size, what Ship does, anything that does
not match, e.g. the version against `package.json`) and Follow-ups. It leads the Ship gate's
message, is saved as `release-summary.md` (Reports in the run's Artifacts) and is linked from the
release on the Releases screen. It is a recommendation: the choices are unchanged and only you
answer the gate. A run with one green round of each suite skips it; a review that fails or times out
never blocks: the gate opens with a line saying the summary is missing.

The next release (Code & Build › Releases) holds what merged since the last one: the runs merged locally and
(#686) the runs whose pull request merged and that no release tag holds yet, plus the issues the base's commits
since the last tag close or name (`Closes #n`, `(#n)`; a run's own PR number is not an issue). A project whose
backlog is not synced reads its issues' labels from GitHub / GitLab (once each), else takes the type of the commit
that closes them, so the notes' sections and the suggested version follow its bugs and enhancements.

It starts from Code & Build › Releases, or when a roadmap reaches a **cut line**: "Release here"
on a stage of the Roadmap draws one after it, with the release's name, and the stages after the
line wait until that release shipped (a held or failed release pauses the roadmap there; a release
run of that name started from the Releases screen is the line's too). Roadmaps without cut lines
run as before. A release is an item of the roadmap of its own (#555), not a field of the stage
before it: `{ kind: 'release', id, name, status?, runId?, shippedAt? }` between two stages of
`roadmap.stages`. Disabling, emptying, moving or removing a stage leaves it in place, and a
disabled stage before it is skipped without holding it. The owner adds it ("Release here"), moves
it (↑ ↓ on its dashed line, one stage at a time, onto a stage with no release), renames and removes
it, each edit in the roadmap's history (Undo); a running or shipped release cannot be moved nor
renamed. Right after its dashed line the Roadmap draws its card in every state, a planned one
included: Planned, the stages it closes and the release run's estimate. The screen draws and edits
the roadmap folded (`RoadmapModel.foldReleases`: each entry as the `release` of the stage before it,
the ones with no stage before them in `leadReleases` with their place) and saves it unfolded
(`unfoldReleases`); the service gives a new release its id. An older roadmap's
`release` on a stage is read as a release entry right after that stage, with its status, run and
shipped date. Shipping records the release (version, date, issues, runs, cost, test results,
notes) in `<workspace>/releases/<project>.json` and marks its issues **Released** on the Backlog.
The discovery cards linked to one of those issues (`links.issues`) are marked Released too: their
`links.release` becomes the release's version, and a card keeps the first release that shipped it.

**Initiatives reach Released** (#312). Once Ship is accepted and the tag pushed, the release starts
`sdlc-release` once per initiative (an item with an `intent.md` in the project's documents' location,
`docs/work` or a separate documents repository) whose `issues:` hold an issue of the release, with the
version as its `version` input. The issues are the recorded release's, so a base already on origin still
counts. Each run shows on the Run screen as started by the release run's chain;
its accept stays your gate. The initiative moves to `stage: released` only when the release holds its last
issue (`record_release`); one with issues still open gets its `deploy.md` row and stays `building`.
Issue-only items, a project with no intent, a Hold and a release run that failed (a red release CI, a
build failing after the tag) start nothing, and an initiative already released with this version is
skipped. A run that cannot start (one run at a time and a slot taken) is told to you in a notification
naming the item and the version, to start it by hand.

**Products** (#46). A repository that releases more than one thing declares them in
`.craftorio/project.yaml`:

```yaml
products:
  - id: app                      # what the run's Product input names
    folder: apps/desktop         # where its package.json (or pyproject.toml) is
    tag_prefix: v                # its tag: the prefix and the version, v1.2.0
    version_command: npm run bump-app  # writes the version, commits nothing
    paths: [packages/ui]         # optional: its other folders
    changelog: [CHANGELOG.md, CHANGELOG.pt-BR.md]  # optional: its release notes, source first
  - id: engine
    folder: packages/engine
    tag_prefix: engine-v
    version_command: npm run bump-engine
```

A release run then releases one product: its **Product** input (not needed with only one) and its
**Version** (`1.2.0`, `v1.2.0` or the product's own tag). Before the suites the run calls the product's
own command, checks that it wrote the version asked and commits every file it changed on the run's
branch; Ship tags `<tag_prefix><version>` and pushes only that tag. The run stops before the suites,
with nothing committed or tagged, when no product or an unknown one is chosen (it names the declared
ones), the products of the manifest have an error, the version is not a semver, is lower than the
product's or its tag names another commit, the command fails or commits by itself, or it wrote another
version (both are said). A product already at the version is released as it is, without a command, a
changeset or a version commit: that is how a first release goes out. The last release is the product's
own last tag (the review and the fix read the commits since it, or the repository's history without
one); another product's tag never counts. In a repository with a `.changeset` folder, the merged issues
that touched the product's folders since then and have no changeset of its packages
(`.changeset/<slug>-<issue>.md`, or `#<issue>` in its text) are in the run log and in the Ship gate: you
can ship anyway. The Releases screen and a cut line release the main product, the one tagged `vX.Y.Z`
(else the first declared); release another one from the Start panel (workflow **Release**, Product and
Version under Advanced parameters). Its shipped release is recorded under its tag and never counts as
the main product's last release. A simulation reads the same things and writes, tags and pushes nothing.
A repository without `products` is released as described above.

**Release notes** (#224). Right after the version, the **Release notes** step (`type: release_notes`)
writes the product's notes: a `## [x.y.z] - YYYY-MM-DD` section, its items grouped by type
(#280: Breaking changes / Features / Fixes / Performance / Other) with their `#n`, on top of each file of the product's `changelog` (default
`<folder>/CHANGELOG.md`; this repository: `CHANGELOG.md` and its translation `CHANGELOG.pt-BR.md` for the
app, `packages/engine/CHANGELOG.md` for the engine). The items come from what merged since the product's
last tag, read before the version command consumes the changesets: each changeset of the product's
packages gives its user-facing line, under its issue's type (the issue's `type:*` label, else the
strongest conventional prefix of the commits that close it: breaking > feat > fix > perf), else by its
level (`major` / `minor` under Features, `patch` under Fixes; a `minor` or `major` one never goes below
Features), and a merged issue with no changeset is still listed, under its own type (no type: Other), from
its real title (the app passes the titles of the next release's issues as the `issue_titles` input; the
commit's subject, without its `WIP ` / `#n:` prefix, only stands in for a missing one). docs / test /
chore / ci / refactor and the other types fold under Other. This deterministic draft gives a translation
file (`CHANGELOG.<language>.md`) the same items under translated headings (Mudanças incompatíveis /
Funcionalidades / Correções / Desempenho / Outros). In a real run the step's agent, `notes_writer` (the cheap model, one turn: about one paid
call per release), gets the drafted sections and writes the one-line summary, user-facing wording and
the pt-BR translation; a failed turn or an unusable answer keeps the draft, with a warning in the log.
The same version written again replaces its section. The files are committed on `release-fix-<run id>`
before the suites, so Ship merges and tags them; the Ship gate shows the section and names the merged
issues that had no changeset; to change the section before it ships, Hold, commit your edit on that
branch and resume from the gate. A simulation writes nothing, calls no model and says which files and items it would write.
#685: a project that declares no products is a single product: its root `CHANGELOG.md` gets the section from
what merged since its last tag. An existing `## [Unreleased]` section (Keep a Changelog) becomes the version's
section: its items stay where they are and the generated items are added once (one whose `#n` it already lists is
left out; Added / Fixed match Features / Fixes). A project with no `CHANGELOG.md` gets none created, and the Ship
gate says so. The notes saved in Code & Build › Releases (input `release_notes`, filled only when edited there)
are the section written, instead of the draft and the agent's turn. A shipped release whose suites were green at
their first round (no review turn) gets its summary made from its run, so the Releases screen opens it. The feature and fix runs add the changesets: the developer adds
`.changeset/<slug>-<issue>.md` (each package changed, `patch` / `minor` / `major`, one user-facing line)
when it changes a package's code, none for a change of only tests or docs.

**Release candidates and stable releases** (#489). There are two kinds of release. A **candidate**
(`vX.Y.Z-rc.N`, N counting the merges since the last stable) is recorded for every merge into the
base, with its run and its issues, and the project's Deploy workflow publishes it as a prerelease,
never as the latest. The **stable** release is a candidate promoted without a rebuild: its commit is
tagged `vX.Y.Z` and pushed, and Deploy renames that candidate's release and marks it latest. Code &
Build › Releases lists the candidates since the last stable (newest first): **Promote to stable**
opens a dialog with the suggested version (the #436 suggestion over the issues since the last
stable: major on `breaking`, minor on `enhancement`, else patch), editable before you confirm; a
commit without a candidate is refused with the reason. **Hold** keeps the night's train from
promoting a candidate (click again to release it); the next merge makes a new candidate. The
**release train** runs when the Night watch ends: with merges since the last stable and the base
check green on the last candidate's commit, it promotes it when the night permission **Promote a
release** is on (off by default), else proposes it for the morning; a red base check or a candidate
on Hold holds it and says why. A cut line still starts the full release run above.

### One branch or two: environment branches (#588)

A project works one of two ways, set in Project settings › General › Branch:

- **One branch** (the default, Production branch empty): runs land on the base branch, and Ship
  pushes that branch and tags it, as above.
- **Two branches** (GitLab Flow's environment branches): the work lands on the **work branch** (the
  Base branch field: `develop`, `staging`, `hml`, `qa`… any name) and is deployed to a test
  environment from there; the **production branch** (`main`, `master`, `prod`… any name) only moves
  when a version goes up or an urgent fix lands. The names are the project's own: every screen and
  message says them, and no code or prompt looks for a branch by its name (the settings,
  else the repository manifest's `branches: { work, production }`; one name twice is one branch).

```
 feature runs ──┐  ┌── fix runs
                ▼  ▼
 work      ──●───●───●───●───────────●───●──▶   (develop, staging, hml…)
                       │  release run │  ▲
                       │ tests, notes │  │ urgent fix brought back
                       ▼  Ship        │  │
 production ───────────●──────────────┼──●──▶   (main, prod…)
                      tag v1.2.0      │  ▲
                                      │  └── urgent fix: starts from production, lands there
```

- **Runs, the roadmap and pull requests** start from and go to the work branch.
- **A version goes up**: the release run tests the work branch as it is and writes the version and
  the notes there. Before Ship the gate card shows what goes up since the last version and the
  branch it goes to (`ship-target-branch`, `ship-goes-up`). On Ship, Craftorio first checks
  production and the tag (nothing is pushed when either is wrong), pushes the work branch, then
  takes **exactly the tested commit** to production by the input `production_landing`:
  - `merge` (the default in Local mode): a fast-forward push, or, when production only holds an
    earlier version's pull request merge, a merge commit whose files are exactly the tested commit's.
    A protected production that refuses the push gets a pull request instead.
  - `pull_request` (the default in Remote and Fork modes, a team working by pull request): Craftorio
    opens the pull request from the work branch to production with `gh` / `glab`; its description
    lists the changes and issues since production, in the project's language, with the suites'
    counts. In Remote and Fork modes the run then **waits** at `wait_approval` ("waiting for the
    team to approve the version", with the link the platform's CLI returned, never one written by a
    model), sees the merge by itself (a `pr_monitor`, as a feature's run does) and puts the tag; in
    Local mode it stops at **Ship failed**: merge it, then Try again. A pull request
    closed without merging stops at **Version's pull request closed** (Try again / Stop). A team
    that merged more into the work branch while the version waited lands those changes too: the
    run then puts no tag and says what production holds beyond the tested commit
    (`landed_with_more`), for the owner to decide. A pull
    request merged with a squash counts as landed too: one commit on what production had, with
    exactly the tested commit's files.
  The tag goes on production after the commit landed (`domains/releases/release-production.js`).
- **Where the version comes from (#613)**: in Remote and Fork modes (input `mode`, filled by the
  app) the version is made from **origin's work branch**, fetched at the start; the version's
  commit is made on top of it in the run's own copy and goes up from there. The person's local
  branch is not needed nor changed, except a fast-forward when it has nothing of its own. In
  Local mode, a remote that is ahead is asked about before anything is tested (**The team has new
  changes**: "the team has 2 changes you do not have here", **Bring them** recommended), never only
  in the log. A project with one branch and no remote is unchanged.
- **The remote moved while the suites ran**: the Ship gate says what is new (`remote_moved`) and
  offers **Test again** (brings it into the release's branch and runs the suites again) or Ship
  what was tested. In Local mode the push of the local branch is refused while origin has changes
  the version has not: the gate says so, Ship stops before merging anything and **Ship failed**
  offers Test again. The Ship gate also lists what goes up (changes and issues between production
  and the version, in the person's language, the same list before the first version) and says
  "N changes are not in this version" when origin has more.
- **Issues delivered into the work branch**: GitHub and GitLab close an issue only when its pull
  request enters the default branch. When a feature's pull request merges into a work branch that
  is not the default one, Craftorio comments on each issue (naming the branch and the commit) and
  closes it (the default, `close_issues_at: merge`). With `close_issues_at: release` in the project's
  `.craftorio/project.yaml`, they stay open until the version goes up.
- **The project's own automation**: with `release_ci: wait`, the run waits for the CI runs the push
  to production and the tag start, and tells their result; Craftorio does not publish again. #687: the app
  fills `wait` when the repository has a CI file a version tag starts (GitHub Actions on `push: tags`, GitLab on
  `$CI_COMMIT_TAG`); the project's or the repository's own `release_ci` still wins.
- **The release's mode (#687)**: a release takes the mode its project's runs take: this project's Feature / Fix
  parameters, the repository's `kinds` (`.craftorio/project.yaml`), then the run defaults (the wizard's pick, the
  ways-of-working profile); Local when none says. The Releases screen says it before Run checks. In Remote and Fork
  modes on **one branch**, Ship never pushes the base: it pushes the tested commit to `release/<tag>`, opens the
  version's pull request to the base and waits for the team's checks and merge (**Waiting for the team's
  approval**), then tags the team's merge (the tested commit, its squash, or the merge commit that brought it in).
- **An urgent fix** (`workflows/fix.yaml`, `hotfix: true`) starts from production in every mode:
  the run's `base_branch` becomes the production branch and `work_branch` the work branch when it
  starts (`service/seed-runs.js`), and the run log and the Start panel (`start-hotfix-branches`)
  say where it starts, where it goes and, in Remote and Fork modes, that there will be two pull
  requests. A common fix and a project with one branch start from the work branch as before.
  - **Local mode**: it lands on production, then is brought to the work branch, local and pushed
    alike (`bring_to` on the push step: a fast-forward or a merge, never forced; a conflict or
    uncommitted changes are said and do not fail the run). With "Push after the merge" off, the
    local work branch gets it at once.
  - **Remote and Fork modes** (#611):
    - **Two pull requests**: the first goes to production. Once merged, `bring_pr` opens a second
      one from the same branch to the work branch, linked to the first and to the issue.
    - **Followed by the same run**: `bring_monitor` watches the second one; a run cut between the
      two resumes watching it. Nothing to bring (the work branch has it already) ends well.
    - **Conflict**: said, and a fix round of the run resolves it on its branch; never forced.
    - **End**: `success` with both merged; `failed` with the first closed; `partial` with the
      second closed, saying the work branch did not get it.
    - **Fork**: the first one goes to the original's production; the log says so at the start,
      and the run stops when it opens it if the original refuses it.
- **The hotfix lane** (#787, `fragments/hotfix-lane.yaml`): with `hotfix: true` a fix lands in minutes, not after
  the whole pipeline.
  - **The exception**: a hotfix is the only run that reaches the base before its whole suite is green (the owner's
    decision of 2026-12-13 against `quality-not-negotiable`). The whole suite still runs, right after the merge.
  - **Rollback first**: the Start panel asks whether a rollback solves it and, when the project has a release,
    offers a revert of the last one (`start-hotfix-rollback`, `workflows/revert.yaml`) before the hotfix.
  - **Before the merge**: reproduce, develop (the smallest change with its regression test), the rule, secret
    and dependency checks, then `hotfix_tests` (the tests of the touched files and their direct dependents,
    `scope: affected`, no whole-suite fallback), `hotfix_smoke` (the project's `smoke_command`, else the E2E
    tagged `@smoke`; none configured: the run says so at the start) and `hotfix_review` (one reviewer on a fast
    model, blocking only on correctness and security). No code review round, whole suite, E2E nor verify step.
  - **The owner's gates stay**: a breaking change still writes its migration notes and waits at the breaking
    gate; `approve_before_merge` waits at **Your approval (hotfix)** (`hotfix_validate`) before the merge.
  - **The merge**: Local mode merges and pushes at once (`push_main`). Remote mode opens the pull request with
    no CI wait and `pr_monitor` merges it with the owner's bypass (as for factory PRs) when the only thing in the
    way is the CI still running or the branch protection; never over a check that already failed, a change
    request or a conflict, with the project's merge method (else a squash). Without the right to bypass, the card
    says the run waits for the CI. Only the hotfix's own pull request: the second one, to the work branch, follows
    the project's auto-merge as any other. Fork + PR: the
    pull request opens with no CI wait and the original's maintainers merge it.
  - **Right after** (**Verifying after the hotfix**, `hotfix_verify`, `base_check: false`): the whole test command
    (Local: on the merged base; Remote: on the run's branch as it was merged), and the CI on the base started by
    hand where the platform allows it (`gh workflow run <ci> --ref <base>`). The run stays open until it ends.
    Green ends the run and says so; a suite that could not run (no test command, the environment) ends partial
    with nothing filed.
  - **Red after the hotfix** (`hotfix_red`, a failed test, not the environment): a fix issue is filed with the
    failing tests and the hotfix's commit (labels `bug`, `hotfix-followup`), the person is notified (phone push
    when enabled), and the gate offers **Revert the hotfix** (a child revert run) or keeping it to fix forward.
  - **On screen**: the run's banner (`run-hotfix-banner`) says it is a hotfix, which tests ran, which were
    postponed and that the whole suite runs after the merge.
  - **Brought back**: the two-branch behaviour above (#611) stays; the verification runs right after the merge
    into production, before the second pull request, whatever it says; not green there, the run ends partial
    even when the work branch already had the hotfix.
- **Diverged branches** (somebody changed production by hand): the release run checks right after
  the version step, before the suites, and stops at the **Production changed** gate with the
  commits production has and the work branch has not. **Bring them** merges them into the release's
  branch (refused on a conflict, never forced) and the suites run on the result; **Stop** ends the
  run with nothing pushed. Ship checks again before pushing anything. The Ship and Try again merges
  keep merge commits (`keep_merges: true`), so production's commits brought in stay ancestors even
  when another run moved the local work branch meanwhile.
- **Stopping halfway**: a work branch that moved since the check (`moved`), a refused push
  (`push_refused`) or a diverged pair (`diverged`) leaves
  production as it was and nothing tagged. A restart finds production already at the commit and
  only tags; a second Ship does nothing.

```
 Two branches, a version going up

 1 release run   ─► version + notes on work ─► suites ─► Ship gate: "N commits go up to <production>"
 2 Ship          ─► check production and the tag ─► push work ─► merge (or pull request) ─► tag
 3 pull request  ─► wait_approval (the run waits) ─► merged by the team ─► tag only
```

Full Git Flow (a `release/x` branch, its fixes going back) is not supported yet.
