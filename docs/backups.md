# Backups

The cloud server backs itself up every day: your sessions, papers, flashcards, knowledge
graph, courses, progress, settings and provider keys. You can put any copy back from
**Settings → Data**, and, once you set up free cloud storage, an encrypted copy also goes
off the server every day.

![Settings → Data with the daily backups](assets/backups.png)

## What happens every day

- A few minutes after the server starts, and then once a day, it writes a backup zip to a
  `backups` folder next to its data (`/data/backups` on Railway). These copies are on the same
  disk as your data. They protect you from mistakes and bad updates, but not from losing the disk.
- Each copy is read back in full right after it is written, and every file is checked against
  its checksum. A copy that fails the check is thrown away and the backup counts as failed.
- The newest 7 copies are kept, and at most 150 MB in all. The newest copy is always kept.
- If off-site storage is set up (below), the same copy is encrypted with your passphrase
  and uploaded. The newest 14 copies are kept there.
- If a backup fails, the server tries again an hour later, and **Settings → Data** shows the error.

With accounts for friends, each person's server backs up only their own data, into
`/data/users/<id>/backups`, and their off-site copies go under `users/<id>/` in the same
bucket.

## Settings → Data

- **Back up now** makes a copy right away (for example before a big change).
- **Download** saves a copy to your phone or computer.
- **Restore** puts everything back the way it was in that copy, then restarts the server.
  Sessions, cards and papers made after that copy disappear. The server first saves a
  **Before restore** copy of how things are now, so you can undo a restore by restoring that one.

## Off-site copies with Cloudflare R2

R2 is Cloudflare's file storage. Its free tier includes 10 GB of storage a month, far more
than these backups need: a copy is usually a few MB to a few tens of MB, and 14 are kept.
Cloudflare may ask for a payment card when you turn R2 on, even on the free tier.

Enter every key below **only in Railway**. Never paste them into a chat, an issue or a file
in the repository.

1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com) and open **R2 Object Storage**.
   Turn R2 on if it asks.
2. **Create bucket**. Name it, for example, `learnharness-backups`. Keep the default
   location and **Standard** storage.
3. Back on the R2 overview, open **Manage API tokens** (also called **API Tokens**) and
   **Create API token**. Give it **Object Read & Write** permission, only for that bucket.
4. The next page shows an **Access Key ID**, a **Secret Access Key** and the endpoint
   `https://<account id>.r2.cloudflarestorage.com`. The secret is shown only once. Keep the page open.
5. Make up a long passphrase (for example five random words) and save it in your password
   manager. **Without it, the off-site copies can't be opened, by anyone, including you.**
6. In Railway, open the LearnHarness service → **Variables** and add:

   | Variable | Value |
   | --- | --- |
   | `LH_BACKUP_S3_ENDPOINT` | the endpoint from step 4 |
   | `LH_BACKUP_S3_BUCKET` | the bucket name |
   | `LH_BACKUP_S3_ACCESS_KEY_ID` | the Access Key ID |
   | `LH_BACKUP_S3_SECRET_ACCESS_KEY` | the Secret Access Key |
   | `LH_BACKUP_PASSPHRASE` | your passphrase |

7. Railway redeploys. Open **Settings → Data** and tap **Back up now**. The line under
   **Automatic backups** should say an encrypted copy was sent. If it shows an error, check the
   five values; `SignatureDoesNotMatch` or `AccessDenied` means a key is wrong.

Any other S3-compatible storage works the same way (Backblaze B2, AWS S3, MinIO). For AWS, also
set `LH_BACKUP_S3_REGION`, for example `us-east-1`.

## Getting your data back after losing the server

1. Download the newest `learnharness-….zip.lhbk` file from the bucket (in Cloudflare: R2 →
   your bucket → the file → **Download**).
2. On a computer with this repository: `npm run backup:decrypt -- <the file>`. It asks for the
   passphrase and writes the zip next to it.
3. Set up a new, empty server ([Cloud server](cloud-deploy.md)), then **Settings → Data →
   Restore backup → Choose file…** with that zip. A copy you downloaded from **Settings → Data**
   is already a zip and skips step 2.

The zips contain your provider keys, so keep them private. Off-site copies are always
encrypted (AES-256-GCM, with a key made from your passphrase), so the storage company can't read them.

## All settings

Set these in the server's environment (Railway → Variables). All are optional.

| Variable | Default | What it does |
| --- | --- | --- |
| `LH_BACKUP` | on | `off` stops the automatic backups. **Back up now** still works. |
| `LH_BACKUP_EVERY_HOURS` | 24 | Time between automatic backups. |
| `LH_BACKUP_KEEP` | 7 | Copies kept on the server. |
| `LH_BACKUP_MAX_MB` | 150 | Total size of the copies kept on the server. |
| `LH_BACKUP_DIR` | `backups` beside the data folder | Another folder for the copies. It can't be inside the data folder. |
| `LH_BACKUP_OFFSITE_KEEP` | 14 | Copies kept in off-site storage (older ones are deleted). |
| `LH_BACKUP_S3_REGION` | `auto` | Region for off-site storage; `auto` is right for R2. |
| `LH_BACKUP_PREFIX` | none | Folder in the bucket. With accounts, the server sets `users/<id>/` for each friend. |

What's not in a backup: the Claude Code CLI's own sign-in in `/data/home`. After restoring onto a
new server, sign in to Claude Code again if you use it.
