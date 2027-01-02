# Accounts: friends on the same server

The cloud server can have several people on it, each with their own private LearnHarness:
their own sessions, papers, courses, graph, flashcards, progress, settings, reminders and
provider keys. One person is the **owner** (the server's first admin, set up with the
server). The owner and the admins they choose manage who gets an account. There is no open
sign-up: a new account needs an invite link from the owner or an admin.

## Signing in

Signing in has two steps:

1. **The site password** (`LH_PASSWORD_HASH`, the password the server always had). Your
   friends know it too. Without it, every address shows only the site-password page: not the
   sign-in page, not invite links, not the app's code. (The app's name, icon and
   notification helper stay reachable, because the iPhone fetches them without cookies.)
   It only opens the site, never anyone's data. A device remembers it for 90 days.
2. **Your own username and password.** This opens your account.

- **The owner** signs in with the username they chose in **Settings → Account** (until
  then, `LH_ADMIN_USERNAME`, or `admin`) and a password of their own, which is never the
  site password. The owner's account is a normal account with all the owner's data, plus
  the management settings.
- **Friends** sign in with the username and password they chose from their invite link.

**Settings → Account → Sign out** signs out of the account; the device still remembers the
site password.

### Before you switch accounts on

Until you have your own owner password, any device holding a sign-in from **before**
accounts opens as the owner. So either set `LH_ADMIN_PASSWORD_HASH` before deploying, or
set your password right after the deploy and only then give the site password to friends.

### The owner's first sign-in after accounts arrive

Right after the update, the owner has no password of their own yet. Any device that was
signed in **before** the update opens straight into the owner's account: it already holds
all your sessions, papers and cards. Open **Settings → Account** there and choose your
username and password; from then on, every device signs in with them. You can change the
username later in the same place.

If no such device is left, set `LH_ADMIN_PASSWORD_HASH` on the server instead (make it with
`npm run cloud:hash-password`, and use only its first line). It always wins over the
password saved in the app.

## Inviting someone (owner and admins)

1. **Settings → People → Invite someone → Make link.**
2. Send the link to your friend (Copy or Share). It works **once**, for **7 days**, and is
   shown only at that moment. Tell them the site password too.
3. They open it, enter the site password, choose a username and a password (8 characters or more), and are signed in.
   On an iPhone they can then add the site to the Home Screen as usual ([iPhone](iphone.md)).

### An invite that skips the site password (owner)

**Settings → People → Invite without the site password → Make link** makes a link your
friend can use without knowing the site password:

- It works **once** and for **24 hours**. Whoever opens it first can join, so send it only
  to them, in a private chat. A chat app's link preview doesn't use it up: the secret part
  is after the `#`, which previews never send, and nothing happens until the form is sent.
- Opening it shows only the sign-up form. Nothing else opens until they've made their
  account.
- The device they join on gets a pass tied to their account, so it keeps skipping the site
  password, even after signing out. Removing their account ends the pass.
- On another device, or in the iPhone Home Screen app (which keeps its own cookies, apart
  from Safari), they tap **Joined with a personal link? Sign in with your username** on the
  site password page and sign in with their own username and password.
- Because these accounts can be signed in to without the site password, their password
  needs 12 characters or more.
- Accounts from normal invites, and admins' invites, still need the site password.

Open links are listed under **People**, where you can cancel one. The server allows 10
accounts besides yours; `LH_MAX_ACCOUNTS` changes that.

Only the owner can install community plugins: a plugin runs code on the server that could
reach everyone's data. A backup restored into a friend's account leaves its plugins out.

## Storage

Each friend may use 300 MB on the server (`LH_ACCOUNT_STORAGE_MB`; `0` is no limit). Every write is
counted as it arrives, and one that would pass the limit is stopped. Over the limit, only
small writes (such as a chat message) and deleting go through, so lessons keep working;
20% over, only deleting. Files the server downloads for a friend (a paper imported by URL)
count at their next write. **People** shows how much each friend uses. The owner
has no limit. The volume is shared, so keep the limits below its size.

## Passwords

- A friend changes their own password in **Settings → Account → Password**. That signs
  their other devices out.
- A friend who forgot theirs: **Settings → People → Reset password** next to
  their name makes a one-time link, like an invite, where they choose a new one.
- The owner changes theirs in the same place, unless `LH_ADMIN_PASSWORD_HASH` is set on the
  server: then that variable is the password.
- Nobody's password may be the site password.
- The site password itself is `LH_PASSWORD_HASH`. Changing it closes the site on every
  device until the new one is entered; give the new one to your friends.

## Admins

**Settings → People** lists everyone, for the owner and for admins. There:

- The owner and any admin can invite people, make a regular account an admin, and remove
  a regular account.
