---
order: 173.1
---

<!-- section:workflows -->
## CI (`workflows/ci.yaml`)

Code & Build (#285). Changes the pipeline or the release process through a pull request, proven on the
platform before the merge (CI and release changes cannot be proven locally). Always Remote: change (the
developer edits `.github/workflows/*.yml` or `.gitlab-ci.yml`, or applies the release-flow template of input
`template`: milestone, per-merge, train or rc-stable, its pipeline, `.changeset/config.json` and
`.craftorio/project.yaml`) → validate (a read-only agent lints locally: actionlint, `glab ci lint`; a finding
goes back to the developer, then to you) → secret scan (#49) → open the PR → its checks in the PR monitor. A red
CI goes back to the developer with the job's log at most `max_ci_rounds` times, then to you. A green CI stops at
the release gate, yours only: the release process before and after (who tags, when, what is published) and the
secrets to add on the platform (listed, never written into a file). Approving merges the PR; after the merge a
template run sets the project's release flow (Releases › "Change to release candidates" starts it).

Every pull request a run opens in Remote or Fork mode (this workflow's, a feature's, a fix's, the version's) is a
draft until its whole pipeline passed (#621). The run and the PRs screen show it "draft, testing", then "ready for
review":

- every check passed on its last commit: ready, and the auto-merge goes on from there;
- the project's CI does not run on pull requests: ready at once, saying where it was tested;
- a red check: back to the developer, still a draft;
- a CI that never starts on drafts: noticed after 10 minutes and said, with what to do;
- a repository with no drafts (private, on GitHub's free plan): the whole suite runs on this computer first, then the
  pull request opens ready, and the run says so.

The one exception is the sync of a fork: its pull request, from the fork to itself, opens ready after the suite ran
here, because the run ends there.
