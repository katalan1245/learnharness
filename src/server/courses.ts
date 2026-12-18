/**
 * Courses on the server (docs/courses-plan.md): creating a course with its
 * planning chat, opening lesson chats, the course context the lesson
 * agents get, the planner's plan writer, and the HTTP handlers behind
 * /api/courses. Works in local and cloud mode; paper import is cloud-only.
 */
import { findCourseLesson, courseLessons, type ChatCourseLink, type Course, type CoursePlanInput } from "../core/contracts/course.ts";
import { applyCoursePlan, changeCourse, createCourse, isCourseId, listCourses, newCourseId, readCourse, type CourseChange } from "../store/courses.ts";
import { readSettings } from "../store/settings.ts";
import { stores } from "./stores.ts";
import { cloudMode } from "./cloud-auth.ts";
import { importPaperFromUrl } from "./paper-import.ts";

function json(body: object, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** A course chat starts on the strong model, like any new session. */
function createCourseChat(title: string, course: ChatCourseLink) {
	const chat = stores.chatStore.createChat(title, undefined, course);
	const strong = readSettings()?.models?.strong;
	if (strong?.model) {
		stores.chatStore.saveSettings(chat.id, {
			model: { provider: strong.model.provider, id: strong.model.id },
			thinkingLevel: strong.thinkingLevel,
		});
	}
	return chat;
}

/** New course: its planning chat first (the chat carries the course link),
 *  then the course record pointing back at it. */
export function createCourseSession(subject: string): { course: Course; chatId: string } {
	const clean = subject.trim().slice(0, 200);
	const id = newCourseId();
	const chat = createCourseChat(`Course plan: ${clean}`, { courseId: id });
	const course = createCourse(clean, chat.id, undefined, id);
	return { course, chatId: chat.id };
}

export type OpenLesson = { ok: true; chatId: string; created: boolean } | { ok: false; error: string; status: number };

/** The lesson's chat: the existing one, or a new teaching chat linked to
 *  the course (titled after the lesson). */
export function openCourseLesson(courseId: string, lessonId: string): OpenLesson {
	const course = readCourse(courseId);
	if (!course) return { ok: false, error: "Course not found.", status: 404 };
	if (course.status === "planning" || course.status === "review") return { ok: false, error: "Start the course first.", status: 409 };
	const found = findCourseLesson(course.plan, lessonId);
	if (!found) return { ok: false, error: "That lesson is not in the course.", status: 404 };
	if (found.lesson.chatId && stores.chatStore.getChat(found.lesson.chatId)) return { ok: true, chatId: found.lesson.chatId, created: false };
	const chat = createCourseChat(found.lesson.title, { courseId, lessonId });
	const changed = changeCourse(courseId, { action: "lesson-opened", lessonId, chatId: chat.id });
	if (!changed.ok) return { ok: false, error: changed.error, status: 409 };
	return { ok: true, chatId: chat.id, created: true };
}

// ─── Agent context ───────────────────────────────────────────────────────────

const KIND_LABEL: Record<string, string> = {
	teach: "teaching lesson",
	reading: "reading lesson",
	project: "hands-on project",
	checkpoint: "module checkpoint",
	capstone: "final capstone",
};

/** The course context a lesson's prober and teacher get (appended to the
 *  system prompt). Null when the chat is not a course lesson. */
export function courseLessonContext(link: ChatCourseLink | undefined): string | null {
	if (!link?.lessonId) return null;
	const course = readCourse(link.courseId);
	const found = course && findCourseLesson(course.plan, link.lessonId);
	if (!course || !found) return null;
	const { module: courseModule, lesson } = found;
	const byId = new Map(courseLessons(course.plan).map((l) => [l.id, l]));
	const lines = [
		"## This session is a lesson in a course",
		`Course: ${course.title}. The learner's goal: ${course.intake?.goal ?? course.subject}.`,
		...(course.intake?.background ? [`Background (from the course intake): ${course.intake.background}`] : []),
		`Module: ${courseModule.title}: ${courseModule.goal}`,
		`This lesson: "${lesson.title}" (${KIND_LABEL[lesson.kind] ?? lesson.kind}, about ${lesson.estMinutes} min).`,
		`Lesson goal: ${lesson.goal}`,
		...(lesson.exercises ? [`Practice this lesson needs (planner's note): ${lesson.exercises}`] : []),
	];
	const prereqs = lesson.prereqs.map((id) => byId.get(id)).filter((l) => l !== undefined);
	if (prereqs.length) {
		lines.push("", "Prerequisite lessons:");
		for (const p of prereqs) {
			lines.push(`- ${p.title} (${p.status === "done" ? "done" : "not done yet"}): ${p.goal}`);
			if (p.recap) lines.push(`  Recap: ${p.recap}`);
			if (p.gaps) lines.push(`  Gaps noted: ${p.gaps}`);
		}
	}
	if (lesson.resources.length) {
		lines.push("", "Material attached to this lesson:");
		for (const r of lesson.resources) {
			lines.push(`- ${r.type}: ${r.title}${r.why ? ` (${r.why})` : ""}. ${r.path ? `Saved copy: \`${r.path}\`` : r.url}`);
		}
	}
	return lines.join("\n");
}

/** The planner's course: id, and its current state for the plan writer. */
export function plannerCourseOf(link: ChatCourseLink | undefined): Course | null {
	if (!link || link.lessonId) return null;
	return readCourse(link.courseId);
}

/** The plan writer the course_plan tool calls. Saved plans start a
 *  background import of their paper links (cloud mode). */
export function writeCoursePlan(courseId: string, input: CoursePlanInput): { ok: true; summary: string } | { ok: false; problems: string[] } {
	const result = applyCoursePlan(courseId, input);
	if (!result.ok) return { ok: false, problems: result.problems ?? [result.error] };
	const lessons = courseLessons(result.course.plan);
	if (cloudMode()) void importCoursePapers(courseId);
	return {
		ok: true,
		summary: `Saved plan revision ${result.course.plan!.revision}: ${result.course.plan!.modules.length} modules, ${lessons.length} lessons, about ${Math.round(lessons.reduce((s, l) => s + l.estMinutes, 0) / 60)} hours.`,
	};
}

/** The lesson_done tool's check: is this chat a course lesson? */
export function lessonOfChat(link: ChatCourseLink | undefined): { courseId: string; lessonId: string } | null {
	if (!link?.lessonId) return null;
	const course = readCourse(link.courseId);
	return course && findCourseLesson(course.plan, link.lessonId) ? { courseId: link.courseId, lessonId: link.lessonId } : null;
}

const importing = new Set<string>();

/** Download every paper resource that has no saved copy yet. Failures keep
 *  the plain link. One run per course at a time. */
export async function importCoursePapers(courseId: string): Promise<void> {
	if (importing.has(courseId)) return;
	importing.add(courseId);
	try {
		const course = readCourse(courseId);
		for (const lesson of courseLessons(course?.plan)) {
			for (const r of lesson.resources) {
				if (r.type !== "paper" || r.path) continue;
				const result = await importPaperFromUrl(r.url, { title: r.title });
				if (result.ok) changeCourse(courseId, { action: "resource-saved", lessonId: lesson.id, url: r.url, path: result.path });
			}
		}
	} catch (error) {
		console.error(`[course ${courseId}] paper import failed:`, error);
	} finally {
		importing.delete(courseId);
	}
}

// ─── HTTP handlers ───────────────────────────────────────────────────────────

export async function handleCourseList(): Promise<Response> {
	return json({ courses: listCourses() });
}

export async function handleCourseCreate(request: Request): Promise<Response> {
	const body = await request.json().catch(() => null) as { subject?: unknown } | null;
	const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
	if (!subject) return json({ error: "Say what you want to learn." }, 400);
	const { course, chatId } = createCourseSession(subject);
	return json({ course, chatId }, 201);
}

export async function handleCourseGet(id: string): Promise<Response> {
	const course = isCourseId(id) ? readCourse(id) : null;
	return course ? json({ course }) : json({ error: "Course not found." }, 404);
}

export async function handleCourseChange(id: string, request: Request): Promise<Response> {
	if (!isCourseId(id)) return json({ error: "Course not found." }, 404);
	const body = await request.json().catch(() => null) as CourseChange | null;
	// The page may only start, mark done or reopen; the rest are server-internal.
	if (!body || !["start", "lesson-done", "lesson-reopen"].includes(body.action)) return json({ error: "Invalid change." }, 400);
	const result = changeCourse(id, body);
	return result.ok ? json({ course: result.course }) : json({ error: result.error }, 400);
}

export async function handleLessonOpen(id: string, lessonId: string): Promise<Response> {
	const result = openCourseLesson(id, lessonId);
	return result.ok ? json({ chatId: result.chatId, created: result.created }) : json({ error: result.error }, result.status);
}

/** POST /api/papers/import { url } → { path, name } (cloud mode). */
export async function handlePaperImport(request: Request): Promise<Response> {
	if (!cloudMode()) return json({ error: "Not found." }, 404);
	const body = await request.json().catch(() => null) as { url?: unknown } | null;
	if (typeof body?.url !== "string" || !body.url.trim()) return json({ error: "Paste a link to a PDF or an arXiv page." }, 400);
	const result = await importPaperFromUrl(body.url);
	return result.ok ? json({ path: result.path, name: result.name }, 201) : json({ error: result.error }, 400);
}
