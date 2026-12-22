---
order: 300
---

<!-- section:workflows -->
## Write doc (`workflows/write-doc.yaml`)

Plan & Design. One run per stage document of a work item (`docs/work/<item>/intent.md`, `spec.md`
or `plan.md`, with its pt-BR translation next to it), started from the **New item** composer at
the top of the **Documents** screen (#319): the idea, a suggested title with its dated folder, where
to start (Intent, Spec or Plan), a reference screen and several writers (AI Arena), with the time and
cost estimate. While the writer works the composer shows the run's four steps and Stop; when the document is ready, you can read it, select a passage to ask for a change, answer outstanding product questions and sign off.

With Claude, Intent uses Opus 5.5 for drafting and the interview, and Haiku 5.5 for review.
Spec and Plan use Fable 5.2 for writing and review, and Fable 5.2 also refines their issues.
You can still choose a provider and model for a run. Arena keeps its Codex and Grok contributors.

Where the documents live (#259): by default in the project's own repository, `docs/work/`. A project's
Settings › **Documents live in** can name another project instead, a documents repository such as
Craftorio's `craftorio-docs`, with its folder (`intents`). The Documents screen then lists, edits and
accepts there. A write-doc run takes its worktree and its `write-doc/<item>-<doc>-<run>` branch from that
repository and merges into its default branch at the accept. The writer and the reviewer still read the
project, and the accepted plan's issues are still filed in the project's repository. The run gets
`docs_repo`, `docs_folder` and `docs_branch` from the project when it starts; without the setting they
are empty and `docs/work`, as before.
The document is written in the language the project declares (`.craftorio/project.yaml` `language:`), and every prompt of the run (the writer's, the reviewer's, the `[Language]` line and the JSON instruction) says that same language (#795), even when the documents live in another repository.

Attached images (#897): the images you attach when you start the run are kept in the item's `images/`
folder, in the same commit as the first draft, and each one the document names is a link to its file, in both
languages. An image with the name of an earlier, different one is saved as `<run>-<name>`, so older documents
keep theirs. Images attached to a change request stay in the run.

Publishing (#652, #290): with **Commit and push automatically** on (Project Settings › Documents), every
act of the Documents screen is one commit pushed at once, and a run's record pushes the documents
repository (`push_docs`); never a force push. It is **on by default** for documents in a separate
repository that has an `origin` remote (#799); off by default in the product's own repository (unless the
manifest's `docs.push: true` turns it on for the team), and never for local-only documents. Your own
choice in Project Settings wins: turned off, the acts are committed on this computer only, and the
Documents screen says how many changes are not pushed ("N changes saved on this computer only"), with a
link to Project Settings › Documents, until you turn it on or push the documents repository yourself.
Before anything is pushed, a content check refuses a personal path (`/home/<user>/`, `C:\Users\<user>\`) or a token-shaped string, in the files as they will
be published **and in every commit sent** (#796): a line one act added and a later act removed would
still be in the remote's history. The act then stays **Not published** with the file, the line and the
commit that added it. Once the line is gone from the document, the next publish or sync sends the
waiting acts as **one commit** (`docs: N changes (squashed)`) built from the document as it is now; the
original commits stay on this computer under `refs/craftorio/docs-backup/<time>`, never pushed. A run's
`push_docs` never rewrites the base: it stays blocked and says to remove the line in a new commit and
squash the commits that held it before pushing by hand.

**Local only** (#304) keeps the documents in a git folder of the workspace that is never pushed nor part
of any repository; the Documents screen and the runs work the same. The project wizard asks where the
documents live when a project is created or imported (#475: local only by default on an import, so
Craftorio never commits into a repository unasked, and this repository by default for a project it
creates; or another repository; an import whose `.craftorio/project.yaml` declares `docs` follows it
unless answered); a new documents repository is not created by Craftorio yet, so that choice is refused with
what to do (create it on the platform, add it to the workspace, pick it in Settings).

| Stage | Who | What it does |
|---|---|---|
| scope | writer | Reads the item and lists the screens of the app worth showing |
| evidence | the screenshot command | Captures those screens (never blocks) |
| compete | up to 5 writers **in parallel** (`writers` 2-5 only) | **Arena mode** ("Several writers", #648): each writer drafts the document on its own; at least one must answer |
| draft | writer | Writes the first draft and its translation (`document.md` in the run folder); in Arena mode it merges the best of the drafts into one |
| automatic_review | reviewer | Checks the draft for corrections supported by the available evidence. Uncertain suggestions are omitted. |
| automatic_apply | writer | Applies verified changes before the document opens, fix by fix (#894): the safe ones are written in one commit, and a fix on protected text (a requirement, a decision and its answer, a risk, a code block) or without a match in the translation is left out of both languages. An answer that adds, removes or moves protected text, or changes a heading or the front matter, is refused whole. The run's events record what was applied, what was not and why (`document.review`). This step is skipped when there are no suggestions. |
| edit | you + the writer | Ask for changes to a selection or section without restarting review. Answer required questions, then sign off. **I don't know** is a valid answer. |

## From the Plan to the Roadmap

When Documents creates a new epic, it includes the outcome and how to verify it. After filing the
child issues, it adds their links, technical stages and dependencies. A signed choice to deliver
several issues in one pull request appears in the epic and those issues. This describes the
delivery plan. To run those issues together, select them together in the Backlog.

After sign-off, **Create issues** starts the `plan_to_issues` step. It uses the strongest model of the
configured orchestrator to read the signed intent, spec and plan, the code on the project's base,
and the current backlog. Documents shows progress while the agent cuts the work into small,
independent issues in construction order. The service files the issues under their epic and saves
the stage plan and requirement coverage for later visits. If the agent needs an owner decision,
the service uses the recommended answer when the signed plan leaves room for it. Each affected
issue records the recommendation and its source. The expandable summary keeps the complete
question and alternatives. Optional suggestions stay in the summary.

When refinement finds a contradiction with a signed requirement, Documents shows the signed
statement, evidence from the code, a proposed alternative and the affected issues. The epic and
issues wait for reconciliation. **Recheck plan** reads the current signed documents and code again
without changing them. Creation can proceed once refinement cites new evidence in the signed
documents or code for each conflict. Until then, Documents keeps the conflict visible and the
mechanical fallback unavailable.

#### Mockups in the issues

Each issue links the images cited by the requirements it serves, in a `Mockups` section before the technical part
(#938). The list comes from the spec's text, so it is complete even when the agent leaves an image out. Cite an image
in a requirement as a relative link, or by its name alone when it is in the item's `images/` folder:
`[menu.png, home.png]`. A requirement that cites no image asks for none, and an outside web page is not a mockup.

Every link points at a fixed commit. When the documents are on GitHub or GitLab, that commit is on the remote's documents
branch, and whoever can open the repository can open the link. Without a remote, the link is the path from the repository's
root with `?at=<commit>`. An image of another site keeps its own link.

A signed decision prevails over an older image. When both differ, the issue says what differs under the image's link and
names the document and the decision. The UI review follows the decision and does not report the screen for it.

Before the agent starts, Create issues reads every image the spec's requirements cite. If one is missing, empty, not an
image, or only on this computer, nothing is filed, not even the epic. Documents shows the requirement, the file and the reason. Fix
the image or the spec, publish it when the documents have a remote, then choose **Create issues** again: it reads the
current documents. To cite a file that does not exist yet, write `(new)` after its name.

#### After the issues are created

Each issue records the date, branch and commit used for refinement. When a later issue needs
something an earlier issue creates, the later issue has a complete product part and a provisional
technical part. Its first line names the earlier issue, the `refine-on-pull` label marks it, and
Expected files lists the paths already known. The stage plan shows which issues are provisional.

**Put on the Roadmap** adds the filed stages in order. When the project's effective limit is one
run at a time, each issue gets its own stage. Repeating Create issues or retrying an interrupted
filing reuses the epic and issue numbers that were already created. If the agent cannot produce a
valid draft and has reported no conflict, Documents offers **Create unrefined issues** with a
notice. This copies the signed plan's steps using the previous filing path.

Outputs (pipelines, chains): `document` (the draft's text) and `issue` (the issue the run was
started from, when there is one). #648: the former Writer & Reviewer (`writer-reviewer.yaml`) and
AI Arena (`ai-arena.yaml`) workflows are aliases of this one: a saved pipeline, a repository
manifest or a roadmap stage that names them runs `write-doc.yaml`. Their screens left the menu;
past runs still open from Workflows › Runs › **Open run**.
