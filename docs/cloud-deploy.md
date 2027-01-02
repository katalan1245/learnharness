# Cloud server: one LearnHarness for your phone and PC

Cloud mode runs LearnHarness as **one always-on server** that every device opens: the iPhone
home-screen app, any browser, and the desktop app ("Connect to server…"). All sessions, the
knowledge graph, flashcards, settings and keys live on that server, so every device sees the
same thing at the same time — there is nothing to sync.

You are its admin. Friends can have their own private accounts on the same server, by
invite only: see [Accounts](accounts.md). Do not share your own password.

## Checklist: before you leave your PC

Everything that needs your PC, in order. The rest (choosing a host, deploying, installing on
the iPhone) works from anywhere.

1. Get this repository on the PC and run `npm install` once.
2. `npm run cloud:hash-password` and save the two lines it prints somewhere private (a
   password manager note).
3. `claude setup-token` and save the token the same way.
4. Quit the desktop app, then `npm run backup:local`. Put the zip somewhere you can open
   from the iPhone (for example iCloud Drive): you restore it from the phone later.
   It contains your provider keys, so keep it private.
5. Make sure the LearnHarness fork is pushed to GitHub, so a host can build it.

Then, from the phone or any computer: deploy (Railway is the easiest, Option A), sign in,
**Settings → Data → Restore backup** with the zip, and add the app to the home screen.

## What you need

1. **A password hash and a session secret.** On your PC, in this repository:

   ```bash
   npm run cloud:hash-password
   ```

   It asks for the password twice and prints two lines, `LH_PASSWORD_HASH=…` and
   `LH_SESSION_SECRET=…`. Keep both secret. Changing either later signs every device out.

