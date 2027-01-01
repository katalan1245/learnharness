# Night build: four groups

Status: **approved by the owner (2027-01-01)**, including the four night branches. Building.

All four are built overnight. Each gets tests, a browser check in the six looks (desktop and
iPhone sizes), a Docker build, and a deploy to Railway. Nothing here changes the desktop
release.

## How it's delivered

- **Four stacked PRs**, one per group, in this order: A → B → C → D.
  - Each PR's branch starts from the one before it (`claude/night-a` … `claude/night-d`), so you
    merge them in order and each one shows only its own changes.
  - This needs your OK to push those four branches besides my usual one.
  - Group A also carries tonight's sidebar fix (Papers no longer stays selected).
- **Railway:** after each group passes its checks, I deploy that group's branch, so by morning
  production runs everything (branch D). If a group fails its checks, I stop that group, leave
  production on the last good one, and write up what failed in its PR.
- **If something can't be finished** without a decision from you, I build the parts that are
  clear, skip the rest, and list it in the PR. I don't guess.

## A. Features from the original LearnHarness (rebuilt in our code, no cherry-picks)

I read what each upstream change does and write it fresh against our code, in the Sleek look
system and with the phone layouts.

1. **Side-by-side right panels.** The right panel can split into columns, so a paper, a demo and
   the Drawing Pad can sit next to each other. It's a single column on the iPhone, as today. This
   includes the Drawing Pad improvements: zoom, reopening where you last pinned it, and the
   question being optional.
2. **Session Structure.** A timeline of the session in order (phases, questions, demos, cards),
   with filters it remembers for each session. It opens in the right panel.
3. **Move to folder.** On a session row in the sidebar (and a long press on the iPhone).
4. **Import queue.** See what's being imported and cancel it.
5. **TikZ full screen, and interactive demos open in the right panel.**
6. **Folded answers.** Recall and explain answers sit in an "Answer" section you open.
7. **Shortcuts.** One-key shortcuts you can change and that stay changed across restarts; moving
   between panels by keyboard; Enter works from wherever you are.
8. **Small fixes:**
   - inline math on the text line in Safari (iPhone)
   - dictation says why it failed and keeps a Stop button visible
   - large images are accepted
   - diagram text with semicolons renders
   - a button to reset the graph display settings
   - the desktop server stays up until a quit can no longer be cancelled
   - the Electron EPIPE log loop
   - code blocks on flashcards are left-aligned
   - quiz answer keys drop stray full-width punctuation

**Not included:** upstream's transcript restyle (it would fight our six looks), its plugin-API
additions, and its Linux arm64 builds.

## B. Daily reminders on the iPhone

- **Delivery:** web push to the Home Screen app.
  - You add LearnHarness to the Home Screen from Safari, open Settings, and tap "Turn on
    reminders" once. iOS asks for permission only after that tap.
  - Safari tabs can't receive push.
  - The push key pair is generated on the server and saved as Railway variables. It is never
    printed or committed.
- **Content:**
  - flashcards due, for example "12 cards due · about 6 min"
  - on days you haven't studied, also the next course lesson
  - tapping the notification opens that review or lesson
- **Timing:**
  - one reminder a day at a time you set (default 19:00), in the phone's time zone
  - none on days you've already studied (the 10-minute rule from C)
  - none when nothing is due and there's no next lesson
- **Back-off when ignored** (a day with no studying counts as ignored):
  - after 2 ignored days in a row → every 2nd day
  - after 4 more → twice a week
  - after that → once a week
  - one day of studying puts it back to daily
- **Weekly summary push:** Sundays at the reminder time. It doesn't count toward back-off.
- **Settings:** on/off for each device, the time, and a test-notification button.

## C. Progress dashboard

- **Where:**
  - PC and Mac: a new "Progress" row in the sidebar, under Knowledge graph, Courses and Papers
  - iPhone: at the top of the Activity tab
- **Study time, counted as active time:**
  - time in a lesson, practice, flashcard review, paper or video, while the window is in front
    and you've touched it in the last 2 minutes
  - the app sends small heartbeats to the server, so the iPhone and PC add up
  - **a streak day is 10 minutes or more**
- **What the page shows:**
  - current and best streak
  - today and this week's time, and a 12-week calendar grid
  - cards reviewed and due
  - lessons finished, with each course's progress
  - the topics that grew most (from the knowledge graph)
- **Weekly summary card:**
  - time, streak, lessons finished, cards reviewed and topics that grew
  - also sent as the Sunday push (B)

## D. Paper and video tools

1. **Highlight → flashcard.**
   - A "Make card" button on a highlight in the paper reader.
   - The tutor writes a question and answer from the passage. You can edit it or drop it, then
     save it into the Flashcards deck for that paper.
2. **Video notes.**
   - A "Note" button on a video pauses it and saves the current time with your text.
   - Notes show in a list under the video; tapping one jumps to that moment.
   - The tutor can read your notes.
3. **Search across papers.**
   - The Papers list's search box searches the full text of every paper, plus your highlights
     and notes.
   - Each result shows the matching line and opens the paper at that page.
   - The tutor gets the same search as a tool.
   - The text is pulled out of each PDF once and kept in the paper store.
   - "Ask about a passage" already exists (Ask / Explain simpler), so it isn't in this plan.

## Later, not tonight

- **Version number.** Our desktop release and the original's are both 0.9.3. I'll ask you how to
  number ours before the next desktop release.
- **Docs, README and screenshots,** once you say the features are finished.
