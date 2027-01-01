# Daily review reminders

Status: **draft, awaiting the owner's answers and approval** (2026-12-18). Nothing is built.

## Goal

A daily nudge on the iPhone when there is something to review (flashcards due), so the
spaced-repetition schedule actually gets followed.

## How it could work

- **Delivery: web push to the Home Screen app.** iPhones (iOS 16.4 and later) allow push
  notifications for web apps added to the Home Screen. No App Store app is needed.
  - Needs a service worker, a "Turn on reminders" button (iOS only asks for permission
    after a tap), and a push key pair stored as Railway variables (secrets, never in git).
  - Safari tabs cannot receive push; only the Home Screen app can.
- **Schedule:** the cloud server checks once a day at your chosen time, counts the
  flashcards due (from the Flashcards plugin's scheduler), and sends one notification
  only if the count is above zero. Example: "12 cards due · about 6 min".
- **Tap:** opens the app straight into the review.
- **Settings:** on/off per device, time of day, and a "skip weekends" switch.

## Questions for the owner

1. Is push to the Home Screen app OK, or do you prefer email (works everywhere, no
   setup on the phone)?
2. What should a reminder cover: only flashcards due, or also "continue your last lesson"
   when you haven't studied that day?
3. What time, and in which time zone? Should it repeat once later in the day if ignored?
4. A streak or weekly summary in the notification: yes or no?

## Not included

- Native iOS app or widgets.
- Reminders on the PC (the desktop app could show them later).
