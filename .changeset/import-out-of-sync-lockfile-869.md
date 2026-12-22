---
"@craftorio/engine": patch
"@craftorio/front-build": patch
"@craftorio/shared": patch
---

A project whose lockfile is out of sync with its package.json now gets its dependencies installed by the import's button and by a run: when `npm ci` (or pnpm / yarn / bun's frozen install) refuses the lockfile, the install runs again without enforcing or rewriting it (`npm install --no-package-lock`, scripts still ignored) and the screen says so; with several lockfiles the most recent one whose package manager is installed is used and the screen names the one passed over; a failed install shows its reason instead of npm's "A complete log of this run" line (#869).