2. **(For the Claude Code provider) a long-lived Claude token.** On your PC, with the
   [Claude Code CLI](https://code.claude.com/docs/en/setup) installed and signed in:

   ```bash
   claude setup-token
   ```

   Copy the token it prints; it becomes `CLAUDE_CODE_OAUTH_TOKEN` on the server. The image
   already contains the CLI. Billing and usage limits are those of your Claude account.

3. **A host** with a persistent disk and a long-running process (see the options below).
   Serverless hosts such as Vercel do not work: LearnHarness keeps its data in files and runs
   long agent turns.

## Configuration reference

| Variable | Required | Meaning |
| --- | --- | --- |
| `LH_PASSWORD_HASH` | yes | From `npm run cloud:hash-password`. The plain password is never stored. |
| `LH_SESSION_SECRET` | yes | ≥ 32 random characters. Signs the 90-day login cookie. |
| `LH_ALLOWED_HOSTS` | yes | Your public host name(s), comma-separated, without `https://` (e.g. `learn.example.com`). |
| `LH_TRUST_PROXY` | behind HTTPS | `1` when a reverse proxy or the platform terminates HTTPS in front of the server (all options below). Lets the server see the real `https://` origin. |
| `CLAUDE_CODE_OAUTH_TOKEN` | optional | From `claude setup-token`; used only by the Claude Code provider. |
| `PORT` | optional | Listening port, default `3000`. Platforms that set it themselves are fine. |
| `LH_ADMIN_USERNAME` | optional | Your username on the sign-in page, default `admin`. Other account settings: [Accounts](accounts.md#variables). |
| `LH_ADMIN_PASSWORD_HASH` | new servers | Your own admin password (another `npm run cloud:hash-password`, first line renamed). `LH_PASSWORD_HASH` is the site password your friends also get. |
| `LH_CLOUD`, `LH_DATA_DIR`, `LH_AUTH_FILE`, `HOME` | preset | Set by the image: cloud mode on, everything stored under the `/data` volume. |

If `LH_PASSWORD_HASH` or `LH_SESSION_SECRET` is missing or invalid, the server **refuses to
start** and says why in its log — it never runs as an open server.

Size: give the server **at least 1 GB of memory** (2 GB is comfortable). Interactive demos
start a headless Chromium, and each Claude Code request starts a CLI process.

## Option A — Railway (easiest, about $5/month)

No server to manage; redeploys automatically when you push to your fork. Menu names below
may have moved slightly since this was written.

1. Sign in at railway.com with GitHub. **New Project → Deploy from GitHub repo** → pick your
   LearnHarness fork. Railway finds the `Dockerfile` and starts building.
2. In the service: **Settings → Volumes → Add volume**, mount path **`/data`**.
3. **Settings → Networking → Generate domain.** Note the host name (e.g.
   `learnharness-production.up.railway.app`).
4. **Variables:** add `LH_PASSWORD_HASH`, `LH_SESSION_SECRET`, `LH_ALLOWED_HOSTS` (the
   domain from step 3), `LH_TRUST_PROXY=1`, and optionally `CLAUDE_CODE_OAUTH_TOKEN`.
5. Give the service at least 1 GB of memory if your plan lets you choose, then redeploy.
   Open `https://<your domain>` — you should see the sign-in page.

## Option B — Your own VPS with Docker (cheapest reliable, about €4–5/month)

Any small Linux VPS works (e.g. Hetzner CX22: 2 vCPU, 4 GB). You need a host name pointing at
the server's IP: your own domain, or a free one from a dynamic-DNS service such as DuckDNS.

1. Create the VPS (Ubuntu or Debian), point your host name's DNS `A` record at its IP, and
   SSH in.
2. Install Docker: `curl -fsSL https://get.docker.com | sh`
3. Get the code and configure it:

   ```bash
   git clone https://github.com/<you>/learnharness.git && cd learnharness/deploy
   cp cloud.env.example cloud.env && nano cloud.env      # fill in the values
   echo "LH_DOMAIN=learn.example.com" > .env              # your host name
   ```

4. Start it: `docker compose up -d --build` (the first build takes several minutes).
   Caddy fetches the HTTPS certificate automatically; open `https://learn.example.com`.

Update later with `git pull && docker compose up -d --build`. Logs: `docker compose logs -f`.
Only ports 80 and 443 should be open in the VPS firewall.

## Option C — Fly.io (about $5–10/month)

```bash
fly launch --no-deploy            # in the repository; accept the Dockerfile
fly volumes create lh_data --size 3
fly secrets set LH_PASSWORD_HASH='…' LH_SESSION_SECRET='…' LH_TRUST_PROXY=1 \
  LH_ALLOWED_HOSTS='<app>.fly.dev' CLAUDE_CODE_OAUTH_TOKEN='…'
```

In the generated `fly.toml`, set `internal_port = 3000`, add a volume mount and keep the
machine running (long lessons must not be stopped mid-turn):

```toml
[mounts]
  source = "lh_data"
  destination = "/data"

[http_service]
  internal_port = 3000
  auto_stop_machines = "off"
  min_machines_running = 1

[[vm]]
  memory = "1gb"

[[restart]]
  policy = "on-failure"   # a backup restore restarts the server this way
  retries = 10
```

Then `fly deploy`.

## After the first deploy

1. Open the URL and enter the site password, then your admin username and password. On a
   brand-new server, first set `LH_ADMIN_PASSWORD_HASH` (see
   [Accounts](accounts.md#the-owners-first-sign-in-after-accounts-arrive)). The browser
   stays signed in for 90 days.
2. **Settings → Providers → External CLI → Claude Code:** turn it on, press **Check again**,
   then choose a Claude Code model. (Or add API keys under Providers; they are stored on the
   server in `/data/auth.json`.)
3. Start a session — or first bring your desktop data over (next section).

## Install on your iPhone

Open the server's URL in **Safari**, tap **Share → Add to Home Screen**, and keep the name
"LearnHarness". It opens full screen like an app. The home-screen app keeps its own sign-in,
separate from Safari, so sign in once more inside it (it then stays signed in for 90 days).
Nothing is stored for offline use: it needs a connection to the server.

## Videos in lessons: get a YouTube key

The teacher can find a YouTube video for the lesson and play the right part of it (it asks
for one when a video would help, or when you ask). This needs a free YouTube key:

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project
   (any name).
2. Open **APIs & Services → Library**, find **YouTube Data API v3** and choose **Enable**.
3. Open **APIs & Services → Credentials → Create credentials → API key**. Copy the key
   (it starts with `AIza`). Optionally restrict it to the YouTube Data API v3.
4. In LearnHarness: **Settings → Providers**, find **YouTube** and paste the key. On the
   server you can instead set `YOUTUBE_API_KEY` in its environment.

The free allowance is about 90 video searches a day. **Settings → Agent → Tool: video** turns
the feature off. Reading captions uses an unofficial route that YouTube often blocks from
servers; the teacher then works from the video's chapters and description.

## Use the desktop app with the server

The desktop app from this fork can show your cloud server instead of its own local data, so
your PC and your iPhone see the same sessions. The original author's downloads cannot do
this.

### Install it

Download the installer from this fork's
[releases page](https://github.com/katalan1245/learnharness/releases):

- **Windows:** `LearnHarness-<version>-x64-setup.exe`. The installer is not signed, so Windows
  SmartScreen may warn: choose **More info → Run anyway**. It updates itself from this fork's
  releases.
- **Mac (Apple silicon):** the `.dmg`. Drag LearnHarness to Applications. The app is not signed;
  if macOS refuses to open it, Control-click it in Applications and choose **Open**. It can't
  update itself, so it tells you when a new version is out, with a download link.

Installing over the original app keeps your local data: both use the same data folder.

### Or build it yourself

You need Node.js 26 (the version the release builds use) and Git. In a checkout of this
repository:

```bash
npm ci
npm run plugins:setup
npm run build
node scripts/build-server.mjs
```

Then, on **Windows**:

```bash
npx electron-builder --win --x64 --publish never
```

It writes `dist\LearnHarness-<version>-x64-setup.exe`.

On a **Mac** with Apple silicon (for an Intel Mac use `--x64` instead of `--arm64`):

```bash
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --arm64 --publish never -c.mac.notarize=false
```

It writes a `.dmg` in `dist/`.

### Connect it

1. Open the app menu: **LearnHarness** at the top left of the window. On Windows, press
   **Alt** if the menu bar is hidden.
2. Choose **Connect to Server…**, type your server's address (for example
   `learn.example.com`; `https://` is added for you), and choose **Connect and Restart**.
3. The app restarts on the server's sign-in page. Sign in once; it stays signed in.

The menu shows which server is in use. **Use Local Server** switches back to the data on this
PC; nothing in either place is deleted or merged by switching.

When connected to the server, the app behaves like the server in a browser, with the same
limits as described under "What is different in cloud mode": attachments are uploaded, and
the app opens no files or folders on your PC for the server. If the server can't be reached,
the window says so; choose **View → Reload** to try again.

## Move your desktop data to the server

Do this once, on a fresh server, before you start any session there (restore refuses to
run on a server that already has sessions or a knowledge graph, so nothing is overwritten).

1. Quit the LearnHarness desktop app on your PC.
2. In a checkout of this repository on the PC (`npm install` once), run:

   ```bash
   npm run backup:local
   ```

   It reads the desktop app's data folder (`~/Library/Application Support/LearnHarness`,
   `%APPDATA%\LearnHarness` or `~/.config/LearnHarness`) and writes
   `learnharness-backup-<date>.zip` in the current folder. For another folder:
   `npm run backup:local -- --from <folder that holds data/ and auth.json>`.
   The file contains your provider keys: keep it private.
3. On the server: **Settings → Data → Restore backup → Choose file…** and pick the zip.
4. The server replaces its data and restarts itself (it exits with code 75 and your
   platform starts it again: Railway's default restart policy, `restart: unless-stopped` in
   the compose file, and the `[[restart]]` block in the Fly config all do this). The page reloads when it is back,
   usually within a few seconds. You stay signed in.

**Settings → Data → Download backup** gives you the same kind of zip of everything on the
server at any time; it can be restored onto a new, empty server the same way.

## What is different in cloud mode

- **Files:** the paperclip (or drag-and-drop) uploads the file to the server — on iPhone it
  offers Photo Library, Take Photo and Files — and attaches the uploaded copy. Up to 50 MB per
  file; folders cannot be uploaded. Uploads are kept in `/data/data/uploads`. Agents can only
  read uploaded files, never the server's own disk; the Settings → Agent → Tools → File access
  folders are not used. Notes import (graph) already sends the file itself and works as usual.
- **Not available:** ChatGPT/Copilot subscription sign-ins, Antigravity, and custom model
  endpoints that only exist on your PC (the cloud server cannot reach them).
- **Plugins** installed on the server are shared by all your devices.
- **Interactive demos** run in the server's headless Chromium. Like any server-side browser,
  a demo page can reach whatever the server's network can reach; do not run the server inside
  a network that holds private services.

## Backups

Everything lives in the `/data` volume. The server makes a backup there every day, and can
send an encrypted copy to free cloud storage such as Backblaze B2: see [Backups](backups.md)
for setup and for getting your data back. You can also download a zip from
**Settings → Data → Download backup** at any time, use your platform's volume snapshots, or on a VPS
`docker run --rm -v deploy_lh-data:/data -v "$PWD":/out debian tar czf /out/lh-backup.tgz /data`.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Container exits immediately | Read its log: it names the missing or invalid variable. |
| "This host name is not allowed" | Add the exact host name you open to `LH_ALLOWED_HOSTS`. |
| Sign-in works but every change fails with "Cross-site requests…" | Set `LH_TRUST_PROXY=1` (the server sees `http://` behind the HTTPS proxy). |
| "Too many attempts" | 5 wrong passwords lock sign-in for 15 minutes. |
| Claude Code "not found"/requests fail | The token: rerun `claude setup-token`, update `CLAUDE_CODE_OAUTH_TOKEN`, restart. |
| Demos fail | Increase memory to 2 GB. |
