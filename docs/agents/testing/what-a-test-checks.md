# What a test should check

A test checks an intent, never the size or the exact content of the live repository (#661); a rule of `npm run check` already holds that, and a count in a test fails whenever somebody changes the product on purpose.

## Why a count of the live repository is not a test

- A pin of the repository's own state (how many scripts the page loads, how many globals it adds, how many channels a service serves, how many scenarios a suite has, the list of every agent of the bundled workflows, a recorded order of events) fails when a pull request changes the product on purpose. Two pull requests that touch the same screen then trip each other, and each owner fixes a number that protects nothing.
- Measured on the runs from 2026-12-01 (376 real runs): 179 had a red suite or E2E step, and 118 of those 179 were stopped by such a pin. Two files caused about half: `test/e2e-journeys-220.test.js` (45 runs) and the `MAX_CHARS` tests of `supervisor-tools.test.js` (22 runs).
- The repository's state is the business of a **rule**: `npm run check` (and the run's own check step) refuses a file over the cap, a suite over its budget, a screen with a wrong tag, a page list that is not generated, a module that owns no script. A test of that rule runs it on a **fixture** and proves it catches what it should; it never runs it on the live tree again.

## What to write instead

- **The behaviour that matters, on a synthetic input**: `list_workflows` never cuts its JSON in the middle (it clips whole items and says how many are left out), tested on a large generated list, not on the size of the bundled workflows today.
- **The list built from its source**: the agents list is checked against the files of the workflows folder the test wrote, not against the names of the bundled workflows.
- **A relation, not a literal**: the composition counts follow the sets they come from; a block of steps leaves only to steps that exist outside it, not to the list of today's steps.
- **The fields that matter**: a channel answer is checked on the fields its callers read, not with a `deepEqual` of the whole object.
- **A mode with a seed**: every mode a screenshot view lists has a seed behind it, not the literal list of modes.
- **No recording of a refactor**: a baseline recorded to prove a split did not change events (`engine-run-split-250.slow`, `simulation-adapters-353.slow`, `suite-split-titles-305.json`) went with the refactor; the unit tests of the parts stay.

## Before deleting a pin

Name the rule that covers its intent in the commit, and keep a test of that rule that fails on a fixture with the thing the pin caught. If no rule covers it and the intent is real (`contract-harness-339`, `platform-literals-351`, `i18n-every-screen-330`), keep it as a guard (`test/guards.json`: it runs in the run's `rule_check` before the review).
