# Plan: LearnHarness in the cloud, synced between iPhone and PC

Status: **approved**. Phases 1–5 implemented; Phase 6 first pass implemented (see its status). Owner leaves the PC within days, so Phases 4–5
and a deploy checklist come first; the rest ships from GitHub while the owner is away.

## Decisions already made (by the owner)

| Topic | Decision |
| --- | --- |
| Sync model | One always-on **cloud server** is the single source of truth. No file-merging between devices. |
| Phone scope | **Everything** works on the iPhone (sessions, practice, graph, settings, plugins). |
| Login | **Built-in single-user password login**. |
| Hosting | **Undecided** — ship a host-agnostic Dockerfile + guide; pick a provider later. |
| PC client | **Desktop (Electron) app connects to the cloud** via an app menu item; local mode stays. |
| Files | Attachments **upload to the server** in cloud mode (phone + PC). |
| Providers | **Claude Code CLI** runs on the server (token from `claude setup-token`). |
| Existing data | **Migrate** via in-app backup/restore. |
| Demos | **Include headless Chromium** in the image. |
| Phone navigation | **Slide-over drawer** for the existing sidebar. |

## Architecture after the change

```
iPhone (Safari "Add to Home Screen" PWA) ─┐
                                          ├─ HTTPS ─> reverse proxy / platform TLS ─> LearnHarness server (Docker)
PC (Electron app, "Connect to server…")  ─┘                                              │
                                                                                         ├─ /data/data      (chats, graph, settings, uploads)
                                                                                         ├─ /data/auth.json (provider keys)
                                                                                         └─ claude CLI (CLAUDE_CODE_OAUTH_TOKEN env)
```

Both devices talk to the same server, so everything is "synced" by construction, including live
sessions (the existing stream/reattach logic already supports reopening a running session from
another view).

A new switch, **`LH_CLOUD=1`**, turns on cloud mode. With it unset, behaviour is exactly as today.

## Phases

Each phase is a separate commit (or a few) with tests, so it can be reviewed and stopped at any point.

### Phase 1 — Cloud mode + password login (security first)

- `LH_CLOUD=1` requires `LH_PASSWORD_HASH` (scrypt hash; a `npm run cloud:hash-password` helper
  prints it) and `LH_SESSION_SECRET` (≥ 32 random bytes). The server refuses to start in cloud
  mode if either is missing.
- `/login` page (password field only). On success: an **HttpOnly, Secure, SameSite=Lax** signed
  session cookie, valid for **90 days**, so the home-screen app stays logged in. `/logout` clears it.
- Login attempts are **rate-limited** (5 failures / 15 min per IP, then 429).
- `proxy.ts` is extended to gate **pages as well as `/api`** in cloud mode (unauthenticated page
  → redirect to `/login`; unauthenticated API → 401). The one streamed route that bypasses the
  proxy gets the same check inside its handler (it already mirrors the API policy).
- Reverse-proxy support: `LH_TRUST_PROXY=1` lets the existing same-origin write check use
  `X-Forwarded-Proto`/`Host`, otherwise HTTPS-terminated deployments would refuse every write.
  `LH_ALLOWED_HOSTS` (existing) names the public domain.
- New secrets are stripped from child processes (`externalCliEnv`, browser-service helper), as
  `LH_DESKTOP_API_SECRET` already is.
- **File access lockdown:** in cloud mode the agent's learner-file tools are restricted to the
  uploads folder only (today's default is unrestricted, which on a server would expose
  `auth.json`). Not changeable from Settings while in cloud mode.

### Phase 2 — Docker image + deploy guide

