# How a test waits for the screen

An E2E step waits for the state it needs, never for a moment (#696).

- **Wait on the state, with the suite's usual timeout.** Assert what the screen shows (`expect(locator).toBeVisible()`, `toContainText`, `toHaveCount(0)`, `expect.poll(...)`) with the suite's own timeout (`LOAD_TIMEOUT`, 20 to 30 s), so a loaded CI machine is slow but not red. The wait ends the moment the state is true: a long timeout costs nothing when the screen is quick.
- **Never a short fixed wait after a click.** Two scenarios lost 14 CI rounds in a week (the backlog "Resume on a stage run on its own", live-updates "A gate I answer shows answered") because a step gave the screen 5 s (`AT_ONCE`) to react after a click, and the same commit failed and passed.
- **Do not read the state once.** `if (await button.isVisible())` answers for this instant. When a dialog may show one of two things, wait for either (`first.or(second)` then `toBeVisible`) and branch after that.
- **`AT_ONCE` is for a behaviour that is itself "at once"**: a screen that must change without waiting for a push, a menu that opens on the click. Then the time is measured from the event the behaviour reacts to (the reply arriving, the key pressed), with the assertion written as a state; it is not a margin to hide a slow machine.
- **Measure a scenario you touched**: `npx playwright test --repeat-each 20` on the scenario passes 20 times in a row on the same commit, before and after the change.
