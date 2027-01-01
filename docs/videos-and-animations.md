# Videos, animations and demos in lessons

Besides text, the teacher can bring in three kinds of media. Each is built or found in the background
while the lesson goes on, and arrives as a card in the chat.

## Videos

When a real video would explain something better (a lecture by a known teacher, a physical process, a
worked example), or whenever you ask for one, the teacher looks for a YouTube video.

- A "Finding a video…" card turns into the video card, usually within a minute: the player set to the
  relevant part, the title and length, one line on why this video, **Open on YouTube** and **Watched it**.
- **Watched it** tells the teacher, who usually continues with a question about the clip.
- Videos need a YouTube Data API key on the server. See
  [Cloud server → Videos in lessons](cloud-deploy.md#videos-in-lessons-get-a-youtube-key).
  Without a key the tool is simply not offered.

### Video notes

- **Note** on a video card pauses it and keeps the current time with your text.
- Your notes are listed under the video (also in the sideways iPhone dock). Tap one to jump to that
  moment.
- The teacher can read your notes for that lesson.

## Animations

Short step-by-step animations, mostly 2D boxes, arrows and labels that move between captioned steps,
and 3D only when the shape itself is the point. The player has play and pause, a timeline, step back
and forward, speed (0.5×, 1×, 2×), replay and full screen. 3D scenes can be rotated and zoomed.

Animations are made by your **Vision** model, which checks its own frames before it finishes. Turn the
tool off under **Settings → Agent** if you don't want it.

## Interactive demos

Small interactive pages the teacher builds for a step. On a computer a demo can move into the right
panel beside a paper or the Drawing Pad, and back. On the iPhone it stays in the chat, with its own
full-screen view.
