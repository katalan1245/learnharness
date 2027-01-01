# Courses: plan (awaiting approval)

A **course** is a long, structured way to learn a big subject ("Transformers",
"Deep learning"), well above what a single lesson can hold. A planner interviews
you, checks what you already know, researches the field, and builds a real
course: modules, lessons, exercises, projects, readings and tests. Then the
course runs the lessons: **Continue** opens the next lesson, and the teacher
already knows where you are in the course.

All the decisions below are the owner's answers (2026-12-18).

## Decisions

| Topic | Decision |
|---|---|
| Name | **Course** ("New course", "Courses") |
| Role of the plan | The plan runs the lessons: each step opens as a lesson, progress is tracked, and the plan adapts as you learn |
| Intake | A short interview (goal, background, and optionally hours per week and a deadline: you can skip both), then a quick probe of what you already know, so known parts are skipped |
| Plan shape | Modules → lessons, with prerequisites. Each lesson has a goal and a time estimate |
| Research | The planner researches the field (key papers, good videos, classic courses) and attaches the best few to the lessons where they fit |
| Review before start | You see the full plan and can ask for changes in chat ("less math", "add a module on RLHF") before pressing **Start course** |
| Lesson start | A short check of the prerequisites, then teaching. The teacher knows the course, the lesson's goal, your earlier lessons and the attached material |
| Exercises | Not in every lesson: the planner and teacher decide where a lesson needs questions, problems or a project |
| Lesson done | The teacher suggests it with a short recap card; you confirm. You can also mark any lesson done, or reopen it, yourself |
| Lesson kinds | Teaching lessons, reading lessons (a key paper or video, read in the app with the teacher), hands-on projects, module checkpoints, final capstone |
| Failed checkpoint | The course proposes 1–2 short lessons on exactly what you missed, then a retest. You can still choose to move on |
| Plan changes later | The course proposes changes after lessons; you approve or dismiss them. It never changes the plan on its own |
| Pace | **Optional.** Without a time budget the course shows only the total estimated hours, with no dates and no ahead or behind. If you give hours per week (at intake, or later on the course page, where you can change or clear it at any time), it shows an estimated finish date and ahead or behind. No reminders (those come with the review reminders feature) |
| Where it lives | iPhone: a **Courses** tab in the bottom bar, in Activity's place. Activity moves to an icon in the Sessions header. PC: a **Courses** entry in the sidebar. Each course has its own page |
| Course chats | The planning chat and the lesson chats open from the course page. They are hidden from the Sessions lists (Teaching / Practice / All) but can be found by search |
| Paper links | Included in round 1: papers found by research (arXiv or PDF links) are saved into uploads, so reading lessons open them in the paper reader. Any lesson also gets a general "add paper from link" |
| Modes | Courses work in both local and cloud mode. Only the paper reader parts stay cloud-only, as today |
| Delivery | Two rounds (below) |

## Round 1

### 1. Course data
- One file per course at `<data>/courses/<id>.json`, written atomically like the other stores (`src/store/courses.ts`).
- Shape:
  ```
  Course {
    id, title, subject, createdAt, updatedAt,
    status: "planning" | "review" | "active" | "finished",
    planningChatId,
    intake?: { goal, background, hoursPerWeek?, deadline? },   // both optional
    plan?: { summary, modules: Module[], revision },
  }
  Module { id, title, goal, lessons: Lesson[] }
  Lesson {
    id, title, goal,
    kind: "teach" | "reading" | "project" | "checkpoint" | "capstone",
    prereqs: lessonId[], estMinutes,
    exercises?: string,       // planner's note on what practice this lesson needs, if any
    resources: Resource[],    // paper | video | link, with title, url, why; saved paper path once imported
    chatId?, status: "todo" | "in_progress" | "done",
    recap?, gaps?,            // from the done card
  }
  ```
- A lesson is **ready** when all its prerequisites are done. "Next" is the first ready lesson that isn't done, in plan order.
- The chat records gain an optional `course: { courseId, lessonId? }` link. A planning chat has no `lessonId`. Chats with a course link are filtered out of the Sessions lists but still show in search.
- API routes, behind the same login as the rest:
  - `GET /api/courses` (list), `POST /api/courses` (create from a subject)
  - `GET /api/courses/[id]` (read)
  - `POST /api/courses/[id]` (start the course; mark a lesson done or reopen it)
  - `POST /api/courses/[id]/lessons/[lessonId]/open`: creates the lesson's chat the first time, then returns its id.

