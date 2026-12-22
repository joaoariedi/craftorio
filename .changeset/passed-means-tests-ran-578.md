---
"@craftorio/engine": minor
"@craftorio/shared": patch
---

"Passed" means that tests ran (#578): a suite that ran no test, or a selection with no test file, is reported as not tested and follows the project's answer to "A project with no tests", and the counts of Go, PHPUnit, Gradle, mocha, Vitest and RSpec are read (an unknown runner says "not counted"). Feature and Chore run the suite after every merge conflict, Style asks before it merges untested formatting, Test runs the whole suite once before it merges, and Chore reviews and builds a change of build files or dependencies (new setting: Build command).
