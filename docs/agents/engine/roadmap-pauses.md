# Roadmap pauses (#141, #368, #391)

The three ways to pause a roadmap, where each one is written and when each one stops.

| Control | Writer (`packages/engine/domains/roadmap/roadmap.js`) | Stops |
|---|---|---|
| Roadmap bar › Pause › **Pause after this stage** (#391, the default) | `pauseAfterStage`: `scope: { stage, pauseAfter: true }` on the current stage | When the current stage is over: every item of it still starts (also those waiting for a slot); then `advance` pauses with "Stage N done" (`scopeOver`, the scope cleared) |
| Roadmap bar › Pause › **Pause now** (#269's pause) | `setState(…, 'paused')` | At once: nothing new starts, runs in progress go on |
| Stage ⋮ › **Pause after current step** (#368) | `pauseStage` (`pausedStage`, `pausedAt`) and each run's `pause()` | Each run of the stage after its agents finish the current turn; the roadmap pauses at once |
| Stage ⋮ › **Run this stage** (#141, a start, not a pause) | `setState(…, 'running', { stage })`: `scope: { stage }` | When that stage is over, as Pause after this stage |

- `roadmap:pause` takes `after: 'stage' | 'now'`; nothing passed is `now`, so the budget cap (#206),
  the self-healing update cycle (#279) and the control channel (#336) pause at once as before.
  `roadmap:cancel-pause` drops a `pauseAfter` scope: the whole roadmap runs again.
- A pause after the stage is a scope, so the scope's rules apply: no cut line's release run (#260)
  and no live refill (#164) starts before Resume (on the last stage it pauses instead of ending,
  `advance`'s `more`); a failure in the stage pauses at once (`pausedBy`); human gates still wait.
- A running roadmap held by a cut line (no stage in progress) pauses now; a stage run on its own
  (#141) already stops after its stage, so `pauseAfterStage` leaves it as it is.
- The screen tells the two scopes apart through `RoadmapModel`: `scopedStage` ignores a `pauseAfter`
  scope ("stage N only" is #141's), `pausingAfterStage` is the bar's "Pausing after stage N" badge
  (with Cancel pause), read from the file so it survives a reload. Resume from a Pause now taken
  meanwhile runs the whole roadmap (the screen sends no stage).

## A skip of the item that paused the roadmap (#804)

`itemAction` sets a roadmap paused by the item back to `running` on a retry or a skip, and the channel's
`dispatchRoadmaps` starts the next work at once. So the screen asks first: `RoadmapModel.nextAfterSkip`
mirrors `advance` and names what would start (a stage's planned items, a release, a live refill), or
null when nothing would: no dialog, the skip as ever. `skipDialog` (`packages/ui-kit/kept-work-dialog.js`)
offers to go on or to stay paused; staying is `roadmap:item` with `keepPaused`: `pausedBy` and `error`
are cleared, the state stays `paused` and the bar reads plain Paused until Resume. `keepPaused` only
counts on a skip. A retry, a park and the roadmap's own skips (`skipClosed`, the base-health `skipItem`)
are as they were.

## A stage inserted before the running stage (#697)

A stage put before the stage whose run is in progress (a save, a drag, an add stage, a Product Owner
proposal) waits for it: `RoadmapModel.waitsFor` names the running stage while the first open stage is
an earlier one, and `advance` then only steps the running stage (its planned items still start, a
failure still pauses). Once that stage is finished, the inserted stage starts before any stage after
it. An item parked at a human gate (#395) is not running: it holds nothing. The screen shows the
inserted stage's "Waits for stage N" badge (`roadmap-stage-waits`) instead of Next; only the running
stage is current.

## An item that waits for its PR's merge (#797)

A run that waits for a PR it did not merge itself (`feature` in Remote mode waits in its
`pr_monitor` step since #809, `pr_review` gate in older runs; the merge happens on the platform) is no
failure: its item is `waiting_merge` (derived in `roadmap-status.js`, never stored), with `error: null`
and `pr: { number, url, state, detail, checkedAt }`; a run in the monitor adds its last card (`ci`,
`review`, `conflicts`, `comments`, `result`, `error`: roadmap.js `mergeGateOf` from `run.prMonitorCard`),
drawn by `backlog-roadmap-pr-card.js`. The run ends on the merge, and its stage with it.
It is not finished, so it holds its stage and no later stage starts from a base without that work, and
the roadmap keeps running (`stageStep` does not pause on it). The owner's Skip goes on without the merge.

- `roadmapRun` only looks at the PR cache (`run-pr.js prCache`): it runs on every draw and poll.
- The PR is read on a dispatch and when the Roadmap opens (`backlog:get`, in the background), both
  under the cache's 5 minutes, and fresh on a `backlog:sync`. `roadmap:get` and `backlog:state` never
  read, and neither does the dispatch of a workspace that opens (its starts never wait for gh).
- Merged: the item is done, stored with `mergedCommit`. Closed: failed, "PR #n was closed without
  merging", and the roadmap pauses as for any failure. A failed read keeps it waiting (`pr.state:
  'unknown'`, `pr.detail` says why).
- Fork + PR (#738): a PR known only by its number is placed on the project's upstream (`prOnProject`).
- A roadmap the old rule paused (`pausedBy` this item, "finished without merging") goes on by itself
  (`advance`) once its item waits or is done. A parked item (#395) whose run ended this way stays
  parked until the PR merges or closes.
- Known limit: a closed PR stays in the cache until the app restarts, so a PR reopened meanwhile is
  only seen then.

## The items' files after a merge (#640)

- When: every dispatch (a run that ends, a merge seen, an edit, the start-up; the minute check dispatches
  again when the base's commit moved, a push from outside the app), before the roadmap advances, also while
  it is still `planned` (nothing starts then). `packages/engine/service/roadmap-files.js` checkRoadmap.
- What: each planned item's `## Expected files` (always from the issues' text) against the committed tree of
  the project's base (`baseRefCandidates`): kept, `moved` (git's `-M` history, to the last name; a folder with
  its trailing slash), `split` (a folder whose files went to several folders, or a file deleted in a commit
  that adds one beside it or with its name: "rewritten") or `gone`. `(new)` paths are not expected to exist.
  The new path replaces the old one in the item's `fileMap`; the issue's text is never rewritten.
- Only the paths a line lists count (#967): `` `src/a.js`, `src/b.js`: why `` lists both; in `` `src/a.js`: reads
  `accounts/runs.json` `` the second is context, never a file of the item nor one to review. The refinement's parser
  (`expected-files.js` `listedEntries`), also for an item with no `fileMap` yet and the free lane's issues.
- Model: only for a `split` path, in the background (never in a simulation, never inside the dispatch);
  until it answers, or with no answer, the path stays in `review`. The question carries the text of all the
  item's issues; the answer is per item and stays in the map (the change's `chosen`): a restart does not ask again.
- Order: `rebuildOrder` builds who waits for whom (a dependency, a shared file, a folder against a file under
  it; none for an item the owner let share files, "Run anyway") and what changed since the last time (kept
  until the next difference), plus the clashes with the order set by hand (kept as it is). Stored as `fileOrder`.
- Start: right before an item starts, its files are checked again against the base as it is now and against
  what the running items really changed (their worktrees); an item with paths to `review` never starts beside
  another one, and starts alone.
- Free lane (view only): while a planned item waits, small issues (complexity up to 2) or `type:refactor`
  ones that the live roadmap could pick too (`roadmap-pickable.js`: open, to do, no epic, no PR, no run at work,
  not to enrich) and that meet nothing of the feature (the running items, what they changed, the waiting items)
  are offered; none start by themselves. With none, the lane says why.

## An item its refinement stops (#1036)

| `issueRefresh.state` of a planned item | Its files |
|---|---|
| `failed`, `question` (about an issue it still holds open) | Reserve nothing: it cannot start until the owner acts |
| `refreshing`, `correcting` | Reserved: a dispatch follows its end; the later item's row names it |
| `retry`, `bypass`, none | Reserved once selected, as any candidate |

- One rule: `refinementStops` in `roadmap-issues.js`, used by the dispatch (`service/issue-refresh.js` `hold`, on the issues
  just read), `startable` and `rebuildOrder`. A simulated item or roadmap is never stopped by it.
- `startable` still returns a stopped item that nothing else holds, without comparing the later ones with it: the dispatch
  reads its issues again, which is how one whose issues were all closed is skipped. Whether the failed issue of a group
  is closed comes from the synced backlog (`closed(key, null)`); `closed(key, item)` is always false for an item read from
  the platform.
- A stopped item that may start after all (its failed issue just read as closed) is compared by `startHold` with what is at
  work and what started in the same step, also in a project whose base cannot be read.
- It still holds what depends on it, and waits itself for a running item that shares its files.
- `markWaits` compares an item with the earlier ones in refinement that nothing holds, never with a later one. The free lane
  counts every item in refinement as work in progress. Such a wait never pauses the roadmap as stuck: the item in
  refinement is selected, or has no reason of its own.
- `rebuildOrder` knows only the item's own copies of its issues, which carry no state: for a group whose failed issue was
  closed, the order may miss a file wait until the item starts. The selection and `startHold` still hold.

## Two items on one translation catalog (#618, #1035)

A shared file holds the second item, with one exception: a translation catalog whose keys both issues declare,
with none in common. An issue declares them on the catalog's own line under `## Expected files`, straight after its paths:

```
- `packages/shared/i18n/en.json`, `packages/shared/i18n/pt-BR.json`: keys `settings.row_remove`, `settings.row_rename`
```

- Format (`expected-files.js` `declaredKeys`): only keys in backticks separated by commas, for every path of the line; a
  final period, or a semicolon and a remark, may follow. Added, changed and removed keys are all declared. An empty list,
  a wildcard, other text among the keys, or another line that lists the catalog without keys makes the evidence
  incomplete. In a group, every issue that lists the catalog declares its keys.
- A catalog (`isCatalog`) is a `.json` file inside a folder named `i18n`, `locales`, `locale`, `translations` or `lang`.

| Shared path | Verdict | Reason |
|---|---|---|
| The same exact catalog, complete keys on both sides, no overlap | `independent` | `keys_disjoint` |
| Equal keys, or parent and child (`a.b` and `a.b.c`) | `conflict` | `keys_overlap` |
| Keys missing, malformed or with a wildcard; a catalog reached through a folder or a pattern on either side | `unknown` | `keys_missing` |
| A running item changed keys it did not declare, or its keys cannot be read or are stale | `unknown` | `keys_undeclared` |
| Any other file: source code, a lockfile, a changelog, a generated output (no trusted record of its inputs), other JSON | `unknown` | `unsupported_format` |

- Only `independent` releases a file, and an item starts only when every file it shares is independent. With several
  problems the reason is the first of `unsupported_format`, `keys_undeclared`, `keys_missing`, `keys_overlap`, whichever
  side has it.
- The comparator (`packages/engine/engine/edit-scopes.js` `compareEdits`) compares edit records
  `{ path, format, operation, scope, source }`: declared in the issue (`declaredEdits`) or read from a run's diff (`diffEdits`).
  It is pure. A new format is one more entry of its `FORMATS` table; the comparator and the schedule do not change.
- One rule: `sharedEntries` in `roadmap-schedule.js`. The order, the dispatch, the screen, the free lane and the last look
  before a start all go through it. A file wait of `fileOrder.waits` keeps the verdict of every file both items name
  (`overlaps: [{ path, verdict, reason }]`), without the keys of a run's diff. The keys come from the issues' text, never from the stored `fileMap`: a catalog
  moved on the base since the issue was written holds until the issue names its new path.
- A running item: each dispatch compares its catalogs with the base commit (`service/roadmap-files.js` `catalogKeys`) and
  keeps the keys in memory (`changedKeys`), never stored; a draw or a poll runs no git. While its worktree is not ready, the keys it declared count.
- Stale evidence holds. A recorded worktree that is gone keeps the files already known and loses its keys
  (`keys_undeclared`). `startHold` reads the running items again right before each start. When the base cannot be read or
  the file check fails, it compares the stored `fileMap` and the text just read, and either one can hold.
- Generated outputs: no step regenerates them after a merge, and a "generated by" header does not prove that the inputs are
  independent. One in a translations folder is known only by a `generated` in its path or on its line of the issue; the
  file's content is not read for a header, so an issue must not declare keys for a catalog that a script writes.
- The card translates `waitFiles` (`{ waitsFor, files: [{ path, why? }] }`); `unsupported_format` never reaches its `why`, and `waitReason` keeps its English text. `backlog:sync`
  dispatches when it changed a planned item's text. Run anyway is still the owner's only: nothing sets `allowSharedFiles`.
- Limit: disjoint keys written at the same place of a catalog can still conflict in git. The conflict shows in the merge as any other.
