# Study plan (plan)

2027-01-02. Written and built the same night; Raz asked for it built tonight, with smaller choices
picked and listed in the pull request.

**Goal:** give a goal and a date, and the app schedules lessons and reviews around real progress.

**Choices made:**

1. One plan at a time, built on existing courses (no free-text goal that makes its own lessons). No
   course yet: point to New course.
2. Only the choices are stored (`<data>/progress/study-plan.json`). The schedule is computed from live
   course progress on every read, so a missed day moves work forward instead of piling up.
3. Study weekdays, every day by default. Lessons aren't split. The date prefills from the course's
   deadline.
4. Lessons done today stay on today (no refill). Too tight = more than 120 min a study day; the
   suggestion aims for 60.
5. On Progress, at the top, on the PC and the iPhone. No separate page.
6. No new notifications: the daily reminder names today's plan lesson, and on days off mentions only
   cards.
7. Weak spots from exam mode (`<data>/exams/weak-spots.json`, `{ version: 1, spots }`), one a study
   day, read tolerantly so this works with or without exam mode.
