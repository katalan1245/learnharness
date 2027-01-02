# Backups

The cloud server backs itself up every day: your sessions, papers, flashcards, knowledge
graph, courses, progress, settings and provider keys. You can put any copy back from
**Settings → Data**. If you set up free cloud storage, an encrypted copy also goes
off the server every day.

![Settings → Data with the daily backups](assets/backups.png)

## What happens every day

- A few minutes after the server starts, and then once a day, it writes a backup zip to a
  `backups` folder next to its data (`/data/backups` on Railway). These copies are on the same
  disk as your data. They protect you from mistakes and bad updates, but not from losing the disk.
- Each copy is read back in full right after it is written, and every file is checked against
  its checksum. A copy that fails the check is thrown away and the backup counts as failed.
- Server disks are small (Railway's is 500 MB), so only the newest 3 copies are kept there, at
  most 60 MB in all. The newest copy is always kept, and a backup is skipped when the disk is
  nearly full. For a longer history, set up off-site copies (below).
- If off-site storage is set up (below), the same copy is encrypted with your passphrase
  and uploaded. The newest 14 copies are kept there.
- If a backup fails, the server tries again an hour later, and **Settings → Data** shows the error.

With accounts for friends, every account is backed up the same way, the owner's too.
Each person's server backs up only their own data (the owner's into `/data/backups`, a
friend's into `/data/users/<id>/backups`). A friend's server pauses when nobody uses it,
so it also makes a copy just before it pauses, unless it made one in the last 6 hours.
Every few minutes the front door sends each account's newest copy off-site, encrypted,
to `users/<id>/` in the bucket (the owner's id is `admin`), and keeps the newest 14 for each.
It also sends the accounts file (who can sign in, and which id is whose) and the study
groups to `accounts/` whenever they change. Only the front door holds the storage keys and the passphrase: no
account's own server gets them, so a friend's plugin or a tool can't read anyone's copies.
Before accounts, the owner's copies went to the top of the bucket. Those older copies stay
there and are no longer pruned. You can delete them in Backblaze once `users/admin/` has a
few copies.

## Settings → Data

- **Back up now** makes a copy right away (for example before a big change).
- **Download** saves a copy to your phone or computer.
- **Restore** puts everything back the way it was in that copy, then restarts the server.
  Sessions, cards and papers made after that copy disappear. The server first saves a
  **Before restore** copy of how things are now, so you can undo a restore by restoring that one.

## Off-site copies (optional)

The copies above live on the server's own disk. To also keep a copy somewhere else, the server
can send an encrypted copy every day to any storage that speaks the S3 protocol. Nothing is sent
anywhere until you set this up.

Backblaze B2 is a good free choice: the first 10 GB of storage is free, with no end date,
and you can open an account without a payment card. Backups need far less than that:
a copy is usually a few MB to a few tens of MB, and 14 are kept. Check Backblaze's
current terms when you sign up. Cloudflare R2 and AWS S3 also work, but both ask for a card.

Enter every key below **only in Railway**. Never paste them into a chat, an issue or a file
in the repository.

### Backblaze B2

1. Sign up for **B2 Cloud Storage** at [backblaze.com](https://www.backblaze.com/sign-up/cloud-storage).
2. **Buckets → Create a Bucket**. Give it a unique name, for example `learnharness-backups-<something>`,
   and keep it **Private**. The bucket page shows its **Endpoint**, such as
   `s3.us-west-004.backblazeb2.com`.
3. **Application Keys → Add a New Application Key**. Allow access only to that bucket, with
   **Read and Write**. The next page shows a **keyID** and an **applicationKey**. The
   applicationKey is shown only once, so keep the page open.
4. Make up a long passphrase (for example five random words) and save it in your password
   manager. **Without it, nobody can open the off-site copies, including you.**
5. In Railway, open the LearnHarness service → **Variables** and add:

   | Variable | Value |
   | --- | --- |
   | `LH_BACKUP_S3_ENDPOINT` | `https://` and the endpoint from step 2 |
   | `LH_BACKUP_S3_BUCKET` | the bucket name |
   | `LH_BACKUP_S3_ACCESS_KEY_ID` | the keyID |
   | `LH_BACKUP_S3_SECRET_ACCESS_KEY` | the applicationKey |
   | `LH_BACKUP_PASSPHRASE` | your passphrase |

6. Railway redeploys. Open **Settings → Data** and tap **Back up now**. The line under
   **Automatic backups** should say that an encrypted copy was sent (with accounts, within
   a few minutes: open the page again). If it shows an error, check the
   five values. `SignatureDoesNotMatch`, `InvalidAccessKeyId` or `AccessDenied` means a key is wrong.

### Other storage

Use the same five variables. For Cloudflare R2, the endpoint is
`https://<account id>.r2.cloudflarestorage.com`. For AWS S3, also set `LH_BACKUP_S3_REGION`,
for example `us-east-1`. On Backblaze the region is read from the endpoint.

## Getting your data back after losing the server

1. Download the newest `learnharness-….zip.lhbk` file from the bucket (in Backblaze:
   **Browse Files** → your bucket → the file → **Download**).
2. On a computer with this repository: `npm run backup:decrypt -- <the file>`. It asks for the
   passphrase and writes the zip next to it.
3. Set up a new, empty server ([Cloud server](cloud-deploy.md)), then **Settings → Data →
   Restore backup → Choose file…** with that zip. A copy you downloaded from **Settings → Data**
   is already a zip and skips step 2.

With accounts, the owner's copies are in `users/admin/` and each friend's in `users/<id>/`.
To bring everyone back:

1. Download the newest file from `accounts/` and decrypt it the same way. It holds the
   accounts file and the study groups. Before the new server's first start, put them back
   with `npm run backup:unpack-accounts -- <the decrypted file> /data`, so everyone keeps
   their username, password and groups. `accounts.json` also says which id is whose.
2. Restore the owner's copy as above. Each friend then signs in and restores their own copy
   from `users/<their id>/` in **Settings → Data** (send them the decrypted zip).

The zips contain your provider keys, so keep them private. Off-site copies are always
encrypted (AES-256-GCM, with a key made from your passphrase), so the storage company can't read them.

## All settings

Set these in the server's environment (Railway → Variables). All are optional.

| Variable | Default | What it does |
| --- | --- | --- |
| `LH_BACKUP` | on | `off` stops the automatic backups. **Back up now** still works. |
| `LH_BACKUP_EVERY_HOURS` | 24 | Time between automatic backups. |
| `LH_BACKUP_KEEP` | 3 | Copies kept on the server. |
| `LH_BACKUP_MAX_MB` | 60 | Total size of the copies kept on the server. |
| `LH_BACKUP_DIR` | `backups` beside the data folder | Another folder for the copies. It can't be inside the data folder. |
| `LH_BACKUP_OFFSITE_KEEP` | 14 | Copies kept in off-site storage (older ones are deleted). |
| `LH_BACKUP_S3_REGION` | from a Backblaze endpoint, else `auto` | Region for off-site storage. `auto` is right for R2. |
| `LH_BACKUP_PREFIX` | none | Folder in the bucket, for a server without accounts. With accounts, each account's copies go to `users/<id>/`. |

What's not in a backup: the Claude Code CLI's own sign-in in `/data/home`. After restoring onto a
new server, sign in to Claude Code again if you use it.
