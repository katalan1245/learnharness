/**
 * Study groups, the account's side (docs/study-together.md). The accounts
 * front door keeps the groups; it asks the member's OWN process for the few
 * things only that process can read or write:
 *
 *   POST /api/internal/groups/course-package { courseId }        → { package }
 *   POST /api/internal/groups/import-course  { package }         → { courseId }
 *   POST /api/internal/groups/snapshot       { courseId, examIds } → progress, study time, exam scores
 *   POST /api/internal/groups/export-exam    { examId, courseId } → { status, title, minutes, questions? }
 *   POST /api/internal/groups/import-exam    { courseId, title, minutes, questions, group } → { examId }
 *
 * The front door never forwards /api/internal from outside, so only it
 * reaches these. Everything that arrives is checked again here, and
 * everything that leaves is checked again there.
 */
import { PATHS } from "../../config.ts";
import { courseLessons } from "../core/contracts/course.ts";
import { GROUP_LIMITS } from "../core/contracts/group.ts";
import { EXAM_MINUTES, parseExamQuestions, type Exam } from "../core/contracts/exam.ts";
import { checkSharePackage, courseSharePackage } from "../core/contracts/share.ts";
import { dayKeyIn, secondsBetween, streaks, weekStartOf, validTimeZone } from "../core/study-time.ts";
import { isCourseId, listCourses, readCourse } from "../store/courses.ts";
import { newExamId, writeExam } from "../store/exams.ts";
import { readStudyTime } from "../store/study-time.ts";
import { examNow } from "./exams.ts";
import { importSharePackage, type ShareOptions } from "./share.ts";

export interface BridgeOptions extends ShareOptions {
	now?: () => number;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const root = (o: BridgeOptions) => o.dataRoot ?? PATHS.data;
const isExamIdLike = (v: unknown): v is string => typeof v === "string" && /^exam_[a-z0-9_]+$/.test(v) && v.length <= 64;

export async function handleGroupBridge(action: string, request: Request, o: BridgeOptions = {}): Promise<Response> {
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body || typeof body !== "object") return json({ error: "Bad request." }, 400);
	try {
		switch (action) {
			case "course-package": return coursePackage(body, o);
			case "import-course": return await importCourse(body, o);
			case "snapshot": return snapshot(body, o);
			case "export-exam": return exportExam(body, o);
			case "import-exam": return importExam(body, o);
			default: return json({ error: "Not found." }, 404);
		}
	} catch (error) {
		console.error("[groups]", error);
		return json({ error: error instanceof Error ? error.message : "Something went wrong." }, 500);
	}
}

function coursePackage(body: Record<string, unknown>, o: BridgeOptions): Response {
	const course = isCourseId(body.courseId) ? readCourse(body.courseId, root(o)) : null;
	if (!course) return json({ error: "That course doesn't exist." }, 404);
	const pkg = courseSharePackage(course, (o.env ?? process.env).LH_ACCOUNT_NAME);
	if (!pkg) return json({ error: "This course has no plan yet. Finish planning it first." }, 409);
	return json({ package: pkg });
}

async function importCourse(body: Record<string, unknown>, o: BridgeOptions): Promise<Response> {
	const checked = checkSharePackage(body.package);
	if (!checked.ok || checked.pkg.kind !== "course") return json({ error: checked.ok ? "That isn't a course." : checked.error }, 400);
	const result = await importSharePackage(checked.pkg, o);
	if (result.kind !== "course") return json({ error: "That isn't a course." }, 400);
	return json({ courseId: result.courseId });
}

function snapshot(body: Record<string, unknown>, o: BridgeOptions): Response {
	const now = (o.now ?? Date.now)();
	const course = isCourseId(body.courseId) ? readCourse(body.courseId, root(o)) : null;
	const summary = course ? listCourses(root(o)).find((c) => c.id === course.id) : undefined;
	const study = readStudyTime(root(o));
	const today = dayKeyIn(now, validTimeZone(study.timeZone));
	const studied = Object.keys(study.days).filter((d) => d <= today).sort();
	const exams: Record<string, { status: string; score?: number; at?: string }> = {};
	const ids = Array.isArray(body.examIds) ? body.examIds.filter(isExamIdLike).slice(0, GROUP_LIMITS.exams * 2) : [];
	for (const id of ids) {
		const exam = examNow(id, { dataRoot: root(o), now: o.now });
		if (!exam) continue;
		exams[id] = { status: exam.status, ...(exam.result ? { score: exam.result.score, at: exam.result.gradedAt } : {}) };
	}
	return json({
		hasCourse: !!course?.plan,
		...(course?.plan ? {
			progress: {
				lessons: courseLessons(course.plan).map((l) => ({ id: l.id, title: l.title, status: l.status, ...(summary?.next?.lessonId === l.id ? { next: true } : {}) })),
				done: summary?.lessonsDone ?? 0,
				total: summary?.lessonsTotal ?? 0,
			},
		} : {}),
		study: {
			weekSeconds: secondsBetween(study.days, weekStartOf(today), today),
			streak: streaks(study.days, today).current,
			...(studied.length ? { lastStudied: studied[studied.length - 1] } : {}),
		},
		exams,
	});
}

function exportExam(body: Record<string, unknown>, o: BridgeOptions): Response {
	const exam = isExamIdLike(body.examId) ? examNow(body.examId, { dataRoot: root(o), now: o.now }) : null;
	if (!exam) return json({ error: "That exam doesn't exist." }, 404);
	if (exam.source.kind !== "course" || exam.source.courseId !== body.courseId) return json({ error: "Post an exam on this group's course." }, 400);
	if (exam.group) return json({ error: "That exam came from a group already." }, 400);
	if (exam.status === "failed") return json({ error: "That exam failed to write. Try it again first." }, 409);
	const ready = exam.status !== "generating" && exam.questions.length > 0;
	return json({ status: exam.status, title: exam.source.title, minutes: exam.minutes, ...(ready ? { questions: exam.questions } : {}) });
}

function importExam(body: Record<string, unknown>, o: BridgeOptions): Response {
	const course = isCourseId(body.courseId) ? readCourse(body.courseId, root(o)) : null;
	if (!course?.plan) return json({ error: "Your copy of the course is gone. Copy it again from the group first.", code: "no-course" }, 409);
	const questions = parseExamQuestions(JSON.stringify({ questions: body.questions }), courseLessons(course.plan).map((l) => l.id));
	if (!questions.length) return json({ error: "The exam has no questions." }, 400);
	const minutes = (EXAM_MINUTES as readonly unknown[]).includes(body.minutes) ? body.minutes as number : 20;
	const g = (body.group ?? {}) as Record<string, unknown>;
	const text = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";
	if (!text(g.groupId, 40) || !text(g.examId, 40)) return json({ error: "Bad request." }, 400);
	const title = text(body.title, 300) || course.title;
	const at = new Date((o.now ?? Date.now)()).toISOString();
	const exam: Exam = writeExam({
		id: newExamId(), createdAt: at, updatedAt: at,
		source: { kind: "course", courseId: course.id, title },
		questionCount: questions.length, minutes, status: "ready", questions, answers: {},
		group: { groupId: text(g.groupId, 40), groupName: text(g.groupName, GROUP_LIMITS.name), by: text(g.by, 80), examId: text(g.examId, 40) },
	}, root(o));
	return json({ examId: exam.id }, 201);
}
