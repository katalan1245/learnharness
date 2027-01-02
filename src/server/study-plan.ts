/**
 * The study plan on the server (docs/study-plan.md): the learner's saved
 * choices plus live progress (courses, cards due, open exam weak spots) in,
 * the schedule out, and the HTTP handlers behind /api/study-plan.
 *
 * The schedule rules are pure in src/core/study-plan.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { courseLessons, type Course } from "../core/contracts/course.ts";
import {
	buildStudyPlan,
	checkStudyPlanInput,
	type PlanCourseInput,
	type StudyPlanView,
	type WeakSpotInput,
} from "../core/study-plan.ts";
import { dayKeyIn, reviewMinutes, validTimeZone } from "../core/study-time.ts";
import { emit } from "../core/events.ts";
import { listCourses, readCourse } from "../store/courses.ts";
import { deleteStudyPlan, readStudyPlan, writeStudyPlan } from "../store/study-plan.ts";
import { readStudyTime } from "../store/study-time.ts";
import { flashcardsDue, readFlashcardsRecord } from "./flashcard-stats.ts";
import { graphView } from "./graph.ts";

function json(body: object, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Courses a plan can use: ones with a written plan. */
const PLANNABLE = new Set(["review", "active", "finished"]);

/**
 * Open and resolved weak spots from exam mode: <data>/exams/weak-spots.json,
 * { version: 1, spots: WeakSpot[] } (agreed with the exam-mode work). A
 * missing or unreadable file means none. Read directly so this works with or
 * without exam mode; once both are in, this can call its listWeakSpots.
 */
export function readWeakSpots(dataRoot: string = PATHS.data): WeakSpotInput[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dataRoot, "exams", "weak-spots.json"), "utf8")) as { spots?: unknown } | unknown[];
		const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.spots) ? parsed.spots : [];
		const out: WeakSpotInput[] = [];
		for (const w of list as Array<Partial<WeakSpotInput>>) {
			if (!w || typeof w.id !== "string" || typeof w.title !== "string" || typeof w.examId !== "string" || typeof w.foundAt !== "string") continue;
			out.push({
				id: w.id, title: w.title.slice(0, 200), examId: w.examId, foundAt: w.foundAt,
				...(typeof w.detail === "string" ? { detail: w.detail.slice(0, 500) } : {}),
				...(typeof w.courseId === "string" ? { courseId: w.courseId } : {}),
				...(Array.isArray(w.lessonIds) ? { lessonIds: w.lessonIds.filter((l): l is string => typeof l === "string") } : {}),
				...(typeof w.resolvedAt === "string" ? { resolvedAt: w.resolvedAt } : {}),
			});
		}
		return out;
	} catch {
		return [];
	}
}

/** A stored course as the planner sees it (done days in the learner's zone). */
export function planCourseInput(course: Course, timeZone: string | null): PlanCourseInput {
	return {
		id: course.id,
		title: course.title,
		status: course.status,
		lessons: courseLessons(course.plan).map((l) => {
			const at = l.doneAt ? Date.parse(l.doneAt) : NaN;
			return {
				id: l.id, title: l.title, kind: l.kind, estMinutes: l.estMinutes, status: l.status,
				...(l.status === "done" && Number.isFinite(at) ? { doneDay: dayKeyIn(at, timeZone) } : {}),
			};
		}),
	};
}

export interface StudyPlanOptions {
	now?: number;
	timeZone?: string | null;
	dataRoot?: string;
	/** Cards due now; left out = read them here (null = Flashcards off). */
	cardsDue?: { due: number; minutes: number } | null;
	flashcardsEnabled?: boolean;
}

function zoneOf(options: StudyPlanOptions): string | null {
	return validTimeZone(options.timeZone) ?? readStudyTime(options.dataRoot).timeZone ?? null;
}

function cardsDueNow(now: number, dataRoot: string | undefined, enabled: boolean): { due: number; minutes: number } | null {
	if (!enabled) return null;
	const record = readFlashcardsRecord(dataRoot);
	if (!record) return null;
	let live = new Set<string>();
	try { live = new Set(graphView().propositions.map((p) => p.id)); } catch { /* no graph: local cards only */ }
	const due = flashcardsDue(record, live, now);
	return { due, minutes: reviewMinutes(due) };
}

