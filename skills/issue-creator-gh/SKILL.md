---
name: issue-creator-gh
description: Files, updates or comments on GitHub issues with the gh CLI, after searching for duplicates, using the issue-writing structure (context, evidence, decisions, verifiable acceptance criteria). Use when an agent must record a bug, an enhancement or a follow-up on GitHub.
uses: [issue-writing]
summary: "Search for duplicates, create/comment/edit issues with gh or glab, existing labels only (new ones only when a person confirmed them)"
used_by: "issue (code_analyzer, issue_filer), backlog planner (#30), any agent that files issues"
---

# Issue creator: GitHub (gh CLI)

Requires an authenticated `gh` (`gh auth status`). Write the content following `issue-writing`,
in the issues language the Language line names; this skill covers only the commands.

## How to call gh

Call `gh` **bare, in the Bash tool, one command per call**, with `--repo <owner>/<repo>` on
every command (the working directory may be a worktree or another repository). No PowerShell
tool, no full paths, no `;`/`&&`/pipes, no files: long bodies go inline with `--body "..."`
(escape inner double quotes). Filter JSON with `--json` + `--jq`.

## Steps

1. **Find the repository**: `gh repo view --json nameWithOwner --jq .nameWithOwner` (or take it
   from the task).
2. **Search for duplicates**, open and closed:
   `gh issue list --repo <r> --state all --search "<2-4 keywords>" --json number,title,state --limit 20`.
   Try two different keyword sets. If one covers the problem:
   - add what is new as a comment: `gh issue comment <n> --repo <r> --body "..."`;
   - or, when the task list itself changes, edit the body: `gh issue view <n> --repo <r> --json body --jq .body`,
     then save the full new body inline through the REST API,
     `gh api --method PATCH repos/<r>/issues/<n> -f body="<full new body>"` (keep the existing content;
     the REST call works on every recent gh, #612).
3. **Check the label exists**: `gh label list --repo <r> --json name --jq '.[].name'`. Use only
   existing labels (`bug`, `enhancement`, `documentation`…); don't create labels. Only exception:
   your task lists labels a person confirmed creating (the issue-tracker's review gate): create
   exactly those that are still missing, once, `gh label create <name> --repo <r> --color <hex>`.
   The issue's type label `type:<t>` (#277, one per issue, the task's type or the one you propose)
   goes on only when the repository already uses `type:` labels (the list has some); one of them it
   lacks is then created like those the person confirmed. Without `type:` labels, leave it out.
4. **Create**: `gh issue create --repo <r> --title "<title>" --label <label> --body "<body>"` (one
   `--label` per label, `type:<t>` among them when step 3 keeps it). It prints the issue URL. A body
   with a product-wide "Decision (owner)" line has the Docs task "record the decision" in the
   repository's decisions log (see `issue-writing`).
5. **Link**: reference related issues in the body (`#<n>`); when a new issue splits or follows
   up another, comment on the other one with the new link.
6. **Dependencies** (#381): when the issue must wait for another one (ask or infer it from the
   task, the order of work or the same expected files; record the assumption), write it in the
   body as `## Depends on` with `- #<n>` lines, and add `## Blocks` with `- #<new>` to the other
   issue (its full new body inline, `gh api --method PATCH repos/<r>/issues/<n> -f body="<full new body>"`). Also link it natively when the
   API answers: `gh api --method POST repos/<r>/issues/<new>/dependencies/blocked_by -F issue_id=<id>`,
   the id from `gh api repos/<r>/issues/<n> --jq .id`; a failure keeps the body sections only.

## Output

Report the URL of each issue created or updated, and whether it was new, a comment, or an edit.

## Done when

Every problem ends up in exactly one issue (new or existing), each URL is reported, and nothing
was created with a label that doesn't exist.
