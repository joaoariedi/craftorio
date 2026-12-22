---
"@craftorio/contract": patch
"@craftorio/engine": patch
"@craftorio/shared": patch
"@craftorio/ui-kit": patch
"@craftorio/front-ai": patch
"@craftorio/front-analyser": patch
"@craftorio/front-build": patch
---

Automatic retrospectives (#785): an answer cut by the model's output limit is asked once more, shorter, without counting as a second turn, so its proposal still reaches the learnings inbox (or, cut twice, what it wrote shows there as a partial analysis); the retrospective runs on Sonnet with twice the output room and asks for compact proposals; a failed one is a small note on the run it analysed and on its own Run screen, offers no Resume nor Ask the Oracle and stays out of the sidebar's run queue. Skills › Self-improvement gathers them: their own switch (on, only at night, off), at most 5 a day and 2 per finished run by default, each project's "Retrospective after" (moved from Settings › Workflow parameters) and the retrospectives that ran with their trigger, state and cost. A proposal whose diff miscounts its hunks is repaired instead of shown as stale; "stale" now means the file changed, and a diff that never applied says so.