/** The plan view, or null when no plan is set. */
export function studyPlanView(options: StudyPlanOptions = {}): StudyPlanView | null {
	const settings = readStudyPlan(options.dataRoot);
	if (!settings) return null;
	const now = options.now ?? Date.now();
	const timeZone = zoneOf(options);
	const courses: PlanCourseInput[] = [];
	for (const id of settings.courseIds) {
		const course = readCourse(id, options.dataRoot);
		if (course?.plan) courses.push(planCourseInput(course, timeZone));
	}
	const cardsDue = options.cardsDue !== undefined ? options.cardsDue : cardsDueNow(now, options.dataRoot, options.flashcardsEnabled !== false);
	return buildStudyPlan({ settings, today: dayKeyIn(now, timeZone), courses, cardsDue, weakSpots: readWeakSpots(options.dataRoot) });
}

/** The courses a plan can be made from, for the setup form. */
export function plannableCourses(dataRoot?: string): Array<{ id: string; title: string; status: string; lessonsLeft: number; deadline?: string }> {
	const out = [];
	for (const summary of listCourses(dataRoot)) {
		if (!PLANNABLE.has(summary.status) || summary.lessonsTotal === 0) continue;
		const deadline = readCourse(summary.id, dataRoot)?.intake?.deadline;
		out.push({
			id: summary.id, title: summary.title, status: summary.status, lessonsLeft: summary.lessonsTotal - summary.lessonsDone,
			...(typeof deadline === "string" && /^\d{4}-\d{2}-\d{2}/.test(deadline) ? { deadline: deadline.slice(0, 10) } : {}),
		});
	}
	return out;
}

/** Save the learner's choices (a change restarts the on-track line today). */
export function saveStudyPlan(input: Record<string, unknown>, options: { now?: number; timeZone?: string | null; dataRoot?: string } = {}):
	{ ok: true } | { ok: false; problems: string[] } {
	const now = options.now ?? Date.now();
	const today = dayKeyIn(now, zoneOf(options));
	const known = new Set(plannableCourses(options.dataRoot).map((c) => c.id));
	const checked = checkStudyPlanInput(input, today, known);
	if (!checked.ok) return checked;
	const prior = readStudyPlan(options.dataRoot);
	const stamp = new Date(now).toISOString();
	writeStudyPlan({ version: 1, ...checked.value, startDay: today, createdAt: prior?.createdAt ?? stamp, updatedAt: stamp }, options.dataRoot);
	// The Progress views refetch on course changes; a plan change is one too.
	for (const courseId of checked.value.courseIds) emit("courses-changed", { courseId });
	return { ok: true };
}

// ─── HTTP ───────────────────────────────────────────────────────────────────

async function flashcardsOn(): Promise<boolean> {
	const { flashcardsPluginEnabled } = await import("./progress.ts");
	return flashcardsPluginEnabled();
}

/** GET /api/study-plan?tz=… → { plan, courses } (courses = what a plan can use). */
export async function handleStudyPlanGet(request: Request): Promise<Response> {
	const tz = new URL(request.url).searchParams.get("tz");
	return json({ plan: studyPlanView({ timeZone: tz, flashcardsEnabled: await flashcardsOn() }), courses: plannableCourses() });
}

/** PUT /api/study-plan — { goal, courseIds, targetDate, studyDays, timeZone }. */
export async function handleStudyPlanPut(request: Request): Promise<Response> {
	const body = await request.json().catch(() => null) as Record<string, unknown> | null;
	if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Invalid body." }, 400);
	const result = saveStudyPlan(body, { timeZone: validTimeZone(body.timeZone) });
	if (!result.ok) return json({ error: result.problems.join(" "), problems: result.problems }, 400);
	return json({ plan: studyPlanView({ timeZone: validTimeZone(body.timeZone), flashcardsEnabled: await flashcardsOn() }) });
}

/** DELETE /api/study-plan — remove the plan (courses and progress stay). */
export async function handleStudyPlanDelete(): Promise<Response> {
	const prior = readStudyPlan();
	deleteStudyPlan();
	for (const courseId of prior?.courseIds ?? []) emit("courses-changed", { courseId });
	return json({ ok: true });
}
