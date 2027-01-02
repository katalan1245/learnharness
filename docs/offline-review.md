# Review cards offline

You can go through your due flashcards without a connection, on the plane, in the metro or
anywhere the phone has no signal. Your ratings are sent to the server as soon as you're back online.

## How to use it

1. Open LearnHarness once while you're online. That's all the setup there is: the app quietly
   keeps a copy of your started cards that are due in the next 7 days on this device, and keeps it
   fresh every few minutes while the app is open.
2. Without a connection, open the app from the Home Screen (or any LearnHarness page in the
   browser). Instead of an error you get **Review cards**: the card, **Show answer**, then
   **Again / Hard / Good / Easy** with the next interval on each button. Pick a deck at the top if
   you only want one.
3. If the connection drops while the app is open, a **You're offline · Review N cards** button
   appears at the top. Tap it.
4. Back online, the ratings send by themselves. The line at the bottom says how many are waiting.
   **Open LearnHarness** takes you back to the full app.

On a computer, Space shows the answer and 1 to 4 rate the card.

## What it covers

- Cards you have already started. New cards are introduced online, where each deck's daily limit for
  new cards is kept.
- The same scheduler as online review, so a card rated offline comes back exactly when it would have.
  A card you get wrong comes back after its relearning step, also offline.
- Math in cards shows as it does in the app. Pictures from the internet don't load offline.

## Nothing is lost or counted twice

- Every rating has its own id. If the phone sends it twice (the connection broke in the middle), the
  server recognizes it and keeps one.
- If you reviewed the same card on another device in the meantime, that review decides when the card
  comes back. The offline rating is still kept in your history and counts toward cards reviewed.
- If you deleted a card while the phone was offline, its offline rating is kept in the history only.

## Your account

- The cards on the device belong to the account that is signed in. Each account sees only its own.
- **Settings → Account → Sign out** sends any ratings still waiting, then removes the cards from the
  device. If they can't be sent (you're offline), it asks before throwing them away.
- If the sign-in page shows up for any other reason (the session ran out), the cards are removed and
  the unsent ratings wait until the same account signs in again. If a different account signs in on
  that device, they are discarded.

- The offline page needs no password, because it has to open without a connection. So anyone holding
  the phone can read the saved cards, even after the account is removed or the site password changes,
  until the phone is online again and reaches the sign-in page. A copy that hasn't been refreshed for
  2 weeks loses its cards by itself; unsent ratings stay.
- The cards are removed on the app's sign-in page, not on the site-password page. If the site password
  cookie runs out first, the copy stays until someone signs in or out (or the 2 weeks pass).

## For whoever runs the server

- The offline page is built by `npm run offline:build` (part of `npm run build`) into `public/offline/`.
  The app saves it in the browser's cache; `public/sw.js` serves it when a page can't load (no connection,
  or a 502/503/504 while the server restarts). The service worker doesn't cache anything itself, and
  every answer from the server passes through unchanged.
- The Flashcards plugin has two calls for it, `offline-pack` and `offline-sync`
  (`plugins/flashcards/src/offline.cjs`). Ratings from the device are stored like online ones, with
  `offline: true`; those that didn't change the schedule also have `applied: false` and a `reason`.
- The cards are kept in IndexedDB (`lh-offline-review`) and the page in the cache `lh-offline-v1`.
