---
"@craftorio/engine": minor
"@craftorio/front-build": minor
"@craftorio/shared": minor
---

Draft until green (#621): every pull/merge request a run opens (Remote and Fork, GitHub and GitLab, the version's and a hotfix's second one) is a draft until its whole pipeline passed, then marked ready for review; a project with no CI on pull requests gets it ready at once ("tested on this computer"), a red check goes back to the developer as a draft, a CI that skips drafts is noticed and explained, and the run's card and the PRs screen show "draft, testing" and then "ready".
