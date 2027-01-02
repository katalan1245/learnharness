/**
 * The Progress dashboard on the server (docs/archive/night-plan.md, group C):
 * study-time heartbeats in, the Progress payload out, plus the two reads
 * the reminders use (studiedToday, weeklySummary).
 *
 * Everything is a read over existing records: study time (src/store/
 * study-time.ts), courses (src/store/courses.ts), the knowledge graph
 * (src/server/graph.ts) and the Flashcards plugin's record
 * (src/server/flashcard-stats.ts). Nothing here writes a store except the
 * heartbeat.
 */
import { courseLessons, type Course } from "../core/contracts/course.ts";
import { sourceFileLabel } from "../core/source-label.ts";
import {
	calendarWeeks,
	dayKeyIn,
	isStreakDay,
	reviewMinutes,
	secondsBetween,
	streaks,
	validTimeZone,
	weekStartOf,
	type DayKey,
	type ProgressCourse,
	type ProgressPayload,
	type ProgressTopic,
	type WeeklySummary,
} from "../core/study-time.ts";
import { listCourses, readCourse } from "../store/courses.ts";
import { addStudyTime, readStudyTime } from "../store/study-time.ts";
import { flashcardReviewsByDay, flashcardsDue, readFlashcardsRecord } from "./flashcard-stats.ts";
import { graphView } from "./graph.ts";
import { studyPlanView } from "./study-plan.ts";

const TOP_TOPICS = 5;

