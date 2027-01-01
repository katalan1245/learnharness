# Plan: videos in lessons

Status: **approved (owner, 2026-12-17) and built.** Not yet tried against the live YouTube API (this build environment cannot reach youtube.com; it needs your key on your server). After this ships: a sideways (landscape)
layout redesign for the iPhone (owner, 2026-12-14).

## Owner decisions (2026-12-14)

| Question | Decision |
| --- | --- |
| Kind of video | Existing videos found online |
| How to search | YouTube's official search (YouTube Data API key) |
| Captions | Try the unofficial captions route; fall back to chapters/description when blocked |
| When | When a video would help, and whenever the learner asks |
| Display | Inline player in the lesson, cued to a clip, link to open on YouTube |
| After watching | A "Watched it" button that tells the teacher |
| Who finds it | A background helper, like demos and figures |
| Length / language | Any length (full lectures fine, relevant part marked); English |

## What you will see

1. The teacher decides a video would help (or you ask for one) and says so in one line,
   then keeps teaching. A "Finding a video…" card appears, like the demo card while a demo is
   built.
2. Usually 20–60 seconds later the card turns into the **video card**:
   - the YouTube player (privacy-enhanced `youtube-nocookie.com` embed), set to start at
     the relevant moment and, when the helper marked one, to stop at the end of that part;
   - the title, channel and full length, plus "Clip 2:15–5:40" (or "Whole video");
   - one line on why this video ("Shows the derivation step by step with animations");
   - **Open on YouTube** (at the same moment) and **Watched it**.
3. On iPhone it plays inside the card; the player's own button goes full screen. On the
   desktop app the same, and full screen is allowed for the YouTube player.
4. **Watched it** sends this message as you, in the composer's normal way:
   `I watched the clip "<title>" (2:15–5:40).` The teacher then continues, for example with a
   question about the clip. The button then reads "Watched" and is disabled.
5. If no suitable video is found, the card says so in one line ("No good video found for
   …") and the teacher carries on without it.

## How it works

### The video tool (teacher)

- A new job kind `video`, dispatched like `demo`: the teacher calls
  `video({ topic, brief })`, gets an immediate acknowledgement and keeps teaching; the result
  arrives later as a steer message that wakes the teacher (the existing async protocol).
- **Availability:** teach phase only, exactly like `demo` and `visual`; offered only when a
  YouTube key is set (no key → the tool is not offered, nothing silently falls back); a
  user toggle **Tool: video** next to the existing Tool: research / demo / visual / pdf
  toggles.
- **Prompt guidance** (teacher system prompt, one short paragraph): use `video` when a real
  video would explain something better than text or a demo (physical processes, lectures by
  known teachers, worked examples), and always when the learner asks for one; not for every
  concept; at most one video job at a time.

### The helper (background sub-agent)

Runs on the same model slot and runner as the researcher. Its tools:

- `youtube_search(query)`: YouTube Data API `search.list` (type video, English relevance
  language, embeddable only, 10 results), then `videos.list` for length, view count, channel,
  captions flag and the description (for chapter timestamps). Returns a compact table.
- `youtube_captions(videoId)`: the unofficial route (the watch page's caption track list →
  the English timed-text track, manual captions preferred over auto-generated), returned as
  `[mm:ss] text` lines, truncated for long lectures with a marker. If YouTube blocks it, the
  tool says so and the helper works from chapters and the description.
- Its answer is one structured result: `videoId`, `start` and optional `end` (seconds),
  `why` (one line for the card), and `summary` (3–6 lines of what the clip actually says,
  for the teacher only, so it can ask about it; says "from captions" or "from
  description only").

The server then checks the result with `videos.list` before showing it: the video exists,
is embeddable, and `start`/`end` lie inside its length. A failing check becomes the "No good
video found" card, never a broken player.

**Quota:** the free YouTube quota is 10,000 units a day; one search costs about 100, so
roughly 90 video finds a day. A quota error shows as "YouTube's daily limit is used up".

### Storage and display

- The delivered result message holds `{ videoId, title, channel, durationSeconds, start, end?,
  why, summary, captions: "used" | "unavailable" }` (the same place demos and figures keep theirs), persisted in the session like other artifacts
  (so it syncs to every device). The teacher-only `summary` goes into the steer message, not
  the card.
- A new `VideoCard` registered in `components/artifacts/index.ts` (`video: VideoCard`);
  the player is a plain iframe with `start`, `end`, `playsinline=1`, `rel=0`; 16:9, full
  card width on phone.
- **Desktop app:** allow the fullscreen permission for the `youtube-nocookie.com` player
  frame only; "Open on YouTube" uses the existing external-link handler.

### Settings

- **Settings → Providers → keys:** a "YouTube" entry (`YOUTUBE_API_KEY`) with a link to the
  Google Cloud console and a one-line description; the cloud server also reads it from the
  environment like the other keys.
- **Settings → Agent → tools:** the **Tool: video** toggle (default on).
- `docs/cloud-deploy.md` gets a short "Get a YouTube key" section (create a Google Cloud
  project → enable "YouTube Data API v3" → create an API key → paste it in Settings).

## Testing

- Unit tests: search/video response parsing, captions parsing (manual vs auto, blocked page),
  result validation (unknown video, not embeddable, cue outside length), tool availability
  (no key, toggle off, probe phase), the card (clip label, watched state, failure line), the
  "Watched it" message text.
- Real run: this cloud environment can reach `googleapis.com` but not `youtube.com`, so the
  captions route can only be tested with saved sample pages here; a live end-to-end run needs
  your key and is best done on your server. The card is checked in iPhone 17 and desktop
  screenshots with a fixed video.

## Not included

Uploading your own videos, generated videos (part of the later "better animations"
feature), non-English searches, watching progress tracking beyond the button.
