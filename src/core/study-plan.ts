/**
 * STUDY PLAN (docs/study-plan.md, docs/archive/study-plan-plan.md): the
 * learner gives a goal (one or more courses), a target date and the
 * weekdays they study. The plan spreads the lessons that are left over the
 * study days up to the date, with a card review on each study day and short
 * reviews of open exam weak spots.
 *
 * Nothing is stored but the learner's settings: the schedule is worked out
 * again from real progress every time it's read, so a missed day just moves
 * the work forward. Lessons finished today stay on today, so finishing one
 * doesn't pull more work into the same day.
 *
 * Pure and browser-safe (no node builtins).
 */
import { addDays, daysBetween, isDayKey, weekdayIndex, type DayKey } from "./study-time.ts";

/** Weekdays, 0 = Monday … 6 = Sunday (weekdayIndex). */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const ALL_WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];
export const DEFAULT_STUDY_DAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** More than this many minutes a study day is "too tight": the plan says so
 *  and suggests a later date. */
export const TIGHT_MINUTES_PER_DAY = 120;
/** The pace a suggested date aims for. */
export const SUGGESTED_MINUTES_PER_DAY = 60;
/** A weak-spot review's time estimate. */
export const WEAK_SPOT_MINUTES = 10;
/** At most this many weak-spot reviews on one day. */
export const WEAK_SPOTS_PER_DAY = 1;
/** Days of the schedule the view shows after today. */
export const UPCOMING_DAYS = 6;
export const STUDY_PLAN_LIMITS = Object.freeze({ goal: 200, courses: 10, maxDaysAhead: 3 * 366 });

/** What the learner chose: the only thing stored. */
export interface StudyPlanSettings {
	version: 1;
	goal: string;
	courseIds: string[];
	targetDate: DayKey;
	studyDays: Weekday[];
	/** The learner day the plan was made (or last changed): the start of
	 *  the on-track line. */
	startDay: DayKey;
	createdAt: string;
	updatedAt: string;
}

/** A course lesson as the planner sees it. */
export interface PlanLessonInput {
	id: string;
	title: string;
	kind: string;
	estMinutes: number;
	status: "todo" | "in_progress" | "done" | "skipped";
	/** The learner day it was finished, when done. */
	doneDay?: DayKey;
}

export interface PlanCourseInput {
	id: string;
	title: string;
	status: string;
	/** Plan order. */
	lessons: PlanLessonInput[];
}

export interface WeakSpotInput {
	id: string;
	title: string;
	detail?: string;
	courseId?: string;
	lessonIds?: string[];
	examId: string;
	foundAt: string;
	resolvedAt?: string;
}

export type PlanItem =
	| { kind: "lesson"; courseId: string; courseTitle: string; lessonId: string; title: string; minutes: number; done: boolean }
	| { kind: "cards"; due: number | null; minutes: number | null }
	| { kind: "weak-spot"; id: string; title: string; detail?: string; examId: string; courseId?: string; lessonId?: string; minutes: number };

export interface PlanDay {
	day: DayKey;
	studyDay: boolean;
	items: PlanItem[];
	/** Lesson minutes planned for the day. */
	lessonMinutes: number;
}

export type PlanState = "on_track" | "ahead" | "behind" | "too_tight" | "past_date" | "done";

export interface StudyPlanView {
	settings: StudyPlanSettings;
	courses: Array<{ id: string; title: string; lessonsLeft: number; missing?: boolean }>;
	today: DayKey;
	todayIsStudyDay: boolean;
	/** Study days from today (or the next one) through the target date. */
	studyDaysLeft: number;
	minutesPerDay: number;
	lessonsLeft: number;
	minutesLeft: number;
	state: PlanState;
	/** Whole study days ahead (+) or behind (−) the on-track line. */
	daysDelta: number;
	/** A later date that fits about SUGGESTED_MINUTES_PER_DAY, when too tight
	 *  or past the date. */
	suggestedDate?: DayKey;
	/** The forecast finish: the last day with a lesson. */
	finishDay: DayKey | null;
	/** Today and the next UPCOMING_DAYS days. */
	days: PlanDay[];
	openWeakSpots: number;
}

// ─── Validation ──────────────────────────────────────────────────────────────

export interface StudyPlanInput {
	goal?: unknown;
	courseIds?: unknown;
	targetDate?: unknown;
	studyDays?: unknown;
}

