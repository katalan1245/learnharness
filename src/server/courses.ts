/**
 * Courses on the server (docs/archive/courses-plan.md): creating a course with its
 * planning chat, opening lesson chats, the course context the lesson
 * agents get, the planner's plan writer, and the HTTP handlers behind
 * /api/courses. Works in local and cloud mode; paper import is cloud-only.
 */
import {
	checkCheckpointResult,
	checkpointFixOps,
	checkpointUnits,
	checkpointUnitTitle,
	courseLessons,
	describePlanOp,
	findCourseLesson,
	lessonCleared,
	type ChatCourseLink,
	type CheckpointResultInput,
	type ConcludedProblem,
	type Course,
	type CourseLesson,
	type CoursePlanInput,
	type PlanOp,
	type PlanProposalSource,
} from "../core/contracts/course.ts";
import { applyCoursePlan, changeCourse, createCourse, isCourseId, LEARNER_COURSE_ACTIONS, listCourses, newCourseId, readCourse, type CourseChange } from "../store/courses.ts";
import { readSettings } from "../store/settings.ts";
import { stores } from "./stores.ts";
import { cloudMode } from "./cloud-auth.ts";
import { importPaperFromUrl } from "./paper-import.ts";

function json(body: object, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** A course chat starts on the strong model, like any new session. */
function createCourseChat(title: string, course: ChatCourseLink, kind?: "practice") {
	const chat = stores.chatStore.createChat(title, kind, course);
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

/** Checkpoints, and a capstone the learner chose to take as an exam, run
 *  as practice chats, one per attempt (round 2). */
export const isExamLesson = (lesson: CourseLesson): boolean =>
	lesson.kind === "checkpoint" || (lesson.kind === "capstone" && lesson.capstoneMode === "exam");

/** A new attempt at a checkpoint or capstone exam: a practice chat over the
 *  current units (all of them, or the retest units after approved fixes). */
export function startCheckpointAttempt(course: Course, lesson: CourseLesson): OpenLesson {
	const units = checkpointUnits(course, lesson.id);
	if (units.length === 0) return { ok: false, error: "This checkpoint has no lessons to check.", status: 409 };
	const retake = (lesson.attempts?.length ?? 0) > 0;
	const title = lesson.kind === "capstone" ? `${lesson.title}: exam${retake ? " (retest)" : ""}` : `${lesson.title}${retake ? " (retest)" : ""}`;
	const chat = createCourseChat(title, { courseId: course.id, lessonId: lesson.id }, "practice");
	const changed = changeCourse(course.id, { action: "checkpoint-started", lessonId: lesson.id, chatId: chat.id, units });
	if (!changed.ok) return { ok: false, error: changed.error, status: 409 };
	return { ok: true, chatId: chat.id, created: true };
}

/** The lesson's chat: the existing one, or a new chat linked to the course
 *  (titled after the lesson). Checkpoints reopen their latest attempt
 *  unless it needs a fresh one (first try, or a retest after fixes). */
export function openCourseLesson(courseId: string, lessonId: string): OpenLesson {
	const course = readCourse(courseId);
	if (!course) return { ok: false, error: "Course not found.", status: 404 };
	if (course.status === "planning" || course.status === "review") return { ok: false, error: "Start the course first.", status: 409 };
	const found = findCourseLesson(course.plan, lessonId);
	if (!found) return { ok: false, error: "That lesson is not in the course.", status: 404 };
	const { lesson } = found;
	if (isExamLesson(lesson)) {
		const last = lesson.attempts?.at(-1);
		const lastOpen = last && stores.chatStore.getChat(last.chatId);
		const needsFresh = !last || !lastOpen || (last.result && !last.result.passed && lesson.status === "todo");
		if (!needsFresh) return { ok: true, chatId: last.chatId, created: false };
		if (lessonCleared(lesson) && lastOpen) return { ok: true, chatId: last!.chatId, created: false };
		return startCheckpointAttempt(course, lesson);
	}
	if (lesson.chatId && stores.chatStore.getChat(lesson.chatId)) return { ok: true, chatId: lesson.chatId, created: false };
	const chat = createCourseChat(lesson.title, { courseId, lessonId });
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

/** The attempt a practice chat belongs to (checkpoints and capstone exams). */
export function checkpointAttemptOf(link: ChatCourseLink | undefined, chatId: string): { course: Course; lesson: CourseLesson; units: string[] } | null {
	if (!link?.lessonId) return null;
	const course = readCourse(link.courseId);
	const lesson = course && findCourseLesson(course.plan, link.lessonId)?.lesson;
	const attempt = lesson?.attempts?.find((a) => a.chatId === chatId);
	return course && lesson && attempt ? { course, lesson, units: attempt.units } : null;
}

/** The checker's context for a checkpoint or capstone exam practice chat. */
export function checkpointContext(link: ChatCourseLink | undefined, chatId: string): string | null {
	const found = checkpointAttemptOf(link, chatId);
	if (!found) return null;
	const { course, lesson, units } = found;
	const exam = lesson.kind === "capstone";
	const done = lesson.attempts?.find((a) => a.chatId === chatId)?.result;
	const lines = [
		exam ? "## This session is the course's final exam" : "## This session is a module checkpoint",
		`Course: ${course.title}. The learner's goal: ${course.intake?.goal ?? course.subject}.`,
		...(course.intake?.background ? [`Background: ${course.intake.background}`] : []),
		`Checkpoint: "${lesson.title}". ${lesson.goal}`,
		...((lesson.attempts?.length ?? 0) > 1 ? ["This is a retest after fix lessons: check only the units below, with new problems."] : []),
		"",
		`Units to check (${units.length}):`,
	];
	for (const id of units) {
		const l = findCourseLesson(course.plan, id)?.lesson;
		const m = course.plan?.modules.find((x) => x.id === id);
		if (l) {
			lines.push(`- \`${id}\`: ${l.title}. Goal: ${l.goal}`);
			if (l.recap) lines.push(`  Recap: ${l.recap}`);
			if (l.gaps) lines.push(`  Gaps noted: ${l.gaps}`);
		} else if (m) {
			lines.push(`- \`${id}\`: module "${m.title}". Goal: ${m.goal}. Lessons: ${m.lessons.filter((x) => x.status !== "skipped").map((x) => x.title).join("; ")}`);
		}
	}
	if (done) lines.push("", `The result is already recorded (${done.passed ? "passed" : "missed"}). Answer questions about it; don't pose new checkpoint problems.`);
	return lines.join("\n");
}

/** The checkpoint_result recorder: checks the pass rule against the chat's
 *  concluded problems, saves the result, and on a miss files the fix
 *  proposal. */
export function recordCheckpointResult(link: ChatCourseLink | undefined, chatId: string, input: CheckpointResultInput, concluded: readonly ConcludedProblem[]): { ok: true; summary: string } | { ok: false; problems: string[] } {
	const found = checkpointAttemptOf(link, chatId);
	if (!found) return { ok: false, problems: ["This chat is not a checkpoint attempt."] };
	const { course, lesson, units } = found;
	if (lesson.attempts?.find((a) => a.chatId === chatId)?.result) return { ok: false, problems: ["The result for this attempt is already recorded."] };
	const checked = checkCheckpointResult(units, input, concluded);
	if (!checked.ok) return checked;
	const fixOps: PlanOp[] = checked.passed ? [] : checkpointFixOps(course, lesson.id, input.fixLessons ?? []);
	const saved = changeCourse(course.id, { action: "checkpoint-result", lessonId: lesson.id, chatId, passed: checked.passed, units: checked.units, ...(fixOps.length ? { fixOps } : {}) });
	if (!saved.ok) return { ok: false, problems: saved.problems ?? [saved.error] };
	const missed = checked.units.filter((u) => !u.shown).map((u) => checkpointUnitTitle(course, u.unitId));
	return {
		ok: true,
		summary: checked.passed
			? "Recorded: passed. The learner sees the result card with Next lesson. Close with a short word on what they showed."
			: `Recorded: missed on ${missed.join(", ")}. The learner sees the card with the fix lessons (Add fix lessons and retest, or Move on anyway). Close with a short, encouraging word on what to work on.`,
	};
}

/** propose_plan_change for a course chat (lesson teacher or planner). */
export function proposePlanChange(link: ChatCourseLink, chatId: string, source: PlanProposalSource, reason: string, ops: PlanOp[]): { ok: true; summary: string } | { ok: false; problems: string[] } {
	const result = changeCourse(link.courseId, { action: "proposal-add", source, reason, ops, chatId, ...(link.lessonId ? { lessonId: link.lessonId } : {}) });
	if (!result.ok) return { ok: false, problems: result.problems ?? [result.error] };
	const lines = ops.map((op) => describePlanOp(result.course, op));
	return { ok: true, summary: `Proposed (the learner decides on the card or the course page): ${lines.join("; ")}.` };
}

/** capstone_choice: records the mode; an exam gets its practice chat now. */
export function chooseCapstoneMode(link: ChatCourseLink | undefined, mode: "project" | "exam"): { ok: true; summary: string } | { ok: false; problems: string[] } {
	if (!link?.lessonId) return { ok: false, problems: ["This chat is not a course lesson."] };
	const result = changeCourse(link.courseId, { action: "capstone-mode", lessonId: link.lessonId, mode });
	if (!result.ok) return { ok: false, problems: [result.error] };
	if (mode === "project") return { ok: true, summary: "Recorded: project. Set the build task now, with clear acceptance criteria covering the course, then review what the learner sends. Call lesson_done when the criteria are met." };
	const lesson = findCourseLesson(result.course.plan, link.lessonId)?.lesson;
	if (!lesson) return { ok: false, problems: ["The capstone lesson is missing."] };
	const started = startCheckpointAttempt(result.course, lesson);
	if (!started.ok) return { ok: false, problems: [started.error] };
	return { ok: true, summary: "Recorded: exam. The exam session is ready; the learner sees a card to start it. Wish them luck in one line and don't pose problems here." };
}

/** The planner's course: id, and its current state for the plan writer. */
export function plannerCourseOf(link: ChatCourseLink | undefined): Course | null {
	if (!link || link.lessonId) return null;
	return readCourse(link.courseId);
}

/** The plan writer the course_plan tool calls. Saved plans start a
 *  background import of their paper links (cloud mode). */
export function writeCoursePlan(courseId: string, input: CoursePlanInput): { ok: true; summary: string } | { ok: false; problems: string[] } {
	const current = readCourse(courseId);
	if (current && (current.status === "active" || current.status === "finished")) {
		return { ok: false, problems: ["The course has started, so the plan can't be replaced. Propose the change with propose_plan_change; the learner applies it."] };
	}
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
	// The page sends only the learner's own actions; the rest are server-internal.
	if (!body || !LEARNER_COURSE_ACTIONS.includes(body.action)) return json({ error: "Invalid change." }, 400);
	const result = changeCourse(id, body);
	return result.ok ? json({ course: result.course }) : json({ error: result.error, ...(result.problems ? { problems: result.problems } : {}) }, 400);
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