- Only the owner resets passwords (a reset link opens the account it's for), takes the
  admin role away, or removes an admin. Nobody can change or remove the owner, and nobody changes their own role.
- Admins also see settings meant for whoever runs the server, such as sending a test
  reminder. Only the owner installs plugins.

The server checks all of this itself, whatever the page shows. No admin can open anyone
else's sessions.

## Removing an account

**People → Remove**, then confirm. The person is signed out and their folder moves to
`/data/removed/` on the server. Nothing is deleted; move the folder back and re-invite them
by hand if it was a mistake.

## Models and costs

Each person brings their own AI: they add their own API keys in **Settings → Providers**,
and those keys are stored in their own account only. The owner's Claude subscription
(`CLAUDE_CODE_OAUTH_TOKEN`) and any keys set as server variables are **only** given to the
owner's account. Anthropic's terms don't allow a Claude Pro or Max login to serve other
people ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)), so
a friend who wants Claude uses an Anthropic API key or their own provider.

## What is private

Each account runs as its own LearnHarness process with its own folder on the server. A
person's lessons, searches and files can only reach their own folder; the tutor has no
shell and, on the server, can read only that person's uploads. The owner manages accounts
but cannot open friends' sessions from the app.

On the Docker image, each account's process also runs as its own system user, and each
account's folder belongs to that user alone. So even code running in a friend's process
could not read the owner's folder or the owner's server variables (such as the Claude
token). Without root (another host, or `LH_ACCOUNT_USERS=off`) every process shares one
system user; the app's own limits still apply, but that extra wall is gone.

Only the owner can install community plugins, because a plugin runs code on the server.
Install only plugins you trust.

## How it works on the server

The Docker image now starts `frontdoor.mjs`, a small server that handles sign-in, invites
and the account list, and forwards everything else to the signed-in person's own
LearnHarness process (`server.js`, one per account, on a local port).

| Path on the volume | What it is |
| --- | --- |
| `/data/accounts.json` | Friends' usernames, password hashes, the owner's saved password hash and open links (hashes only) |
| `/data/data`, `/data/auth.json`, `/data/home` | The owner's data, exactly where it was before |
| `/data/users/<id>/` | A friend's `data/`, `auth.json` and `home/` |
| `/data/shares/` | Courses and decks people share with each other |
| `/data/removed/` | Folders of removed accounts |

A friend's process starts on their first visit (a few seconds) and pauses after 20 idle
minutes, unless a lesson or background job is still running or they have reminders on.
The owner's process always runs. `LH_ACCOUNT_IDLE_MINUTES` changes the pause (0 = never).

Each process needs memory: plan on roughly 0.5 to 1 GB for each person using it at the
same time, and grow the volume as people add papers.

**Settings → Data → Download backup** saves only the signed-in person's own data. Daily
copies work the same way for everyone: each person's stay in their own folder (a friend's
count toward their storage limit), and a friend's process also makes one when it pauses,
unless it made one in the last 6 hours. When off-site storage is set up, every account's
newest copy goes to the bucket, encrypted, within a few minutes, under `users/<id>/`, and
the accounts file and the study groups go to `accounts/` whenever they change. The owner's account is treated
like any other. The front door does the uploads, so no account's process, the owner's
included, ever holds the storage keys or the passphrase. See [Backups](backups.md).

**Settings → People** shows how full the server's disk is, and warns when it is 80% full
or has less than 100 MB left. Each person's row says when their last off-site copy went.

A friend can restore at most their storage limit.

### Variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `LH_ADMIN_USERNAME` | `admin` | The owner's username until they choose one in Settings → Account. |
| `LH_MAX_ACCOUNTS` | `10` | Accounts besides the owner's. |
| `LH_ADMIN_PASSWORD_HASH` | unset | The owner's own password, instead of the one saved in the app. |
| `LH_ACCOUNT_STORAGE_MB` | `300` | Storage limit per friend; `0` is no limit. |
| `LH_ACCOUNT_IDLE_MINUTES` | `20` | Pause a friend's idle process after this long; `0` never pauses. |
| `LH_ACCOUNTS` | on | `off` runs the single-user server exactly as before accounts. |
| `LH_ACCOUNT_USERS` | on | `off` runs every account's process as the same system user. |

`LH_PASSWORD_HASH` (now the site password), `LH_SESSION_SECRET`, `LH_ALLOWED_HOSTS` and
`LH_TRUST_PROXY` keep their meaning from [Cloud server](cloud-deploy.md).

### Going back to the single-user server

`LH_ACCOUNTS=off`, or an older version of the image, runs the single-user server on the
same volume: the owner's data never moved. Friends' folders stay on the volume, unused.
Sign in again with the site password on each device.