function json(body: object, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export interface ProgressOptions {
	now?: number;
	/** Overrides the stored time zone (the asking device's). */
	timeZone?: string | null;
	dataRoot?: string;
	/** Whether the Flashcards plugin is on; false leaves cards out. */
	flashcardsEnabled?: boolean;
}

/** The learner's zone: the asking device's, else the last one a device reported, else the server's. */
function zoneOf(options: ProgressOptions, stored: string | undefined): string | null {
	return validTimeZone(options.timeZone) ?? stored ?? null;
}

/** Lessons finished from `from` through `to` (learner days), per course. */
function lessonsDoneBetween(course: Course, from: DayKey, to: DayKey, timeZone: string | null): number {
	let n = 0;
	for (const lesson of courseLessons(course.plan)) {
		if (lesson.status !== "done" || !lesson.doneAt) continue;
		const at = Date.parse(lesson.doneAt);
		if (!Number.isFinite(at)) continue;
		const day = dayKeyIn(at, timeZone);
		if (day >= from && day <= to) n++;
	}
	return n;
}

/** The knowledge-graph topics (birth sessions: the regions the graph
 *  draws, named after their session or notes file) that gained the most
 *  propositions from `from` through `to`. */
export function topicsGrown(from: DayKey, to: DayKey, timeZone: string | null): ProgressTopic[] {
	let snapshot;
	try { snapshot = graphView(); } catch { return []; }
	const added = new Map<string, number>();
	for (const node of snapshot.propositions) {
		const at = Date.parse(node.createdAt);
		if (!Number.isFinite(at)) continue;
		const day = dayKeyIn(at, timeZone);
		if (day < from || day > to) continue;
		const birth = node.provenance[0]?.chatId;
		if (!birth) continue;
		added.set(birth, (added.get(birth) ?? 0) + 1);
	}
	const topics: ProgressTopic[] = [];
	for (const [id, count] of added) {
		const file = snapshot.fileSources[id];
		const label = snapshot.sessions[id] ?? (file === undefined ? null : sourceFileLabel(file));
		if (label) topics.push({ id, label, added: count });
	}
	return topics.sort((a, b) => b.added - a.added || a.label.localeCompare(b.label)).slice(0, TOP_TOPICS);
}

/** The whole Progress page. */
export function progressPayload(options: ProgressOptions = {}): ProgressPayload {
	const now = options.now ?? Date.now();
	const study = readStudyTime(options.dataRoot);
	const timeZone = zoneOf(options, study.timeZone);
	const today = dayKeyIn(now, timeZone);
	const weekStart = weekStartOf(today);
	const streak = streaks(study.days, today);

	const flashRecord = options.flashcardsEnabled === false ? null : readFlashcardsRecord(options.dataRoot);
	let flashcards: ProgressPayload["flashcards"] = null;
	if (flashRecord) {
		let live = new Set<string>();
		try { live = new Set(graphView().propositions.map((p) => p.id)); } catch { /* no graph: local cards only */ }
		const due = flashcardsDue(flashRecord, live, now);
		const byDay = flashcardReviewsByDay(flashRecord, timeZone, weekStart);
		flashcards = {
			due,
			dueMinutes: reviewMinutes(due),
			reviewedToday: byDay[today] ?? 0,
			reviewedThisWeek: Object.entries(byDay).reduce((n, [d, c]) => (d <= today ? n + c : n), 0),
		};
	}

	const courses: ProgressCourse[] = [];
	for (const summary of listCourses(options.dataRoot)) {
		if (summary.lessonsTotal === 0) continue;
		const course = readCourse(summary.id, options.dataRoot);
		if (!course) continue;
		courses.push({
			id: summary.id,
			title: summary.title,
			status: summary.status,
			lessonsDone: summary.lessonsDone,
			lessonsTotal: summary.lessonsTotal,
			doneThisWeek: lessonsDoneBetween(course, weekStart, today, timeZone),
			...(summary.next ? { next: summary.next } : {}),
		});
	}
	const lessonsFinishedThisWeek = courses.reduce((n, c) => n + c.doneThisWeek, 0);
	const topics = topicsGrown(weekStart, today, timeZone);
	const weekSeconds = secondsBetween(study.days, weekStart, today);
	const week: WeeklySummary = {
		weekStart,
		weekEnd: today,
		seconds: weekSeconds,
		streak: streak.current,
		lessonsFinished: lessonsFinishedThisWeek,
		cardsReviewed: flashcards?.reviewedThisWeek ?? 0,
		topics,
	};
	return {
		today,
		timeZone,
		todaySeconds: study.days[today] ?? 0,
		weekSeconds,
		streak,
		calendar: calendarWeeks(study.days, today),
		flashcards,
		courses,
		lessonsFinishedThisWeek,
		topics,
		week,
		studyPlan: studyPlanView({ now, timeZone, dataRoot: options.dataRoot, cardsDue: flashcards ? { due: flashcards.due, minutes: flashcards.dueMinutes } : null }),
	};
}

// ─── For the reminders (group B) ─────────────────────────────────────────────

/** The learner's calendar day at `now` in `timeZone` (or the stored zone). */
export function learnerToday(now = Date.now(), timeZone?: string | null, dataRoot?: string): DayKey {
	return dayKeyIn(now, validTimeZone(timeZone) ?? readStudyTime(dataRoot).timeZone ?? null);
}

/** True when `day` has 10+ minutes of study (today by default). */
export function studiedOn(day: DayKey, dataRoot?: string): boolean {
	return isStreakDay(readStudyTime(dataRoot).days, day);
}

/** Did the learner study today (10+ minutes)? */
export function studiedToday(now = Date.now(), timeZone?: string | null, dataRoot?: string): boolean {
	return studiedOn(learnerToday(now, timeZone, dataRoot), dataRoot);
}

/** The week summary (Monday through today) in the learner's zone. */
export function weeklySummary(options: ProgressOptions = {}): WeeklySummary {
	return progressPayload(options).week;
}

/** Whether the Flashcards plugin is on (its numbers are left out when off). */
export async function flashcardsPluginEnabled(): Promise<boolean> {
	try {
		const { getPluginHost } = await import("./plugins.ts");
		return (await getPluginHost()).list().some((p) => p.id === "flashcards" && p.enabled);
	} catch {
		return false;
	}
}

// ─── HTTP ───────────────────────────────────────────────────────────────────

/** POST /api/progress/heartbeat — { entries: [{ day, seconds }], timeZone }. */
export async function handleStudyHeartbeat(request: Request): Promise<Response> {
	const body = await request.json().catch(() => null) as { entries?: unknown; timeZone?: unknown } | null;
	if (!body || typeof body !== "object") return json({ error: "Invalid body." }, 400);
	const result = addStudyTime(body.entries, body.timeZone);
	if (!result.ok) return json({ error: result.error }, 400);
	return json({ ok: true });
}

/** GET /api/progress?tz=Europe/Paris */
export async function handleProgressGet(request: Request): Promise<Response> {
	const tz = new URL(request.url).searchParams.get("tz");
	return json(progressPayload({ timeZone: tz, flashcardsEnabled: await flashcardsPluginEnabled() }));
}
