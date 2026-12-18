/**
 * The course store (docs/courses-plan.md): one JSON file per course under
 * <data>/courses/, written atomically. Every change announces
 * "courses-changed" so open course screens on the phone and PC refetch.
 *
 * Plan validation and lesson logic are pure (src/core/contracts/course.ts);
 * this file only reads, applies and writes.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { emit } from "../core/events.ts";
import {
	coursePlanProblems,
	findCourseLesson,
	planFromInput,
	summarizeCourse,
	type Course,
	type CoursePlanInput,
	type CourseSummary,
} from "../core/contracts/course.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

const ID_RE = /^course_[a-z0-9_]+$/;
const MAX_RECAP = 4000;

export function coursesDir(dataRoot: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataRoot, "courses");
}

export function isCourseId(id: unknown): id is string {
	return typeof id === "string" && ID_RE.test(id) && id.length <= 64;
}

function courseFile(id: string, dataRoot: string): string {
	if (!isCourseId(id)) throw new Error(`Invalid course id: ${id}`);
	return path.join(/* turbopackIgnore: true */ coursesDir(dataRoot), `${id}.json`);
}

export function newCourseId(): string {
	return `course_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
}

export function readCourse(id: string, dataRoot: string = PATHS.data): Course | null {
	if (!isCourseId(id)) return null;
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ courseFile(id, dataRoot), "utf-8")) as Course;
		return parsed && parsed.id === id ? parsed : null;
	} catch {
		return null;
	}
}

export function writeCourse(course: Course, dataRoot: string = PATHS.data): Course {
	fs.mkdirSync(/* turbopackIgnore: true */ coursesDir(dataRoot), { recursive: true });
	const saved = { ...course, updatedAt: new Date().toISOString() };
	writeFileAtomicSync(courseFile(course.id, dataRoot), JSON.stringify(saved, null, "\t"));
	emit("courses-changed", { courseId: course.id });
	return saved;
}

export function listCourses(dataRoot: string = PATHS.data): CourseSummary[] {
	let files: string[] = [];
	try { files = fs.readdirSync(/* turbopackIgnore: true */ coursesDir(dataRoot)); } catch { return []; }
	return files
		.filter((f) => f.endsWith(".json"))
		.map((f) => readCourse(f.slice(0, -5), dataRoot))
		.filter((c): c is Course => c !== null)
		.map(summarizeCourse)
		.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** A new course in planning, linked to its (already created) planning chat. */
export function createCourse(subject: string, planningChatId: string, dataRoot: string = PATHS.data, id = newCourseId()): Course {
	const now = new Date().toISOString();
	const clean = subject.trim().slice(0, 200) || "Untitled course";
	return writeCourse({ id, title: clean, subject: clean, createdAt: now, updatedAt: now, status: "planning", planningChatId }, dataRoot);
}

export type CourseResult = { ok: true; course: Course } | { ok: false; error: string; problems?: string[] };

/** The planner's course_plan: validate, then write (keeping lesson progress
 *  by id). A first plan moves the course to review; later revisions keep
 *  the status. */
export function applyCoursePlan(id: string, input: CoursePlanInput, dataRoot: string = PATHS.data): CourseResult {
	const course = readCourse(id, dataRoot);
	if (!course) return { ok: false, error: "Course not found." };
	const problems = coursePlanProblems(input);
	if (problems.length) return { ok: false, error: "The plan was not saved.", problems };
	const plan = planFromInput(input, course.plan);
	return {
		ok: true,
		course: writeCourse({
			...course,
			title: input.title.trim(),
			intake: {
				goal: input.intake.goal.trim(),
				background: input.intake.background.trim(),
				...(input.intake.hoursPerWeek ? { hoursPerWeek: input.intake.hoursPerWeek } : {}),
				...(input.intake.deadline ? { deadline: input.intake.deadline } : {}),
			},
			plan,
			status: course.status === "planning" ? "review" : course.status,
		}, dataRoot),
	};
}

export type CourseChange =
	| { action: "start" }
	| { action: "lesson-done"; lessonId: string; recap?: string; gaps?: string }
	| { action: "lesson-reopen"; lessonId: string }
	| { action: "lesson-opened"; lessonId: string; chatId: string }
	| { action: "resource-saved"; lessonId: string; url: string; path: string };

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_RECAP) : undefined);

/** Apply one change. Errors are plain sentences (shown to the learner or
 *  returned to the teacher). */
export function changeCourse(id: string, change: CourseChange, dataRoot: string = PATHS.data): CourseResult {
	const course = readCourse(id, dataRoot);
	if (!course) return { ok: false, error: "Course not found." };
	if (!change || typeof change !== "object") return { ok: false, error: "Invalid change." };
	if (change.action === "start") {
		if (!course.plan) return { ok: false, error: "The course has no plan yet." };
		if (course.status !== "review") return { ok: true, course };
		return { ok: true, course: writeCourse({ ...course, status: "active", startedAt: new Date().toISOString() }, dataRoot) };
	}
	const found = typeof change.lessonId === "string" ? findCourseLesson(course.plan, change.lessonId) : null;
	if (!found) return { ok: false, error: "That lesson is not in the course." };
	const { lesson } = found;
	switch (change.action) {
		case "lesson-done": {
			lesson.status = "done";
			lesson.doneAt = new Date().toISOString();
			const recap = text(change.recap), gaps = text(change.gaps);
			if (recap) lesson.recap = recap;
			if (gaps) lesson.gaps = gaps; else if (recap) delete lesson.gaps;
			break;
		}
		case "lesson-reopen":
			lesson.status = lesson.chatId ? "in_progress" : "todo";
			delete lesson.doneAt;
			break;
		case "lesson-opened":
			if (typeof change.chatId !== "string" || !change.chatId) return { ok: false, error: "Invalid chat." };
			lesson.chatId = change.chatId;
			if (lesson.status === "todo") lesson.status = "in_progress";
			break;
		case "resource-saved": {
			const r = lesson.resources.find((x) => x.url === change.url);
			if (!r) return { ok: false, error: "That resource is not on the lesson." };
			r.path = change.path;
			break;
		}
		default:
			return { ok: false, error: "Unknown change." };
	}
	const allDone = (course.plan?.modules ?? []).every((m) => m.lessons.every((l) => l.status === "done"));
	const status = course.status === "active" && allDone ? "finished" : course.status === "finished" && !allDone ? "active" : course.status;
	return { ok: true, course: writeCourse({ ...course, status }, dataRoot) };
}
