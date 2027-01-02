# Sharing courses and card decks

Send a friend a course or a card deck. They copy it into their own account and learn with it on
their own. Nothing private travels with it, and the copy is theirs: changes on either side never
touch the other.

![Sharing a course](assets/sharing.png)

## What is shared

- **A course:** the plan only. That means the title, summary and goal, then the modules and lessons
  with their goals, kinds, times, prerequisites, exercise notes and resource links. Skipped lessons and
  your own fix lessons stay behind.
- **A card deck:** the deck's name, and each card's name, questions and answers.
- **Never shared:** your chats, progress, lesson recaps, background, pace, review history, saved paper
  files and keys.

Before you share anything, a preview shows exactly what is included.

## Share a course or deck

1. Open a course and tap **Share**, or open **Courses → Sharing**, which lists all your courses and
   decks. Decks are listed when the Flashcards plugin is on.
2. Check the preview, then tap **Make share link**.
3. Tap **Copy link**, or **Send…** on the iPhone to use the share sheet, and send the link to your
   friend.

A link shares the course or deck as it is when you make it. To share later changes, make a new
link. Only people signed in to your server can open a link. Stop one at any time under
**Your share links**, and it stops opening for everyone. **Clear all data** in Settings also stops all your links.

**Download file** saves a `.learnharness.json` file instead. This works between any two
LearnHarness servers, for example when your friend runs their own.

## Copy one into your account

<img src="assets/sharing-iphone.png" alt="A shared course on the iPhone" width="320" align="right">

- **From a link:** open it while you're signed in. You see who shared it and the whole plan or deck.
  Tap **Copy to my account**.
- **From a file:** open **Courses → Sharing → Import a share file** and choose the file.

A copied **course** arrives in your Courses, ready to start, with its own planner chat. Ask the
planner to fit it to you (your background, less math, more projects), then tap **Start course**.
Papers download again from their links.

A copied **deck** arrives in Flashcards as a new deck. If you already have a deck with that name, the
copy is called "(copy)". Its cards start with a fresh review schedule.

## For whoever runs the server

Share links are files in one folder that every account can read. Set `LH_SHARE_DIR` to that folder.
With accounts, the front door sets it to `/data/shares` for everyone, and `LH_ACCOUNT_NAME` to each
person's name, which the preview shows as "From …". Without `LH_SHARE_DIR`, links go in
`<data dir>/shares`. Which links are yours is kept in your own `share-links.json`, so only you can stop
them. The app checks every shared file field by field before it shows or copies it.
