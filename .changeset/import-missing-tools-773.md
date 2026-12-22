---
"@craftorio/engine": patch
"@craftorio/front-build": patch
"@craftorio/shared": patch
---

An imported project that needs a missing tool is no longer stuck at activation: a JavaScript project without `node_modules` offers to install its dependencies in the project's copy (npm with or without a lockfile, pnpm, yarn, bun; a monorepo's at the root holding its lockfile), each missing tool names the folder and the exact command, a missing language runtime (PHP and Composer, Go, Python, Rust, Java) is named with the project's own setup command (`composer install`), Activate waits until something changes (with Check again), and the tray's "Tools missing" item says what is missing and opens the import at that list (#773).