/** The learner's choices, checked, or every problem in plain sentences. */
export function checkStudyPlanInput(input: StudyPlanInput, today: DayKey, knownCourseIds: ReadonlySet<string>):
	{ ok: true; value: { goal: string; courseIds: string[]; targetDate: DayKey; studyDays: Weekday[] } } | { ok: false; problems: string[] } {
	const problems: string[] = [];
	const goal = typeof input.goal === "string" ? input.goal.trim() : "";
	if (goal.length > STUDY_PLAN_LIMITS.goal) problems.push(`The goal is longer than ${STUDY_PLAN_LIMITS.goal} characters.`);
	const ids = Array.isArray(input.courseIds) ? [...new Set(input.courseIds.filter((c): c is string => typeof c === "string"))] : [];
	if (ids.length === 0) problems.push("Pick at least one course.");
	if (ids.length > STUDY_PLAN_LIMITS.courses) problems.push(`Pick at most ${STUDY_PLAN_LIMITS.courses} courses.`);
	for (const id of ids) if (!knownCourseIds.has(id)) problems.push(`There's no course "${id}" with a plan.`);
	const targetDate = input.targetDate;
	if (!isDayKey(targetDate)) problems.push("The date must look like 2027-03-01.");
	else if (targetDate < today) problems.push("The date is in the past.");
	else if (daysBetween(today, targetDate) > STUDY_PLAN_LIMITS.maxDaysAhead) problems.push("The date is more than three years away.");
	const days = Array.isArray(input.studyDays)
		? [...new Set(input.studyDays.filter((d): d is Weekday => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))].sort()
		: [...DEFAULT_STUDY_DAYS];
	if (days.length === 0) problems.push("Pick at least one study day.");
	if (problems.length) return { ok: false, problems };
	return { ok: true, value: { goal, courseIds: ids, targetDate: targetDate as DayKey, studyDays: days } };
}

// ─── Scheduling ──────────────────────────────────────────────────────────────

const isStudyDay = (day: DayKey, studyDays: readonly Weekday[]) => studyDays.includes(weekdayIndex(day) as Weekday);

/** Study days from `from` through `to`, inclusive. */
export function studyDaysBetween(from: DayKey, to: DayKey, studyDays: readonly Weekday[]): DayKey[] {
	const out: DayKey[] = [];
	if (studyDays.length === 0) return out;
	for (let d = from; d <= to; d = addDays(d, 1)) if (isStudyDay(d, studyDays)) out.push(d);
	return out;
}

type Queued = Extract<PlanItem, { kind: "lesson" }>;

/** A course's lessons still to do, in plan order, the one in progress first. */
function lessonsLeftOf(course: PlanCourseInput): PlanLessonInput[] {
	const left = course.lessons.filter((l) => l.status === "todo" || l.status === "in_progress");
	return [...left.filter((l) => l.status === "in_progress"), ...left.filter((l) => l.status !== "in_progress")];
}

/**
 * Interleave several courses so each moves at its own even pace: every
 * lesson sits at the middle of its share of its course's minutes, and the
 * queue is sorted by that fraction (ties keep the courses' order).
 */
export function interleave(courses: ReadonlyArray<{ course: PlanCourseInput; lessons: PlanLessonInput[] }>): Queued[] {
	const spots: Array<{ at: number; ci: number; li: number; item: Queued }> = [];
	courses.forEach(({ course, lessons }, ci) => {
		const total = lessons.reduce((n, l) => n + l.estMinutes, 0) || 1;
		let acc = 0;
		lessons.forEach((l, li) => {
			const at = (acc + l.estMinutes / 2) / total;
			acc += l.estMinutes;
			spots.push({ at, ci, li, item: { kind: "lesson", courseId: course.id, courseTitle: course.title, lessonId: l.id, title: l.title, minutes: l.estMinutes, done: l.status === "done" } });
		});
	});
	return spots.sort((a, b) => a.at - b.at || a.ci - b.ci || a.li - b.li).map((s) => s.item);
}

/**
 * Spread the lessons evenly over the days: a lesson goes on the day where
 * its start falls along the whole run of minutes, so the work reaches the
 * last day instead of bunching up front. Lessons are never split, and the
 * first lesson is always on the first day. `preset` (lessons done today, on
 * the first day) counts toward the run before the queue.
 */
