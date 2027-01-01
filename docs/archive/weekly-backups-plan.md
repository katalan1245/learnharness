# Weekly backups — plan

Status: **dropped by the owner (2026-12-17)**, not built.

## Decisions (owner, 2026-12-17)

- Railway volume snapshots need the Pro plan ($20/month), so they are not used.
- The server makes **one backup a week by itself**. They are **download only**; restore stays
  "fresh server only", as today.
- A **weekly reminder banner on the Sessions screen** asks you to save a copy to your phone,
  the copy that survives losing the Railway project.

## Server (cloud mode only)

1. **Where:** `/data/backups/`, next to (not inside) `/data/data`, so backups never
   contain older backups.
2. **When:** checked at start-up and then every hour. A backup is made when the newest one is
   7 days old or there is none, and only once there is something to save (at least one session
   or a non-empty graph). There's no clock time, so no time zone is needed, and a restart never
   skips a week.
3. **What:** exactly the zip that **Settings → Data → Download backup** gives today (sessions,
   graph, flashcards, settings, uploads, provider keys). It is written to a temporary file and
   renamed when complete, so a half-written backup never shows up.
4. **How many:** the newest **4** are kept (about a month), and older ones are deleted.
5. **Space guard:** the backup is skipped, with a log line, when free space on the volume is
   less than the data's size plus 50 MB, so backups can never fill the volume and stop the
   app. (The trial volume is 500 MB.)
6. **API:**
   - `GET /api/backup/saved` lists the backups (name, date, size).
   - `GET /api/backup/saved/<name>` downloads one. Names are checked against
     `learnharness-backup-YYYY-MM-DD.zip`.
   - Both need sign-in, like every other route.
7. **Reminder state** (`/data/backups/state.json`):
   - `lastDownloadAt` is set whenever any backup download finishes. A download on your PC
     counts too.
   - `snoozedUntil` is set by **Later** (+7 days).
   - `POST /api/backup/reminder` with `{ "action": "later" }` sets the snooze.
   - `GET /api/backup/reminder` returns whether to show the banner.

## App

1. **Settings → Data:** a new "Weekly backups" row lists the saved backups with date, size and
   **Download**. Hint: "Kept on this server. They undo mistakes, not the loss of the server;
   keep a copy on your phone too."
2. **Banner:** a slim banner at the top of the Sessions screen on the phone, and at the top of
   the sessions list on desktop: "Save this week's backup to your phone", with **Download**
   (a fresh backup of everything now) and **Later**.
   - **Shown when:** cloud mode, there is something to save, no download in the last 7 days,
     and not snoozed.
   - **Hidden when:** right after Download or Later.
   - The desktop app's own local mode never shows it.

## Testing

- Unit tests:
  - When a backup is due (none, 6 days, 7 days, nothing to save).
  - Pruning to 4.
  - Space guard.
  - Name validation.
  - Reminder state and banner rules.
  - Sign-in required.
- Production build in cloud mode:
  - A backup is made at start-up and appears in Settings at iPhone size.
  - The banner appears, then hides after Download and after Later.
- Not verifiable here: how iOS saves a download from the Home Screen app (Files or the share
  sheet). Check on the phone after deploy.

## Not included

- Restoring onto a server that already has data.
- Automatic uploads to other storage.
- Railway Pro snapshots.
