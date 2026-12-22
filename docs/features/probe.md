---
order: 173.05
---

<!-- section:workflows -->
## Probe (`workflows/probe.yaml`)

Code & Build (#598). Goes the whole way on a throwaway copy, merges nothing and reports what it learned.

- **copy** (`throwaway_copy`): a clone under the workspace's `probe-copies/`, its origin your remote's URL.
  Your folder, branches and remote stay as they were; the copy goes at the report, at the run's end or at the
  next cleanup. It says the last probe's time and cost before it starts.
- **guard**: asks you, only when the tests point to a database or service that does not look like a test one.
- **install** and **build**: the project's commands, 30 minutes each.
- **checks**: the project's own lint, types and formatting.
- **suite**: its tests as they are; what fails here is "broken before".
- **break** (`break_on_purpose`): one operator changed in a source with logic.
- **suite_after_break**: the tests again; a new failure means the break was noticed.
- **deliver**: a harmless change on a `probe/<run>` branch made from your remote's default branch.
- **pull_request**: only when `open_pr` is on: opened, its checks read, closed, its branch removed.
- **pr_cleanup**: closes the pull request and removes the branch when the step before did not.
- **retry_command**: a stuck command gets a short turn that proposes another one, at most three tries per step.
- **report** (`probe_report`): each step (worked, time, what to do), what was broken before, what nobody
  noticed, the commands that work, the comparison with the last probe. It is the run's `report` output, kept
  in `<workspace>/probe/<project>/`.

A mistake is a discovery: every step goes on. The three step types are ordinary machine steps any workflow may
use. A project trigger `{ on: config_changed, workflow: probe }` starts it again when its settings or CI files change.

### Where you see it

- **The offer**: right after "Activate project", over the project's page. It says what the probe does (it runs your
  tests, in the copy), that nothing changes in your project, and the last probe's time and cost, or that they are not
  known yet. With a remote repository, a box (off) opens a test pull request: your team may get a notice. "Leave it
  for later" starts nothing. A new empty project is not offered it.
- **The launch**, from the offer, the Probe screen or the Start panel: a circle goes to the live runs' indicator, which
  pulses with the number of live runs, then the Oracle says where the run is. With reduced motion, only the number and the words.
- **The question**: while **guard** waits, the probe's row in the live runs' panel shows it; a click opens it on the run.
- **Understand › Probe**: the last report. One sentence, then each step (what happened, its time, the time in the queue
  apart, what to do), what was broken before, what nobody noticed and the comparison. "Run again" starts another one, and
  the screen says whether the `config_changed` trigger is declared and on.

### What it adjusts

When a real probe ends, the test and checks commands that worked replace the saved ones that differ. The screen says
how many it adjusted and, opened, shows both commands and an **Undo**; a command you put back is not adjusted again while neither changes. It leaves alone: an empty
command, `off`, one you changed while it ran, and everything after a simulated probe. The install and build commands
are only shown. Saving the project's settings keeps an adjustment or an Undo made while they were open, unless you edited
that command there. How changes land, when you publish and whether the AI merges are decisions: shown, never changed.
