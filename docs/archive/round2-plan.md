# Courses round 2, Clear all data, desktop app: plan (awaiting approval)

All the decisions below are the owner's answers (2026-12-18). Three parts,
each delivered as its own PR in this order: A, B, C.

## A. Courses round 2

Builds on `docs/archive/courses-plan.md` (round 1, live).

### Decisions

| Topic | Decision |
|---|---|
| Checkpoint form | A Practice-mode session (problems through the existing `problem` / `conclude` tools) over the module's lessons |
| Pass rule | **Every lesson shown:** at least one problem per lesson of the module; a lesson counts as shown when one of its problems is solved (light hints OK). A miss names exactly which lessons fell short |
| After a miss | The course proposes 1–2 short fix lessons on exactly what was missed, then a retest. You can approve the fix, or choose **Move on anyway** |
| Retest | Only the lessons that fell short, with new problems. Passing it passes the checkpoint |
| Gating | **Soft lock:** the next module shows as locked until the checkpoint is passed (or Move on anyway). Opening a lesson there asks "Checkpoint not passed yet. Open anyway?" |
| Plan changes | Proposed **only when there's a reason:** the teacher may propose at a lesson's end; a checkpoint miss always proposes fix lessons; the planner proposes when you ask in "Talk to the planner". You approve or dismiss; the plan never changes on its own |
| Capstone | **You choose at the start:** the capstone lesson opens by offering a project (built and reviewed against clear criteria) or an exam (a long Practice session across every module, same pass rule as checkpoints). Passing either finishes the course |
| Pace | Optional, as decided in round 1 (details below) |

### 1. Checkpoints
- Opening a `checkpoint` lesson creates a **practice** chat linked to the course (today it opens a teaching chat).
- Course context for the checker:
  - the module's lessons, with their goals;
  - recaps and gaps;
  - the pass rule;
  - on a retest, only the lessons that fell short.
- New tool `checkpoint_result` (practice agent, course checkpoints only). It is called after the last problem with:
  - for each lesson: shown or not, plus a one-line reason;
  - for a miss: 1–2 proposed fix lessons (title, goal, minutes).
- The server checks the result against the rule: every lesson needs at least one concluded problem, and passed means every lesson shown.
- **Result card:**
  - Passed: "Checkpoint passed" and **Next lesson**.
  - Missed: the lessons that fell short, the proposed fix lessons, and **Add fix lessons and retest** / **Move on anyway**.
- **Add fix lessons and retest** does three things:
  - inserts the fix lessons (kind `teach`) before the checkpoint;
  - makes the checkpoint depend on them;
  - sets the checkpoint to "retest" mode for the missed lessons.
- Reopening the checkpoint after the fix lessons starts a new practice chat. Earlier attempts stay listed on the lesson.
- **Move on anyway** marks the checkpoint done with a "moved on" note. The page shows it as done with that note.

### 2. Plan change proposals
- One proposal format, used by three tools:
  - the teacher (lesson end);
  - the checker (fix lessons);
  - the planner (on request).
- Operations:
  - **add** a lesson (to a module, after a lesson);
  - **skip** a lesson (marked skipped, not deleted);
  - **move** a lesson;
  - **split** a lesson into two.
- Every proposal has a short reason.
- The teacher gets `propose_plan_change`. Its prompt allows it only for a real reason, for example:
  - you already showed the next lesson's content;
  - a gap needs its own lesson;
  - a lesson turned out too big.
- Proposals are stored on the course as pending. Where they show:
  - as a card in the chat;
  - in a "Suggested changes" box on the course page, with **Apply** / **Dismiss** for each.
- Applying one:
  - re-runs plan validation (prerequisites, ids) and bumps the plan revision;
  - is refused, with a message, if the plan changed since the proposal in a way that conflicts with it.
- Skipped lessons count as done for unlocking, but not toward progress.

### 3. Capstone
- The capstone lesson opens a teaching chat. The teacher's first message asks "Project or exam?" (an `ask_user_question` with the two options).
- **Project:**
  - the teacher sets a build task covering the course, with acceptance criteria;
  - you submit work over one or more sessions;
  - it ends with `lesson_done` when the criteria are met.
- **Exam:**
  - the chat hands off to a practice chat with the checkpoint rule over every module (each module counts as one "lesson" for the rule);
  - a miss proposes fix lessons, as checkpoints do.
- Passing the capstone finishes the course. The course page shows a "Course finished" header with the date.

