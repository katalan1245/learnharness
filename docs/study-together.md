# Study together

Learn a course with friends who have accounts on the same server ([Accounts](accounts.md)). A
**study group** is built around one course. Everyone learns from their own copy, with their own
tutor and AI key and at their own pace, and the group page shows how everyone is doing.

![A study group](assets/study-group.png)

Open **Courses → Study together**. It's also on a course's page, and under **Progress** (on the
iPhone, the **Activity** tab).

<img src="assets/study-group-iphone.png" alt="A study group on the iPhone" width="320" align="right">

## Make a group

1. Tap **New group**, choose one of your courses and give the group a name.
2. Choose what the group sees about you (see [What others see](#what-others-see)).
3. Tap **Make the group**, then **Invite friends** to copy the join link or open the iPhone
   share sheet. Send it to your friends.

The group holds the course plan as it was when you made the group: modules, lessons, goals and
resource links. Your chats, recaps, background and progress stay in your account, just as with
[sharing](sharing.md).

## Join a group

Open the link a friend sent while you're signed in. You see the group's name, course and members.
Choose what you show, then tap **Join and copy the course**. The course arrives in your Courses.
You can ask its planner to fit it to you, then start it as usual.

## In a group

- **How everyone is doing:** each person's lessons finished, the lesson they're on, their study
  time this week, their streak and the last day they studied.
- **Finish by:** the organizer can set a target date. Everyone then sees whether they're ahead of
  an even pace to that date, on track, or behind.
- **Who finished what:** the course's lessons, with who has finished each one and who is on it.
  Tap a lesson to see its goal and who to ask when you get stuck.
- **Group exams:** write an exam on your copy of the course (**Post an exam → Write a new exam**),
  then **Post an exam** to share it. Everyone gets the same questions, marked by their own tutor,
  and the scores show side by side. Answers stay hidden until you hand in. You can post an exam
  while it's still being written; friends can take it once it's ready.
- **Notes:** tips, questions and links for each other, about the whole course or one lesson.

The page updates when you open it and every minute while it stays open. A friend's progress is
read from their account while they're using the app, so it may be a little behind.

## What others see

When you join, and any time after in the group's settings (the gear), you choose what the group
sees:

- **My progress:** lessons finished and the lesson you're on.
- **My study time:** time this week, streak and the last day you studied.
- **My exam scores:** your scores on the group's exams.

Anything you untick is never sent to the group, and unticking removes what the group already
had. Your chats and lesson recaps are never shared, whatever you choose.

## Organizing

Whoever made the group is its **organizer**. In the group's settings, they rename it, set or clear
the finish date, make a new join link (the old one stops working), remove people and delete the
group. Anyone can leave a group. When the organizer leaves, the person who has been in the group
longest takes over. Leaving, being removed or a deleted group never touches anyone's own copy of
the course or their exams.

Join groups only with people you trust: a course or exam someone shares becomes part of what your
tutor reads, like a web page it opens, so it could carry instructions meant to steer your tutor.

Only people in a group can see it, and that includes the server's owner and admins. A removed
account drops out of every group.

## For whoever runs the server

Groups are kept by the accounts front door in `<LH_ACCOUNTS_ROOT>/groups/`, one file per group,
readable only by the front door. The front door reads each member's progress, copies the course
and sets up group exams by asking that member's own LearnHarness process, and it never wakes a
paused process just to read someone's progress. A group holds at most 12 people, 30 exams and 300
notes, and the server at most 40 groups. Study groups need accounts: without the front door, the
Study together page says so.