export function fillDays(queue: readonly Queued[], days: readonly DayKey[], preset: readonly Queued[] = []): Map<DayKey, Queued[]> {
	const out = new Map<DayKey, Queued[]>(days.map((d) => [d, []]));
	if (days.length === 0) return out;
	out.get(days[0]!)!.push(...preset);
	const total = [...preset, ...queue].reduce((n, q) => n + q.minutes, 0) || 1;
	let acc = preset.reduce((n, q) => n + q.minutes, 0);
	for (const item of queue) {
		const index = Math.min(days.length - 1, Math.floor((acc / total) * days.length));
		out.get(days[index]!)!.push(item);
		acc += item.minutes;
	}
	return out;
}

/** The first date at which the work left fits about `perDay` minutes a study day. */
export function suggestDate(from: DayKey, minutes: number, studyDays: readonly Weekday[], perDay = SUGGESTED_MINUTES_PER_DAY): DayKey | undefined {
	if (studyDays.length === 0) return undefined;
	let need = Math.max(1, Math.ceil(minutes / perDay));
	for (let d = from, guard = 0; guard < STUDY_PLAN_LIMITS.maxDaysAhead * 2; d = addDays(d, 1), guard++) {
		if (isStudyDay(d, studyDays) && --need === 0) return d;
	}
	return undefined;
}

export interface BuildPlanInput {
	settings: StudyPlanSettings;
	today: DayKey;
	courses: PlanCourseInput[];
	/** Cards due now (null = the Flashcards plugin is off). */
	cardsDue: { due: number; minutes: number } | null;
	weakSpots: WeakSpotInput[];
}

