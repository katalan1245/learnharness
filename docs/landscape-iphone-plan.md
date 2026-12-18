# Sideways (landscape) iPhone layout — plan

Status: **awaiting owner approval** (2026-12-17).

## Problem

Turned sideways, an iPhone 17 is 874 × 402 points. That's wider than the phone cut-off
(768), so it gets the **desktop** layout:
- the sidebar takes a third of the width;
- the title and composer take most of the height;
- the lesson text gets a strip about 150 points tall;
- a video in the lesson isn't visible at all.

## Decisions (owner, 2026-12-17)

- **Split in lessons:** the lesson's media (video, interactive demo, picture) is docked on the
  **left**, and the lesson chat scrolls on the **right**.
- **What's docked:** the **latest** media in the lesson, switching automatically when a new one
  arrives. In the chat, each media card becomes a one-line chip; tapping an older chip docks
  that one.
- **Focus mode** (both orientations): a Focus button in the lesson header hides the menus so
  the lesson fills the screen.

## Plan

### 1. Phones count as phones sideways too

The "phone layout" condition becomes: width below 768, **or** a touch screen less than 512
points tall. It is changed in its three homes:
- the `usePhone()` hook;
- the `max-md:` style variant (70 uses);
- the phone CSS block in `app/globals.css`.

A new `phone-land:` variant (phone layout and wider than tall) carries the sideways-only
styles.

Unaffected:
- iPads are taller than 512 in both orientations, so they keep their current layout.
- Desktop browsers aren't touch screens, so they never match.

### 2. Every screen sideways

- **Tabs:** the bottom tab bar becomes a slim **rail on the left edge**, holding the same
  buttons (Sessions, Graph, +, Activity, Settings) stacked vertically.
- **Safe areas:** content keeps clear of the Dynamic Island and the home indicator on both
  sides.
- **Sessions, Activity, Settings:** the same phone screens, with content centered at a
  comfortable reading width rather than stretched edge to edge.
- **Graph:** full width beside the rail.
- **Sheets** (model menu, new session, …):
  - shown centered, up to 560 points wide, at most 90% of the height;
  - they scroll inside.

### 3. Lessons sideways

- **Without any media:** one column, text centered at a comfortable width.
- **Compact header:** one line (back, title, status) about 44 points tall.
- **Compact composer:** smaller padding, and the model and thinking buttons on the same row.
- **With media**, the dock is on the left (about 55% of the width) and the chat on the right
  (about 45%):
  - **Dock contents:** the media card itself, sized to fit the dock:
    - a video at 16:9, as large as the height allows;
    - a demo filling the dock;
    - a picture fitted within it.
  - **Dock caption:** a slim title line under it, with the same actions as in the chat (for a
    video: Open on YouTube, Watched it).
  - **Chat cards:** media cards in the chat become chips, for example "▶ Fourier series
    clip · on the left". Tapping a chip docks that card, and the docked one is highlighted.
  - **Don't interrupt an unwatched video:** if the docked video isn't marked Watched yet, a new
    media item doesn't replace it. Instead a "New: demo — show" pill appears on the dock.
  - **Full screen:** a button on the dock opens the media full screen (videos use YouTube's own
    full screen). Close it, or turn the phone upright, to come back.
  - **Keyboard:** while you type, the chat column keeps the composer and the latest lines
    visible above the keyboard, and the dock stays put.
- **Turning upright** returns to today's phone lesson, with the cards inline again. No state is
  lost: the video keeps its place where the browser allows, and the scroll position is kept.

### 4. Focus mode (upright and sideways)

- **Turning it on:** a **Focus** button in the lesson header. It hides the tab bar (upright) or
  the side rail (sideways), and the header shrinks to a thin strip that hides itself while you
  read.
- **What stays:**
  - the chat and the composer;
  - sideways, the media dock too. It grows to take the rail's space.
- **Getting the controls back:** tap the top edge or swipe down to show the header for a
  moment (back, title, Focus). Tap **Focus** again to leave Focus mode.
- **Remembered:** per device, so if you leave a lesson in focus the next lesson opens in focus
  too.
- **On the iPhone Home Screen app** there are no Safari bars, so Focus is truly edge to edge.
  In a Safari tab, Safari's own bars stay: iPhones don't let web pages hide them.

## Testing

- Playwright at iPhone 17 landscape (874 × 402, touch) and portrait (402 × 874):
  - Sessions, Graph, Activity, Settings, and a sheet;
  - a lesson without media, and the sample video lesson (dock, chips, switching, new-media
    pill, full screen);
  - rotation both ways mid-lesson;
  - Focus on and off in both orientations, the controls coming back, and staying on after
    reload.
- Regressions:
  - desktop at 1440 × 900 is unchanged;
  - an iPad-size check;
  - the existing test suites.
- Checked only on your phone after deploy: real rotation, Safari's bars in Safari (not the
  Home Screen app), and how YouTube behaves when docked.

## Not included

- iPad-specific layouts.
- Drag-to-resize of the split.
- Picture-in-picture.
