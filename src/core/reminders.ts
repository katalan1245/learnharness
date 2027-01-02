/**
 * Daily reminders (docs/archive/night-plan.md, group B): the pure rules. When a
 * device's reminder is due, how it backs off when ignored, and what it says.
 *
 *  - One reminder a day at the device's time (default 19:00) in the phone's
 *    time zone (captured when reminders are turned on).
 *  - None on a day already studied (10+ minutes, src/core/study-time.ts),
 *    and none when no cards are due and there is no next lesson.
 *  - BACK-OFF: a day without studying counts as ignored. After 2 ignored
 *    days in a row, every 2nd day; after 4 more, twice a week (at most two
 *    in any 7 days); after a week of that, once a week. One study day puts
 *    it back to daily. Days before reminders were turned on don't count.
 *  - The weekly summary goes on Sundays at the same time and does not count
 *    toward the back-off.
 *
 * Browser-safe: no node builtins.
 */
import { daysBetween, formatStudyTime, isStreakDay, addDays, weekdayIndex, type DayKey, type StudyDays, type WeeklySummary } from "./study-time.ts";

export const DEFAULT_REMINDER_TIME = "19:00";
/** A reminder missed by a server restart still goes out this long after its time. */
export const REMINDER_GRACE_MINUTES = 3 * 60;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
export function isReminderTime(value: unknown): value is string {
	return typeof value === "string" && TIME_RE.test(value);
}
export function reminderMinute(time: string): number {
	const m = TIME_RE.exec(time);
	return m ? Number(m[1]) * 60 + Number(m[2]) : 19 * 60;
}

export type BackoffLevel = "daily" | "every-2nd-day" | "twice-a-week" | "weekly";

/** Ignored days in a row that move to each level. */
export const BACKOFF_STEPS: ReadonlyArray<{ after: number; level: BackoffLevel; gapDays: number }> = [
	{ after: 0, level: "daily", gapDays: 1 },
	{ after: 2, level: "every-2nd-day", gapDays: 2 },
	{ after: 2 + 4, level: "twice-a-week", gapDays: 4 },
	{ after: 2 + 4 + 7, level: "weekly", gapDays: 7 },
];

/** Days in a row before `today` without studying, back to (not before) `since`. */
export function ignoredDaysBefore(days: StudyDays, today: DayKey, since: DayKey): number {
	let n = 0;
	for (let d = addDays(today, -1); d >= since && !isStreakDay(days, d); d = addDays(d, -1)) n++;
	return n;
}

export function backoffFor(ignored: number): { level: BackoffLevel; gapDays: number } {
	let step = BACKOFF_STEPS[0]!;
	for (const s of BACKOFF_STEPS) if (ignored >= s.after) step = s;
	return { level: step.level, gapDays: step.gapDays };
}

export interface DailyDecisionInput {
	days: StudyDays;
	today: DayKey;
	/** The day reminders were turned on on this device. */
	since: DayKey;
	/** The last day a daily reminder went to this device. */
	lastSentDay?: DayKey | null;
}

export type DailyDecision =
	| { send: true; level: BackoffLevel }
	| { send: false; reason: "studied" | "backoff"; level: BackoffLevel };

/** Whether today's daily reminder goes (content aside: the caller also
 *  skips it when nothing is due and there is no next lesson). */
export function decideDaily({ days, today, since, lastSentDay }: DailyDecisionInput): DailyDecision {
	const { level, gapDays } = backoffFor(ignoredDaysBefore(days, today, since));
	if (isStreakDay(days, today)) return { send: false, reason: "studied", level };
	if (lastSentDay && daysBetween(lastSentDay, today) < gapDays) return { send: false, reason: "backoff", level };
	return { send: true, level };
}

/** True when `minuteNow` is at or after the reminder time, within the grace window. */
export function reminderWindowOpen(minuteNow: number, time: string): boolean {
	const at = reminderMinute(time);
	return minuteNow >= at && minuteNow - at <= REMINDER_GRACE_MINUTES;
}

export const isSunday = (day: DayKey): boolean => weekdayIndex(day) === 6;

// ─── Content ─────────────────────────────────────────────────────────────────

export interface ReminderMessage {
	title: string;
	body: string;
	/** Where a tap goes. */
	url: string;
	/** Replaces an earlier notification of the same kind. */
	tag: string;
}

export interface NextLesson { courseId: string; courseTitle: string; lessonId: string; title: string }

export const FLASHCARDS_REVIEW_URL = "/plugins/flashcards/library";
export function lessonUrl(lesson: Pick<NextLesson, "courseId" | "lessonId">): string {
	return `/courses/${encodeURIComponent(lesson.courseId)}?lesson=${encodeURIComponent(lesson.lessonId)}`;
}

/** "12 cards due · about 6 min". */
export function cardsLine(due: number, minutes: number): string {
	return `${due} ${due === 1 ? "card" : "cards"} due · about ${minutes} min`;
}

/**
 * The daily reminder: the cards due, and the next course lesson (the
 * reminder only goes on a day not yet studied). A tap opens the review
 * when cards are due, else the lesson. null when there is nothing to do.
 */
export function dailyMessage(cards: { due: number; minutes: number } | null, lesson: NextLesson | null): ReminderMessage | null {
	const due = cards && cards.due > 0 ? cards : null;
	const lessonLine = lesson ? `Next lesson: ${lesson.title} (${lesson.courseTitle})` : null;
	if (due) {
		return { title: cardsLine(due.due, due.minutes), body: lessonLine ?? "Open the review when you have a few minutes.", url: FLASHCARDS_REVIEW_URL, tag: "lh-daily" };
	}
	if (lesson) return { title: `Next lesson: ${lesson.title}`, body: lesson.courseTitle, url: lessonUrl(lesson), tag: "lh-daily" };
	return null;
}

/** The Sunday summary. null for an empty week (nothing to report). */
export function weeklyMessage(week: WeeklySummary): ReminderMessage | null {
	if (week.seconds <= 0 && week.lessonsFinished === 0 && week.cardsReviewed === 0) return null;
	const parts = [
		`${week.streak}-day streak`,
		`${week.lessonsFinished} ${week.lessonsFinished === 1 ? "lesson" : "lessons"}`,
		`${week.cardsReviewed} ${week.cardsReviewed === 1 ? "card" : "cards"} reviewed`,
	];
	const topics = week.topics.slice(0, 3).map((t) => t.label);
	return {
		title: `Your week: ${formatStudyTime(week.seconds)} studied`,
		body: `${parts.join(" · ")}${topics.length ? `\nGrew: ${topics.join(", ")}` : ""}`,
		url: "/progress",
		tag: "lh-weekly",
	};
}

/** How late a scheduled reminder may still go (after a server restart, say).
 *  Later than this it is dropped: a reminder hours late is noise. */
export const SCHEDULED_GRACE_MINUTES = 60;

/**
 * A one-off reminder the learner scheduled. It goes on any day (no back-off,
 * no "already studied" rule: the learner asked for it). With a note, the note
 * is the title and the usual reminder is the body; without one, it says what
 * the daily reminder would say, or just "Time to study".
 */
export function scheduledMessage(id: string, note: string, daily: ReminderMessage | null): ReminderMessage {
	const tag = `lh-scheduled-${id}`;
	const text = note.trim();
	if (text) {
		const body = daily ? [daily.title, daily.body].filter(Boolean).join("\n") : "Your scheduled reminder.";
		return { title: text, body, url: daily?.url ?? "/progress", tag };
	}
	if (daily) return { ...daily, tag };
	return { title: "Time to study", body: "Your scheduled reminder.", url: "/progress", tag };
}
