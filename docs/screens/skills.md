---
menu: Skills
order: 80
---

One folder per skill in `<workspace>/skills/<id>/SKILL.md` (Claude Code format).

**Self-improvement**

**Automatic retrospectives** has three modes, and the line under the controls says when the saved one lets them run:

- **On**: they also run while the Night watch is off.
- **Only at night**: they run only while the Night watch watches.
- **Off**: no automatic retrospective starts.

If the mode cannot be saved, the control and the line go back to the saved one and the error shows below.

**Learnings inbox**

The count shows how many retrospective proposals are waiting for review. Each card shows
the target file, the trigger, the source run and log evidence, and the proposed diff.

**Apply** writes the proposal to the workspace and records the owner and the time.
If the file no longer matches the diff, the card shows that the proposal is stale and
the file stays intact. **Dismiss** closes the card without editing the file. Proposals
that affect mandatory checks remain visible for review and require a regular workflow change.
