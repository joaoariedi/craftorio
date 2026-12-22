# The machine's turn: one line per slot (#645)

How a machine-wide slot (a whole suite #455, an Electron screenshot #199, a project analysis #640) is given: first come, first served.

- **The slot** is a file `<locks>/<name>.slot` (`packages/engine/engine/machine-slot.js`; the folder is
  `<os tmp>/craftorio/locks`, or `CRAFTORIO_LOCKS_DIR`). Its holder frees it; a holder whose process is
  gone, or that held it over the slot's limit, is taken over.
- **The line**: whoever has to wait leaves a numbered place next to it,
  `<name>.<number>-<token>.wait` with `{ pid, host, asked, holder }`. Only the first in the line may take
  a freed slot, whichever process polls first. The order is `asked` (when it first asked), then the
  number. `acquireSlot`, `acquireSlotSync` (`scripts/test.js`, `scripts/screenshot.js`) and the single
  try `tryTake` (the build cache) all follow it.
- **The next suite goes to the end**: a run that frees the slot after its unit suite and asks again for
  its E2E suite waits behind everyone in the line. With nobody waiting it takes the slot at once.
- **A place left behind never blocks**: a waiter touches its place at each try (1 s). One whose process
  is gone (same host), or not touched for `PLACE_STALE_MS` (60 s: another machine, a reused pid, a
  process that hung), is removed by the next reader. A stopped run removes its own. A waiter whose place
  was removed while its computer slept puts it back with the same `asked`.
- **After a restart**: the run's `suite_slot` log carries `asked_at`. A recovered run whose wait was
  still open (no `suite_slot_turn` log nor `step.finished` after it: `slotAsksFromEvents`,
  `packages/engine/engine/suite-slot.js`) asks with that time, so it goes back ahead of who arrived
  later. A suite the restart cut while it ran had its turn: it asks anew. The screenshots step and the
  base check ask anew too. A run resumed from a step is a new run.
- **What the person sees**: `onWait(holder, { place, ahead, asked })` is called when the wait starts and
  each time the place changes. The run's chat and its step's log say "place 3 in line, after <run>,
  <run>" or "next in line" (the log's `message_key`, in the interface language). The Roadmap says the
  same on the running item (`run.suiteWait`, also in the light `backlog:state`) and on the base check's
  line (`place` and `ahead` of `baseCheck:changed`).
- A child of the holder (the suite's own `npm test`) inherits the slot by its token and never waits.
- Tests: `packages/engine/test/run/machine-slot-line-645.test.js`.
