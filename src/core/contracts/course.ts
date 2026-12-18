/**
 * COURSES (docs/courses-plan.md): a long, structured way to learn a big
 * subject. A planner chat interviews the learner, probes, researches and
 * writes the plan (modules → lessons with prerequisites); the course then
 * runs the lessons, each one an ordinary teaching chat linked back here.
 *
 * Pure types + plan logic: browser-safe (the course page derives lesson
 * states with the same functions the server uses).
 */

export type CourseStatus = "planning" | "review" | "active" | "finished";
export type CourseLessonKind = "teach" | "reading" | "project" | "checkpoint" | "capstone";
export type CourseLessonStatus = "todo" | "in_progress" | "done";
export type CourseResourceType = "paper" | "video" | "link";

export interface CourseResource {
	type: CourseResourceType;
	title: string;
	url: string;
	/** Why this resource, for this lesson (one line). */
	why?: string;
	/** Saved copy in uploads (papers imported from a PDF link). */
	path?: string;
}

export interface CourseLesson {
	id: string;
	title: string;
	goal: string;
	kind: CourseLessonKind;
	prereqs: string[];
	estMinutes: number;
	/** The planner's note on what practice this lesson needs, if any. */
	exercises?: string;
	resources: CourseResource[];
	/** The lesson's chat, once opened. */
	chatId?: string;
	status: CourseLessonStatus;
	/** From the confirmed done card. */
	recap?: string;
	gaps?: string;
	doneAt?: string;
}

export interface CourseModule {
	id: string;
	title: string;
	goal: string;
	lessons: CourseLesson[];
}

export interface CoursePlan {
	summary: string;
	modules: CourseModule[];
	revision: number;
}

export interface CourseIntake {
	goal: string;
	background: string;
	/** Optional time budget (pace is optional — owner, 2026-12-18). */
	hoursPerWeek?: number;
	deadline?: string;
}

export interface Course {
	id: string;
	title: string;
	subject: string;
	createdAt: string;
	updatedAt: string;
	status: CourseStatus;
	planningChatId: string;
	intake?: CourseIntake;
	plan?: CoursePlan;
	startedAt?: string;
}

/** The link a chat record carries to its course. No lessonId = the
 *  course's planning chat. */
export interface ChatCourseLink {
	courseId: string;
	lessonId?: string;
}

/** List row for the courses screen. */
export interface CourseSummary {
	id: string;
	title: string;
	subject: string;
	status: CourseStatus;
	updatedAt: string;
	lessonsDone: number;
	lessonsTotal: number;
	estMinutesTotal: number;
	next?: { lessonId: string; title: string };
}

/** The planner's input to course_plan: the plan without progress fields.
 *  Lesson status/chat/recap are kept across revisions by lesson id. */
export interface CoursePlanInput {
	title: string;
	summary: string;
	intake: CourseIntake;
	modules: Array<{
		id: string;
		title: string;
		goal: string;
		lessons: Array<{
			id: string;
			title: string;
			goal: string;
			kind: CourseLessonKind;
			prereqs?: string[];
			estMinutes: number;
			exercises?: string;
			resources?: Array<{ type: CourseResourceType; title: string; url: string; why?: string }>;
		}>;
	}>;
}

export const COURSE_LESSON_KINDS: readonly CourseLessonKind[] = ["teach", "reading", "project", "checkpoint", "capstone"];
export const COURSE_LIMITS = Object.freeze({
	modules: 30,
	lessonsPerModule: 30,
	lessonsTotal: 200,
	resourcesPerLesson: 8,
	minMinutes: 5,
	maxMinutes: 600,
	text: 2000,
	idLength: 40,
});

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Every problem with a planned course, in plain sentences the planner can
 *  act on. Empty = valid. */