### 4. Pace (optional)
- The course page has a small **Hours per week** control: set, change or clear it at any time. It is also filled in from the intake when you gave it there.
- With hours per week set, the course page shows:
  - **Estimated finish:** today + remaining estimated minutes ÷ (hours per week × 60) weeks, shown as a date.
  - **Ahead / behind:** compares two numbers:
    - expected: weeks since **Start course** × hours per week;
    - done: the estimated hours of the lessons you've finished.
  - The result shows as "On track" (within half a week's hours), "3 h ahead" or "2 h behind".
- Without hours per week, nothing about dates is shown, only the total hours (as today).

### 5. Testing
- Unit tests:
  - checkpoint rule checking;
  - fix-lesson insertion;
  - each proposal operation and its validation;
  - conflict refusal;
  - the pace math;
  - the soft-lock logic.
- Playwright at phone, sideways and desktop sizes, using seeded chats:
  - the checkpoint result card (pass and miss);
  - Add fix lessons;
  - Move on anyway;
  - the suggested changes box;
  - the capstone choice;
  - the pace line.
- A Docker production build before the PR.

## B. Clear all data

| Topic | Decision |
|---|---|
| What it deletes | **Learning data only:** sessions and chats, courses, the knowledge graph (including session folders and imported notes), background jobs, uploaded files and papers with their highlights, and debug recordings |
| What it keeps | Settings, model and API keys, subscription logins, plugins, the cloud password |
| Confirmation | A dialog lists what will be deleted, with counts (for example "42 sessions, 2 courses, 310 graph entries, 5 papers"). **Delete everything** enables only after you type `DELETE` |

- Where it lives: a "Danger zone" at the bottom of Settings → General, with a **Clear all data…** button.
- Server route `POST /api/data/clear`:
  - same login and origin checks as the other routes;
  - the body must contain `confirm: "DELETE"`.
- What the route does:
  - stops running background jobs and turns;
  - deletes the folders listed above inside the data directory, and nothing outside it;
  - recreates them empty;
  - sends the change events so every open window refreshes to an empty app.
- It works the same in local and cloud mode. In cloud mode it clears the server, so the phone and the PC both become empty.
- Tests:
  - exactly the listed folders are deleted and settings and keys survive;
  - the route refuses without `DELETE` or without login;
  - a Playwright check of the dialog.

## C. Desktop app for Mac (Apple Silicon) and Windows

The desktop app already exists in the repo and can already connect to your cloud
server (done in an earlier session). In that mode the app shows your server's
pages, so most changes reach it without a new install. What's missing is
installers built from your fork, and updates that come from your fork.

| Topic | Decision |
|---|---|
| Builds | Mac Apple Silicon (`.dmg`) and Windows x64 (`.exe` installer), built by the existing GitHub release workflow |
| Update source | Your fork's GitHub Releases (`katalan1245/learnharness`, public), not the original project |
| Mac updates | The app is unsigned (no Apple developer account), so it can't install its own updates. It checks for them and shows **Update available** with a button that opens the release page; you install by hand |
| Windows updates | Automatic, as now |

- Changes:
  - `electron-builder.yml`: the update feed points to `katalan1245/learnharness`. Mac builds are unsigned and not notarized.
  - `electron/main.cjs`: on Mac, an update check only shows the notice and the download button. It never tries to install.
  - `.github/workflows/release.yml`: the Mac job publishes unsigned builds on a tag. The Apple secrets are no longer required.
- How a release happens: I bump the version and, with your OK, push a tag like `v0.9.3`. GitHub builds both installers and attaches them to a draft release. You press **Publish** on GitHub (I can't reach Actions or publish releases from here).
- First install:
  - **Mac:** open the `.dmg` and drag the app to Applications. The first launch is blocked; go to System Settings → Privacy & Security → **Open Anyway** (once). If macOS says the app "is damaged", one Terminal command fixes it; I'll include it in the release notes.
  - **Windows:** run the installer. SmartScreen may warn ("More info" → **Run anyway**).
  - Then choose your cloud server in the app's connect screen.
- Testing:
  - I can build the Windows and Linux packages here only partly, so the real check is the GitHub run.
  - I'll verify the workflow change in a dry run where possible.
  - You confirm on your Mac and PC.

## D. Later: redesign (to plan after C)
- Your notes so far:
  - The title font looks like LaTeX and you don't like it.
  - The sessions list (search, folder button, and the Teaching / Practice / All / Papers tabs) feels random and needs a clearer structure.
- How: I start several design agents to propose a few complete directions (fonts, sidebar and session list, course page, phone layout) with mockups. You pick one, and I implement it as its own PR.
- This needs its own plan and your approval before any change.

## Not included
- Signing and notarizing the Mac app (needs a paid Apple account; can be added later with your secrets).
- An Intel Mac build.
- Backups or export before clearing data.
- Undoing a clear.
