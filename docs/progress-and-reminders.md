# Progress and reminders

## Progress

Open **Progress** in the sidebar, under Knowledge graph, Courses and Papers. On the iPhone it sits at the
top of the Activity screen.

![The Progress dashboard](assets/progress.png)


- **Study time** counts active time only: time in a lesson, practice, flashcard review, a paper or a
  video, while the window is in front and you've touched it in the last two minutes. Every device adds to
  the same total.
- A **streak day** is a day with 10 minutes or more.
- The page shows your current and best streak, today's and this week's time, a 12-week calendar, cards
  reviewed and due, lessons finished with each course's progress, and the topics that grew most in the
  knowledge graph.
- A **weekly summary** card sums up the week: time, streak, lessons, cards and topics.

## Daily reminders on the iPhone

One notification a day with what's waiting, for example "12 cards due · about 6 min", and on days you
haven't studied, the next course lesson too. Tapping it opens that review or lesson.

### Turn them on

1. Open LearnHarness from the **Home Screen** (reminders can't reach a Safari tab). See
   [The iPhone app](iphone.md).
2. Go to **Settings → Reminders** and tap **Turn on reminders**. The iPhone asks for permission after
   that tap.
3. Choose the **Time** (19:00 by default, in the phone's time zone) and tap **Send test** to check.

If notifications were blocked, allow them in the iPhone's **Settings → Notifications → LearnHarness**,
then tap **Turn on reminders** again.

### When they come

- None on days you've already studied (10 minutes or more), and none when nothing is due and there's
  no next lesson.
- If you skip them, they back off: after 2 days in a row without studying, every second day; after 4 more,
  twice a week; after that, once a week. One day of studying puts them back to daily.
- On Sundays, at the same time, a weekly summary. It doesn't count toward the back-off.

### Schedule a reminder

Under **Schedule a reminder** in Settings → Reminders you can set one reminder for any date and time,
on top of the daily one. Pick the date and time (two minutes from now by default), add a note if you like,
and tap **Schedule**, or tap **In 1 min**, **In 5 min** or **In 1 hour**. It's the quickest way to check
that a real scheduled notification reaches your phone.

- With a note, the note is the title and the usual reminder (cards due, next lesson) is the text.
- It goes even on days you've studied, and doesn't count toward the back-off.
- It can arrive up to a minute late. Pending ones are listed with **Cancel**. One that's more than an hour
  late (the server was down) is dropped.
- Up to 20 at a time, at most a year ahead.

### Server setup

Reminders use web push. The server needs three variables: `LH_VAPID_PUBLIC_KEY`, `LH_VAPID_PRIVATE_KEY` and
`LH_VAPID_SUBJECT`. Settings → Reminders says so if they're missing. Keep the private key secret.
