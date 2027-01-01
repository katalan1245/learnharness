# Plan: animations for the teacher (then the redesign, then the desktop app)

Order (your choice): **animations → redesign → desktop app**. Each ships as its own PR.

## Your decisions so far

| Topic | Decision |
|---|---|
| Approach | A new `animation` tool with its own helper, next to `demo` and `visual` |
| What it makes | Mostly **light step-by-step explainer animations** in 2D: boxes, arrows, labels and highlights that move between steps, in the spirit of os-visualized.vercel.app. **3D only when the shape itself is the point** (a surface, a rotation, a vector space) |
| Scale | Small and quick, not big productions. They play in your browser or phone; the server only renders a few still frames to check them, with the Chromium it already runs for demos |
| Model | Your **Vision** model, like the visual maker: no new settings row (it has its own internal role, `animationMaker`, mapped to the Vision slot) |
| Player controls | Play/pause, timeline scrubber, step back/forward between labeled steps, speed 0.5×/1×/2×, a caption per step, replay, full screen. 3D scenes: drag to rotate, pinch or scroll to zoom |
| How often | When motion helps: change, motion or 3D structure. Usually at most one or two per lesson; prose and static figures stay the default |

## A. The animation tool

### What the teacher sees
- A new tool `animation` with inputs:
  - `title`: short, for the card;
  - `brief`: everything the helper needs (it never sees the lesson), meaning the objects, what moves, the steps with a caption for each, the camera, and any formulas or numbers.
- Like `demo` and `visual`, it runs in the background and the result arrives as a new message (usually 1–3 minutes). The teacher keeps teaching meanwhile, then points at the steps by name when it arrives.

### How the helper works
- The app ships a small **player runtime** inside the app, with no CDN. 2D scenes use SVG and need no library. **three.js** (with orbit controls) is added only to 3D scenes. Animations therefore work offline, on the phone, and in the sandboxed frame.
- The helper writes only the scene: a list of steps (caption and duration) and a `frame(t)` function that draws the picture at time `t`. Because each frame depends only on time, the scrubber, step buttons and speed all work the same in every animation, and the helper can render any moment exactly.
- It checks its work by looking, as the visual maker does:
  1. `write_animation` saves the scene.
  2. `render_frames` loads it in the app's headless browser. It reports errors and returns pictures of the start, the end and the middle of every step.
  3. The helper looks at the pictures, fixes what's wrong and repeats. The code refuses to finish until the current version has been rendered and looked at.
- A failure arrives as an honest "couldn't build it" message, like demos.

### The card
- It plays inline in the message and fits the lesson's light or dark theme.
- Controls are the full player from your decision above. Captions are shown on screen for the current step.
- It pauses when scrolled out of view or when the tab is hidden. If the system asks for reduced motion, it starts paused.
- Full screen works on desktop and on the phone in both orientations, matching the existing demo full screen.

### Settings
- No new model row. The helper uses your **Vision** model, like the visual maker, because it has to look at frames; the Vision slot's description now names it ("The assistants that draw, animate and read PDFs").
- Settings → Agent → tools gets an **Animation** on/off toggle, like the other artifact tools.
- Antigravity models aren't supported for it yet: if Vision is one, the job fails with a note to pick another Vision model.
- An **animation** on/off switch joins the other teacher tool switches, on by default.

### Teacher guidance (proposed prompt text, added to the demos section)
> ### `animation` — animated explanations, 2D or 3D
> A background helper builds a short step-by-step animated explanation — usually a light 2D diagram whose boxes, arrows and highlights move between captioned steps; 3D only when the shape itself is the point — and **looks at its frames** before it reaches the lesson. It is a tool, not a requirement: most explanations need none. Use it when the idea is about change, flow, motion or 3D structure that a still picture hides — a process moving through stages, data flowing between components — a vector field rotating, a wave travelling, attention weights flowing between tokens, a derivation unfolding step by step, a surface seen from several angles. It is a player, not a toy: the learner watches, scrubs and steps; if they should *operate* parameters, use `demo` instead. Inputs: `title` and `brief` — the objects, what moves, the ordered steps each with a one-line caption, the camera and any numbers or formulas. The helper never sees the lesson; the brief is its whole world. Usually at most one or two per lesson — prose and static figures stay the default. When it arrives, teach with it: "scrub to step 3 and watch the queries line up with the keys".

### Testing
- **Runtime:** a frame depends only on time; steps, speed and the scrubber land on the right moments.
- **Helper:** a scripted run that writes, renders, looks and finishes. Finishing without looking is refused, and a scene with errors is reported.
- **Card:** the controls work, captions follow the step, and it pauses when hidden.
- **The production Docker image can render check frames:** SVG frames for 2D, and for 3D I'll confirm that software WebGL works in the server's Chromium, which has no GPU. If it doesn't, 3D frames are checked for errors only, and 2D is unaffected.
- In-browser checks at phone, sideways and desktop sizes, then a check of the Railway deploy after merge.

## D. Redesign (next)
- Your notes: you dislike the title font (it looks like LaTeX); the session list (search, folder button, the four tabs) feels random; overall it "looks too simple" and should be beautiful.
- How:
  1. Several design agents each propose a complete direction (type, color, spacing, sidebar and session list, course page, lesson view, phone layout), with mockups rendered from the real app.
  2. You pick one, or mix parts of several.
  3. I write an exact plan for your approval, then implement it as its own PR.

## C. Desktop app (after the redesign)
- As already approved in `docs/archive/round2-plan.md` part C: Mac (Apple Silicon, unsigned, notify plus download link) and Windows (auto-update), updating from your fork.