/** The whole plan view from the settings and live progress. */
export function buildStudyPlan({ settings, today, courses, cardsDue, weakSpots }: BuildPlanInput): StudyPlanView {
	const byId = new Map(courses.map((c) => [c.id, c]));
	const chosen = settings.courseIds.map((id) => byId.get(id)).filter((c): c is PlanCourseInput => !!c);
	const todayIsStudyDay = isStudyDay(today, settings.studyDays);

	// Lessons finished today stay on today (the day's share doesn't refill).
	const doneToday: Queued[] = [];
	for (const c of chosen) for (const l of c.lessons) {
		if (l.status === "done" && l.doneDay === today) doneToday.push({ kind: "lesson", courseId: c.id, courseTitle: c.title, lessonId: l.id, title: l.title, minutes: l.estMinutes, done: true });
	}
	const queue = interleave(chosen.map((course) => ({ course, lessons: lessonsLeftOf(course) })));
	const minutesLeft = queue.reduce((n, q) => n + q.minutes, 0);
	const doneTodayMinutes = doneToday.reduce((n, q) => n + q.minutes, 0);

	// The days the work goes on: today's work also counts on a day off when
	// something was done today; a target date already past squeezes the rest
	// onto the next study day.
	const pastDate = settings.targetDate < today;
	const firstDay = todayIsStudyDay || doneToday.length ? today : addDays(today, 1);
	let scheduleDays = pastDate ? [] : studyDaysBetween(firstDay, settings.targetDate, settings.studyDays);
	if (doneToday.length && !scheduleDays.includes(today)) scheduleDays = [today, ...scheduleDays];
	if (scheduleDays.length === 0) {
		const next = studyDaysBetween(firstDay, addDays(firstDay, 6), settings.studyDays)[0];
		scheduleDays = next ? [next] : [];
	}
	const studyDaysLeft = scheduleDays.length;
	const minutesPerDay = studyDaysLeft ? Math.ceil((minutesLeft + doneTodayMinutes) / studyDaysLeft) : 0;
	const filled = fillDays(queue, scheduleDays, scheduleDays[0] === today ? doneToday : []);

	// On track: the share of the plan's study days gone by before today, in
	// minutes of lessons, against the minutes done since the plan started.
	const doneSinceStart = chosen.flatMap((c) => c.lessons).filter((l) => l.status === "done" && l.doneDay && l.doneDay >= settings.startDay).reduce((n, l) => n + l.estMinutes, 0);
	const planTotal = doneSinceStart + minutesLeft;
	const allDays = studyDaysBetween(settings.startDay, settings.targetDate, settings.studyDays);
	const elapsed = allDays.filter((d) => d < today).length;
	const expected = allDays.length ? planTotal * (elapsed / allDays.length) : planTotal;
	const perDayAtStart = allDays.length ? planTotal / allDays.length : planTotal;
	// Doing today's share is on track, not ahead.
	const todayShare = todayIsStudyDay ? Math.min(doneTodayMinutes, perDayAtStart) : 0;
	const daysDelta = perDayAtStart > 0 ? Math.trunc((doneSinceStart - todayShare - expected) / perDayAtStart) : 0;

	let state: PlanState;
	if (queue.length === 0) state = "done";
	else if (pastDate) state = "past_date";
	else if (minutesPerDay > TIGHT_MINUTES_PER_DAY) state = "too_tight";
	else if (daysDelta <= -1) state = "behind";
	else if (daysDelta >= 1) state = "ahead";
	else state = "on_track";
	const suggestedDate = state === "past_date" || state === "too_tight" ? suggestDate(firstDay, minutesLeft, settings.studyDays) : undefined;

	// Weak spots: open ones, oldest first, one a study day from today.
	const open = weakSpots.filter((w) => !w.resolvedAt && (!w.courseId || settings.courseIds.includes(w.courseId)))
		.sort((a, b) => a.foundAt.localeCompare(b.foundAt));
	const view: PlanDay[] = [];
	let spot = 0;
	for (let n = 0; n <= UPCOMING_DAYS; n++) {
		const day = addDays(today, n);
		const studyDay = isStudyDay(day, settings.studyDays) || (n === 0 && doneToday.length > 0);
		const lessons = filled.get(day) ?? [];
		const items: PlanItem[] = [...lessons];
		if (studyDay) {
			for (let k = 0; k < WEAK_SPOTS_PER_DAY && spot < open.length; k++, spot++) {
				const w = open[spot]!;
				items.push({ kind: "weak-spot", id: w.id, title: w.title, ...(w.detail ? { detail: w.detail } : {}), examId: w.examId, ...(w.courseId ? { courseId: w.courseId } : {}), ...(w.lessonIds?.[0] ? { lessonId: w.lessonIds[0] } : {}), minutes: WEAK_SPOT_MINUTES });
			}
		}
		if (cardsDue) {
			if (n === 0 && cardsDue.due > 0) items.push({ kind: "cards", due: cardsDue.due, minutes: cardsDue.minutes });
			else if (n > 0 && studyDay) items.push({ kind: "cards", due: null, minutes: null });
		}
		view.push({ day, studyDay, items, lessonMinutes: lessons.reduce((m, l) => m + l.minutes, 0) });
	}

	let finishDay: DayKey | null = null;
	for (const [day, items] of filled) if (items.some((i) => !i.done)) finishDay = day;

	return {
		settings,
		courses: settings.courseIds.map((id) => {
			const c = byId.get(id);
			return c ? { id, title: c.title, lessonsLeft: lessonsLeftOf(c).length } : { id, title: id, lessonsLeft: 0, missing: true };
		}),
		today,
		todayIsStudyDay,
		studyDaysLeft,
		minutesPerDay,
		lessonsLeft: queue.length,
		minutesLeft,
		state,
		daysDelta,
		...(suggestedDate ? { suggestedDate } : {}),
		finishDay,
		days: view,
		openWeakSpots: open.length,
	};
}

/** Today's first lesson still to do, for the daily reminder. null on a day
 *  off, or when today's lessons are done. */
export function planLessonToday(view: StudyPlanView): Extract<PlanItem, { kind: "lesson" }> | null {
	if (!view.todayIsStudyDay) return null;
	const today = view.days[0];
	return (today?.items.find((i) => i.kind === "lesson" && !i.done) as Extract<PlanItem, { kind: "lesson" }> | undefined) ?? null;
}

/** "On track", "2 days behind", … for the card and the reminder. */
export function planStateLine(view: Pick<StudyPlanView, "state" | "daysDelta" | "minutesPerDay">): string {
	const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
	switch (view.state) {
		case "done": return "Every lesson is done";
		case "past_date": return "The date has passed";
		case "too_tight": return `Needs about ${view.minutesPerDay} min a study day`;
		case "behind": return `About ${days(-view.daysDelta)} behind`;
		case "ahead": return `About ${days(view.daysDelta)} ahead`;
		case "on_track": return "On track";
	}
}