### 2. The planner (the planning chat)
- **New course** asks for the subject. It creates the course and its planning chat, then opens that chat.
- The planner is a new agent kind, `course`, with its own prompt folder `src/agent/prompts/course/`. It reuses tools the app already has:
  - the question tools for the interview;
  - quiz questions for the quick probe;
  - research jobs (several facets in parallel: syllabus and order, key papers, best videos, common pitfalls and prerequisites);
  - the video finder.
- New tool `course_plan`: the planner writes or revises the whole plan in one call. The server checks it before saving:
  - every id is unique;
  - every prerequisite exists and the prerequisites have no loops;
  - every module has at least one lesson;
  - estimates are within bounds.
  
  If anything fails, the planner gets the problem back and fixes it.
- The plan shows in the chat as a card (modules, lessons, kinds, estimates, resources), with an **Open course** button.
- You ask for changes in the same chat, and the planner calls `course_plan` again (revision +1).
- **Start course** on the course page moves it from review to active.
- **Paper import:** for each paper resource with a PDF link (arXiv abs links are turned into pdf links), the server downloads it into uploads with the same checks as uploads:
  - PDF type only;
  - a size cap;
  - fetched through the existing safe-fetch path.
  
  The lesson then links to it. If an import fails, it falls back to the plain link.

### 3. Course page and navigation
- **iPhone:** a Courses tab in place of Activity, and an Activity icon in the Sessions header. **PC:** a Courses entry in the sidebar that opens the courses list.
- **Courses list:** title, progress bar (lessons done of total), next lesson, and a **New course** button.
- **Course page:**
  - At the top: the title, your goal, progress, total estimated hours, a large **Continue** button, and **Talk to the planner**.
  - Below, the modules as sections. Each lesson row shows its status (done, ready, locked, in progress), kind icon, title and time estimate. Tapping it shows the goal, the resources and an **Open lesson** button.
  - A locked lesson can still be opened, after a "prerequisites not done" confirmation.
- Phone, upright or sideways, and PC layouts follow the existing screens. Course lists and pages refresh on the same event stream as sessions, so phone and PC stay in sync.

### 4. Course lessons
- **Opening a lesson** creates a normal teaching chat linked to the course, titled after the lesson. The lesson's resources are listed at the top: papers open in the reader, videos in the video card.
- **Course context** is added to the prober and teacher prompts for linked chats:
  - the course subject and your goal;
  - this lesson's goal, kind and exercises note;
  - the recaps and gaps of finished prerequisite lessons;
  - the resources.
- **Short check:** the prober gets a course-lesson rule. It checks only this lesson's prerequisites briefly, then hands off. Everything else stays as in today's lessons.
- **By lesson kind:**
  - **Reading lessons:** the teacher guides you through the attached paper or video (paper reader Ask and highlights work as now).
  - **Project lessons:** the teacher sets a build task with clear acceptance points, then reviews what you send back (pasted code, files or screenshots).
- **Done card:** a new teacher tool `lesson_done` with a recap and gaps. It shows a card with **Mark lesson done** and **Not yet**. Confirming saves the recap and gaps to the course and offers **Next lesson**. The course page also has manual Mark done and Reopen.
- Knowledge graph extraction runs as for any lesson.

### 5. Testing
- Unit tests:
  - plan validation (loops, missing prerequisites, ids);
  - next and ready lesson logic;
  - course store reads and writes;
  - the route guards;
  - PDF import (type and size checks, arXiv link rewrite);
  - prompt context assembly.
- An end-to-end check with Playwright at iPhone upright, sideways and desktop sizes, on the dev server and a Docker production build:
  - a sample course with a scripted plan;
  - the course page;
  - Continue opening a lesson;
  - the done card;
  - the tab bar and Activity icon.
- One real planner run against a live model on production, to judge the plan quality.

## Round 2 (after round 1 is in use)
- **Module checkpoints:** a Practice-mode session targeting the module's lessons, with a pass rule. A miss produces a proposal of 1–2 fix lessons plus a retest, with "move on anyway".
- **Plan change proposals** after lessons (add, skip, reorder, split), shown on the course page and in the lesson's done card, for you to approve or dismiss.
- **Final capstone:** a larger project or exam that covers the whole course.
- **Pace (optional):** only when you've set hours per week. Hours per week and the estimates give a finish date, and an ahead or behind line on the course page. You can set, change or clear hours per week on the course page at any time. Without it, nothing about dates is shown.

## Not included
Reminders and notifications, sharing courses, ready-made course templates,
several people on one course, certificates, a calendar.