export function coursePlanProblems(input: CoursePlanInput): string[] {
	const problems: string[] = [];
	const text = (value: unknown, label: string, required = true) => {
		if (typeof value !== "string" || (required && !value.trim())) problems.push(`${label} must be a non-empty string.`);
		else if (value.length > COURSE_LIMITS.text) problems.push(`${label} is longer than ${COURSE_LIMITS.text} characters.`);
	};
	text(input.title, "title");
	text(input.summary, "summary");
	if (!input.intake || typeof input.intake !== "object") problems.push("intake is required.");
	else {
		text(input.intake.goal, "intake.goal");
		text(input.intake.background, "intake.background");
		const h = input.intake.hoursPerWeek;
		if (h !== undefined && (typeof h !== "number" || !(h > 0 && h <= 80))) problems.push("intake.hoursPerWeek must be between 0 and 80, or left out.");
		if (input.intake.deadline !== undefined && (typeof input.intake.deadline !== "string" || Number.isNaN(Date.parse(input.intake.deadline)))) {
			problems.push("intake.deadline must be a date (YYYY-MM-DD), or left out.");
		}
	}
	if (!Array.isArray(input.modules) || input.modules.length === 0) {
		problems.push("modules must have at least one module.");
		return problems;
	}
	if (input.modules.length > COURSE_LIMITS.modules) problems.push(`At most ${COURSE_LIMITS.modules} modules.`);
	const ids = new Set<string>();
	const lessonIds = new Set<string>();
	const order: string[] = [];
	const checkId = (id: unknown, label: string) => {
		if (typeof id !== "string" || !ID_RE.test(id) || id.length > COURSE_LIMITS.idLength) {
			problems.push(`${label} id ${JSON.stringify(id)} must be lowercase letters, digits and dashes (max ${COURSE_LIMITS.idLength}).`);
			return;
		}
		if (ids.has(id)) problems.push(`Duplicate id "${id}".`);
		ids.add(id);
	};
	let total = 0;
	for (const [mi, m] of input.modules.entries()) {
		const ml = `modules[${mi}]`;
		checkId(m?.id, ml);
		text(m?.title, `${ml}.title`);
		text(m?.goal, `${ml}.goal`);
		if (!Array.isArray(m?.lessons) || m.lessons.length === 0) { problems.push(`Module "${m?.id}" has no lessons.`); continue; }
		if (m.lessons.length > COURSE_LIMITS.lessonsPerModule) problems.push(`Module "${m.id}" has more than ${COURSE_LIMITS.lessonsPerModule} lessons.`);
		for (const [li, l] of m.lessons.entries()) {
			total++;
			const ll = `${ml}.lessons[${li}]`;
			checkId(l?.id, ll);
			if (typeof l?.id === "string") { lessonIds.add(l.id); order.push(l.id); }
			text(l?.title, `${ll}.title`);
			text(l?.goal, `${ll}.goal`);
			if (!COURSE_LESSON_KINDS.includes(l?.kind)) problems.push(`${ll}.kind must be one of ${COURSE_LESSON_KINDS.join(", ")}.`);
			if (typeof l?.estMinutes !== "number" || !Number.isInteger(l.estMinutes) || l.estMinutes < COURSE_LIMITS.minMinutes || l.estMinutes > COURSE_LIMITS.maxMinutes) {
				problems.push(`${ll}.estMinutes must be a whole number from ${COURSE_LIMITS.minMinutes} to ${COURSE_LIMITS.maxMinutes}.`);
			}
			if (l?.exercises !== undefined) text(l.exercises, `${ll}.exercises`, false);
			if (l?.prereqs !== undefined && !Array.isArray(l.prereqs)) problems.push(`${ll}.prereqs must be a list of lesson ids.`);
			const res = l?.resources ?? [];
			if (!Array.isArray(res)) problems.push(`${ll}.resources must be a list.`);
			else {
				if (res.length > COURSE_LIMITS.resourcesPerLesson) problems.push(`${ll} has more than ${COURSE_LIMITS.resourcesPerLesson} resources.`);
				for (const [ri, r] of res.entries()) {
					const rl = `${ll}.resources[${ri}]`;
					if (!["paper", "video", "link"].includes(r?.type)) problems.push(`${rl}.type must be paper, video or link.`);
					text(r?.title, `${rl}.title`);
					if (typeof r?.url !== "string" || !/^https?:\/\//i.test(r.url)) problems.push(`${rl}.url must be an http(s) link.`);
					if (r?.why !== undefined) text(r.why, `${rl}.why`, false);
				}
			}
		}
	}
	if (total > COURSE_LIMITS.lessonsTotal) problems.push(`At most ${COURSE_LIMITS.lessonsTotal} lessons in a course.`);
	// Prerequisites: known lessons, earlier in the plan (which also rules out loops).
	const position = new Map(order.map((id, i) => [id, i]));
	for (const m of input.modules) for (const l of m?.lessons ?? []) {
		for (const p of Array.isArray(l?.prereqs) ? l.prereqs : []) {
			if (!lessonIds.has(p)) problems.push(`Lesson "${l.id}" needs "${p}", which is not a lesson in this plan.`);
			else if (p === l.id) problems.push(`Lesson "${l.id}" lists itself as a prerequisite.`);
			else if ((position.get(p) ?? 0) > (position.get(l.id) ?? 0)) problems.push(`Lesson "${l.id}" needs "${p}", which comes later in the plan. Order lessons so prerequisites come first.`);
		}
	}
	return problems;
}

/** Build the stored plan from valid planner input, keeping progress
 *  (status, chat, recap) of lessons that survive a revision by id. */
export function planFromInput(input: CoursePlanInput, previous?: CoursePlan): CoursePlan {
	const old = new Map<string, CourseLesson>();
	for (const m of previous?.modules ?? []) for (const l of m.lessons) old.set(l.id, l);
	return {
		summary: input.summary.trim(),
		revision: (previous?.revision ?? 0) + 1,
		modules: input.modules.map((m) => ({
			id: m.id,
			title: m.title.trim(),
			goal: m.goal.trim(),
			lessons: m.lessons.map((l) => {
				const prior = old.get(l.id);
				const resources: CourseResource[] = (l.resources ?? []).map((r) => {
					const kept = prior?.resources.find((p) => p.url === r.url && p.path);
					return { type: r.type, title: r.title.trim(), url: r.url, ...(r.why ? { why: r.why.trim() } : {}), ...(kept?.path ? { path: kept.path } : {}) };
				});
				return {
					id: l.id,
					title: l.title.trim(),
					goal: l.goal.trim(),
					kind: l.kind,
					prereqs: [...new Set(l.prereqs ?? [])],
					estMinutes: l.estMinutes,
					...(l.exercises?.trim() ? { exercises: l.exercises.trim() } : {}),
					resources,
					status: prior?.status ?? "todo",
					...(prior?.chatId ? { chatId: prior.chatId } : {}),
					...(prior?.recap ? { recap: prior.recap } : {}),
					...(prior?.gaps ? { gaps: prior.gaps } : {}),
					...(prior?.doneAt ? { doneAt: prior.doneAt } : {}),
				};
			}),
		})),
	};
}

export function courseLessons(plan: CoursePlan | undefined): CourseLesson[] {
	return plan ? plan.modules.flatMap((m) => m.lessons) : [];
}

export function findCourseLesson(plan: CoursePlan | undefined, lessonId: string): { module: CourseModule; lesson: CourseLesson } | null {
	for (const courseModule of plan?.modules ?? []) {
		const lesson = courseModule.lessons.find((l) => l.id === lessonId);
		if (lesson) return { module: courseModule, lesson };
	}
	return null;
}

/** Ready = every prerequisite is done. */
export function lessonReady(plan: CoursePlan | undefined, lesson: CourseLesson): boolean {
	const byId = new Map(courseLessons(plan).map((l) => [l.id, l]));
	return lesson.prereqs.every((p) => byId.get(p)?.status === "done");
}

/** The lesson Continue opens: the first lesson in plan order that is in
 *  progress, else the first ready one that isn't done. */
export function nextCourseLesson(plan: CoursePlan | undefined): CourseLesson | null {
	const all = courseLessons(plan);
	return all.find((l) => l.status === "in_progress")
		?? all.find((l) => l.status !== "done" && lessonReady(plan, l))
		?? null;
}

export function summarizeCourse(course: Course): CourseSummary {
	const lessons = courseLessons(course.plan);
	const next = nextCourseLesson(course.plan);
	return {
		id: course.id,
		title: course.title,
		subject: course.subject,
		status: course.status,
		updatedAt: course.updatedAt,
		lessonsDone: lessons.filter((l) => l.status === "done").length,
		lessonsTotal: lessons.length,
		estMinutesTotal: lessons.reduce((sum, l) => sum + l.estMinutes, 0),
		...(next ? { next: { lessonId: next.id, title: next.title } } : {}),
	};
}