- Multi-stage `Dockerfile` (Node 22): `npm ci` → `npm run build` → `scripts/build-server.mjs`
  standalone payload. Runtime stage adds **Chromium** (for demos; `CHROME_PATH` set) and the
  **Claude Code CLI** (npm global, version ≥ the app's minimum).
- One volume at `/data` (`LH_DATA_DIR=/data/data`, `LH_AUTH_FILE=/data/auth.json`), non-root
  user, `HEALTHCHECK`, listens on `0.0.0.0:$PORT`.
- `.dockerignore` keeps local `data/`, `auth.json`, credentials and `.env*` out of the image.
- `docs/cloud-deploy.md`: env-var reference, how to get the Claude token
  (`claude setup-token` → `CLAUDE_CODE_OAUTH_TOKEN`), and short recipes for Railway, a Hetzner
  VPS (docker compose + Caddy for automatic HTTPS) and Fly.io, with rough costs, so you can choose later.
- Verified here by building the image and running the smoke checks against it.

### Phase 3 — File uploads

- `POST /api/uploads` (cloud mode, authenticated): multipart, stores to
  `<data>/uploads/<random-id>/<sanitized-name>`, max **50 MB** per file, returns the server path.
- Paperclip, drag-and-drop and paste in the composer use upload when the page has no desktop
  path bridge (iPhone, browser, and Electron-in-cloud-mode). The returned path is inserted as the
  same file chip used today, so agents' existing file tools work unchanged. iOS picker offers
  Photos / Camera / Files via a normal `<input type="file">`.
- Notes import (graph) uses the same upload path in cloud mode.
- Uploads are included in backups. (No automatic deletion; a later Settings list could manage them.)

### Phase 4 — Backup & restore (migration)

- Settings → **Data**: "Download backup" streams a zip of the data dir + `auth.json` + the
  subscription credential files beside it.
- "Restore backup" is only allowed while the server has **no sessions and no graph** (fresh
  server), so it can never overwrite live data. Validates the zip layout and paths (no `..`,
  no absolute paths) before writing, then asks you to reload.
- `npm run backup:local` (run on your PC) zips your existing desktop data from the default
  location (`~/Library/Application Support/LearnHarness` on macOS, `%APPDATA%\LearnHarness` on
  Windows, `~/.config/LearnHarness` on Linux) into the same format.

### Phase 5 — Installable iPhone web app (PWA)

- Web app manifest (name, icons from `build/icon.png`, `display: standalone`, theme colours),
  `apple-touch-icon`, `apple-mobile-web-app-*` meta, correct `viewport` (with `viewport-fit=cover`).
- Safe-area insets (notch / home indicator) on the top bar and bottom dock.
- No offline mode / service worker caching of data — the server is the source of truth.

### Phase 6 — iPhone redesign ("everything", native feel)

Owner decisions (2026-12-14): bottom tab bar instead of the drawer; wide content fits with
tap-for-fullscreen; compact composer with an options sheet; the PC layout stays unchanged.

**Breakpoint.** Below **768 px** wide the app switches to the phone layout. At 768 px and up
(PC, iPad), today's layout is used, pixel-identical (regression screenshots before/after).

**Navigation — bottom tab bar** (safe-area aware, 49 px + home-indicator inset):
Sessions · Graph · **New (+)** · Activity · Settings. The app opens on **Sessions**.
- *Sessions:* large-title list (search, Teaching/Practice/All filter, folders), each row with
  title, date and kind. Swipe a row left for Delete/Move; long-press for the same menu.
- *New (+):* a sheet choosing **Teaching** or **Practice**, then the new-session screen with
  the composer focused (practice picker as today, single column).
- *Graph:* the knowledge graph full screen with touch pan and pinch-zoom; search, Chains,
  folder filter and Extract files (upload) in the top bar; node/chain context cards open as
  bottom sheets.
- *Activity:* background agents (today's activity dock) as a full list with progress.
- *Settings:* iOS-style list of sections; each section opens as a pushed page with a back
  button (Providers, Agent, Appearance, Graph, General, Data, Plugins, Browse plugins).

**Session screen** (pushed full screen over the tabs; tab bar hidden while inside):
- Top bar: back arrow, title (tap for rename / find in session / delete), Plan button,
  mode badge. Swipe from the left edge goes back.
- Transcript full width with comfortable phone type sizes; thinking, tool cards, quizzes and
  graded cards restyled to fit 390 px without horizontal overflow.
- **Wide content** (demos, SVG visuals, mermaid, images, PDF figures): shrink to fit as a
  preview card; tap opens a **fullscreen viewer** with pinch-zoom that also works rotated to
  landscape. Demos stay interactive in the viewer. Tables scroll sideways inline.
- **Question / problem dock** sits above the composer full width, collapsible to a one-line
  bar so the transcript stays readable.
- **Composer:** one row — [+] attach, text field, mic, send — kept above the on-screen
  keyboard (`visualViewport`). A small chip above it (model · effort) opens the **options
  sheet**: model, effort, Teach/Practice, dictation, token/cost stats.
- **Plan window, side questions, plugin right-panel tabs, dialogs:** bottom sheets with a
  grabber (half / full height, swipe down to close) instead of floating windows.
- **Selecting text** shows the same Ask / Explain actions as on PC, placed so they don't
  collide with the iOS selection menu.

**Plugins:** plugin views and plugin panels render inside the same sheets / full-screen pages.
Plugins built for wide screens get the same fit + fullscreen treatment.

**Touch quality bar:** every tap target ≥ 44 px, no horizontal page scrolling anywhere,
no hover-only features (hover hints get a tap or long-press equivalent), smooth sheet and
push animations, respects reduced motion.

**Verification:** Playwright screenshots of every screen and sheet on iPhone SE (375×667),
iPhone 14 (390×844) and iPhone 15 Pro Max (430×932) with the golden fixture data; an automated
check that no screen scrolls horizontally; desktop screenshots at 1440×900 compared to the
pre-change build to prove the PC layout is unchanged; tests for the new layout switch.

**Status (first pass, 2026-12-14):** implemented and checked on iPhone 17 (402×874, the owner's
phone), iPhone SE and iPhone 15 Pro Max emulation; no screen scrolls sideways; the desktop
1440×900 screenshots match the pre-change build except for graph layout and scroll timing.
Done: bottom tab bar and Sessions/Graph/Activity tabs; swipe and long-press session actions;
pushed session screen with title menu; compact composer with mic and an options sheet; bottom
sheets for menus and dialogs; full-screen pinch-zoom viewer for figures, images, diagrams and
the plan (tap to open); full-screen demos (also full width in landscape); graph search row,
touch pinch, wider touch hit area and node details as a sheet; iOS-style Settings list and
pushed sections. Small deviation: the model and effort chips sit directly in the row above the
composer; the "…" button opens the sheet with mode, stats and turns.
Second pass (same day): selecting text on a phone now shows Cite / Ask (iOS long-press
selection never sends mouseup, so the toolbar used to stay hidden), below the selection so it
clears the iOS menu; the side question docks to the bottom as a sheet; a pinned side question
or plugin panel covers the screen with a back arrow; every dialog gets the grabber (drag down
to close; a dialog that refuses to close slides back); the app shrinks above the on-screen
keyboard (layout checked in emulation; real iOS keyboard behavior still to confirm on the
phone).
Open: turning a phone sideways crosses the 768 px breakpoint, so outside the demo viewer a
landscape phone gets the desktop layout — owner decision pending.

### Phase 7 — Desktop app → cloud server

- App menu: **"Connect to server…"** (dialog asking for the URL, saved in the app's user-data
  folder) and **"Use local server"**. Restart of the window on switch.
- Remote mode: no local server is spawned; the window loads the cloud URL, you log in once
  (cookie persists in the app's session). Navigation guards are pinned to that origin; the
  per-launch desktop secret header is **not** sent to the remote server.
- In remote mode the preload bridge does **not** expose local-only powers (`getPathForFile`,
  folder picker, open plugins folder, ChatGPT/subscription login IPC), so attachments use
  upload and nothing on your PC is exposed to a remote page. Zoom, appearance, menus and
  updates keep working.
- Local mode is unchanged.

**Status (built):** done as planned, with these owner decisions and details:

- **Updates are off** in this fork's builds (`electron/update-policy.cjs`): the update feed
  is the original author's releases, which would replace the fork. Update by rebuilding.
- The address must be `https://` (typed without a scheme, https is assumed); plain `http://`
  is accepted only for this PC (`localhost`, `127.0.0.1`). Only the origin is saved, in
  `<user data>/server.json` (mode 600). Switching restarts the app.
- If the server can't be reached, the window shows a "Can't reach your server" page; View →
  Reload retries the server.
- Verified by driving the real app (Playwright + Electron): remote sign-in and use, no
  local-only bridge keys in remote mode, menu items, the dialog's validation and Escape, the
  unreachable page and Reload recovery; and a packaged Linux build in local mode (own server,
  every local power present) saving a target from the dialog.
- Windows/macOS installers are not built or tested here; the steps are in
  `docs/cloud-deploy.md` → "Use the desktop app with the server".

## Out of scope / known limits

- ChatGPT / Copilot **subscription logins** and **Antigravity** are not made to work in cloud
  mode (you said you use Claude Code). API-key providers do work.
- A **custom endpoint on your PC** (e.g. a local model) is not reachable from the cloud.
- In-app **dictation**: cloud dictation services work; iOS keyboard dictation always works.
  On-device Parakeet would run on the server, not the phone — not targeted.
- **Plugins** installed on the server are shared by both devices; installing from Browse works
  as today. Plugin "open folder" is unavailable in cloud mode.
- Server and desktop app versions should be kept in step (deploying from the same fork).

## Open questions for the owner (proposed defaults in bold)

1. Session lifetime **90 days**, password-only (no username). OK?
2. Upload size limit **50 MB** per file. OK?
3. Phase order **1 → 2 → 3 → 4 → 5 → 6 → 7**. OK, or do you want e.g. the phone layout earlier?

## Next: learning-environment improvements (owner priority, 2026-12-14)

After the cloud work, in this order. Each gets its own design questions and approved plan
before implementation.

1. **Videos in lessons** — the agent finds relevant videos, embeds them at the right moment and
   teaches around them.
2. **Better animations** — richer step-by-step animated explanations beyond today's demos.
3. **In-app paper reader** — read PDFs/papers inside the app (phone and PC); the agent can open
   a page or figure and the learner can ask about a passage.
