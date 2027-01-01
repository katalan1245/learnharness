/**
 * COURSES (docs/archive/courses-plan.md): a long, structured way to learn a big
 * subject. A planner chat interviews the learner, probes, researches and
 * writes the plan (modules → lessons with prerequisites); the course then
 * runs the lessons, each one an ordinary teaching chat linked back here.
 *
 * Pure types + plan logic: browser-safe (the course page derives lesson
 * states with the same functions the server uses).
 */

export type CourseStatus = "planning" | "review" | "active" | "finished";
export type CourseLessonKind = "teach" | "reading" | "project" | "checkpoint" | "capstone";
/** skipped: removed from the path by an approved plan change (round 2);
 *  counts as done for unlocking, not toward progress. */
export type CourseLessonStatus = "todo" | "in_progress" | "done" | "skipped";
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
	/** Checkpoints and capstone exams (round 2): one practice chat per try. */
	attempts?: CheckpointAttempt[];
	/** After approved fix lessons: the next attempt retests only these units. */
	retest?: string[];
	/** The learner chose "Move on anyway" on a missed checkpoint. */
	movedOn?: boolean;
	/** Capstone: the learner's choice at its start. */
	capstoneMode?: "project" | "exam";
}

/** One try at a checkpoint (or capstone exam). Units are the lessons it
 *  covers, or for a capstone exam the course's modules. */
export interface CheckpointAttempt {
	chatId: string;
	startedAt: string;
	units: string[];
	result?: CheckpointResult;
}

export interface CheckpointUnitResult {
	unitId: string;
	shown: boolean;
	/** One line: what was shown, or what fell short. */
	reason: string;
	/** 1-based numbers of this chat's concluded problems that covered the unit. */
	problems: number[];
}

export interface CheckpointResult {
	passed: boolean;
	at: string;
	units: CheckpointUnitResult[];
	/** On a miss: the pending fix proposal. */
	proposalId?: string;
}

/** A lesson as a plan change adds it. */
export interface PlanOpLesson {
	id: string;
	title: string;
	goal: string;
	kind: CourseLessonKind;
	estMinutes: number;
	prereqs?: string[];
	exercises?: string;
	resources?: Array<{ type: CourseResourceType; title: string; url: string; why?: string }>;
}

/** One plan change. "after" = the lesson it goes after in the module;
 *  left out = the module's start. */
export type PlanOp =
	| { op: "add"; moduleId: string; after?: string; lesson: PlanOpLesson; requiredBy?: string[] }
	| { op: "skip"; lessonId: string }
	| { op: "move"; lessonId: string; moduleId: string; after?: string }
	| { op: "split"; lessonId: string; into: [PlanOpLesson, PlanOpLesson] };

export type PlanProposalSource = "teacher" | "checkpoint" | "planner";

/** A proposed plan change the learner applies or dismisses; the plan never
 *  changes on its own. */
export interface PlanProposal {
	id: string;
	createdAt: string;
	source: PlanProposalSource;
	reason: string;
	ops: PlanOp[];
	status: "pending" | "applied" | "dismissed";
	decidedAt?: string;
	/** The chat (and lesson) it came from. */
	chatId?: string;
	lessonId?: string;
	/** Checkpoint fixes: applying also sets the checkpoint's retest units. */
	checkpoint?: { lessonId: string; units: string[] };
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
	/** Round 2: proposed plan changes, newest last. */
	proposals?: PlanProposal[];
	/** When the course was finished (every lesson done or skipped). */
	finishedAt?: string;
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
					...(prior?.attempts?.length ? { attempts: prior.attempts } : {}),
					...(prior?.retest?.length ? { retest: prior.retest } : {}),
					...(prior?.movedOn ? { movedOn: true } : {}),
					...(prior?.capstoneMode ? { capstoneMode: prior.capstoneMode } : {}),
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

/** Done for unlocking: finished, or skipped by an approved change. */
export const lessonCleared = (lesson: CourseLesson | undefined): boolean => lesson?.status === "done" || lesson?.status === "skipped";

/** Why a lesson is locked (round 2 soft lock), or null when it's open:
 *  "prereqs" = a prerequisite isn't done; "checkpoint" = an earlier
 *  module's checkpoint isn't passed (or moved on from). Locked lessons can
 *  still be opened after a confirmation. */
export function lessonLock(plan: CoursePlan | undefined, lesson: CourseLesson): "prereqs" | "checkpoint" | null {
	const byId = new Map(courseLessons(plan).map((l) => [l.id, l]));
	if (!lesson.prereqs.every((p) => lessonCleared(byId.get(p)))) return "prereqs";
	for (const courseModule of plan?.modules ?? []) {
		if (courseModule.lessons.some((l) => l.id === lesson.id)) break;
		if (courseModule.lessons.some((l) => l.kind === "checkpoint" && !lessonCleared(l))) return "checkpoint";
	}
	return null;
}

/** Ready = not locked. */
export function lessonReady(plan: CoursePlan | undefined, lesson: CourseLesson): boolean {
	return lessonLock(plan, lesson) === null;
}

/** The lesson Continue opens: the first lesson in plan order that is in
 *  progress, else the first ready one that isn't done or skipped. */
export function nextCourseLesson(plan: CoursePlan | undefined): CourseLesson | null {
	const all = courseLessons(plan);
	return all.find((l) => l.status === "in_progress")
		?? all.find((l) => !lessonCleared(l) && lessonReady(plan, l))
		?? null;
}

/** Progress counts: skipped lessons are out of both numbers. */
export function courseProgress(plan: CoursePlan | undefined): { done: number; total: number; estMinutesTotal: number; estMinutesLeft: number; estMinutesDone: number } {
	const live = courseLessons(plan).filter((l) => l.status !== "skipped");
	const done = live.filter((l) => l.status === "done");
	const sum = (ls: CourseLesson[]) => ls.reduce((n, l) => n + l.estMinutes, 0);
	return { done: done.length, total: live.length, estMinutesTotal: sum(live), estMinutesDone: sum(done), estMinutesLeft: sum(live) - sum(done) };
}

export function courseFinished(plan: CoursePlan | undefined): boolean {
	const all = courseLessons(plan);
	return all.length > 0 && all.every(lessonCleared);
}

export function summarizeCourse(course: Course): CourseSummary {
	const next = nextCourseLesson(course.plan);
	const progress = courseProgress(course.plan);
	return {
		id: course.id,
		title: course.title,
		subject: course.subject,
		status: course.status,
		updatedAt: course.updatedAt,
		lessonsDone: progress.done,
		lessonsTotal: progress.total,
		estMinutesTotal: progress.estMinutesTotal,
		...(next ? { next: { lessonId: next.id, title: next.title } } : {}),
	};
}

// ─── Pace (optional, round 2) ─────────────────────────────────────────────────

export interface CoursePace {
	hoursPerWeek: number;
	/** Estimated finish date (YYYY-MM-DD). */
	finish: string;
	/** Hours done minus hours expected by now (positive = ahead). */
	deltaHours: number;
	state: "on_track" | "ahead" | "behind";
}

const WEEK_MS = 7 * 24 * 3600 * 1000;

/** Only when hours per week is set and the course has started:
 *  finish = today + remaining hours ÷ hours per week (in weeks);
 *  ahead/behind = estimated hours of done lessons − weeks since start ×
 *  hours per week; "on track" within half a week's hours. */
export function coursePace(course: Course, now: Date = new Date()): CoursePace | null {
	const hoursPerWeek = course.intake?.hoursPerWeek;
	if (!hoursPerWeek || hoursPerWeek <= 0 || !course.plan || !course.startedAt) return null;
	const progress = courseProgress(course.plan);
	const finish = new Date(now.getTime() + (progress.estMinutesLeft / 60 / hoursPerWeek) * WEEK_MS);
	const weeks = Math.max(0, (now.getTime() - Date.parse(course.startedAt)) / WEEK_MS);
	const deltaHours = progress.estMinutesDone / 60 - weeks * hoursPerWeek;
	const state = Math.abs(deltaHours) <= hoursPerWeek / 2 ? "on_track" : deltaHours > 0 ? "ahead" : "behind";
	return { hoursPerWeek, finish: finish.toISOString().slice(0, 10), deltaHours: Math.round(deltaHours * 10) / 10, state };
}

// ─── Plan changes (round 2) ───────────────────────────────────────────────────

/** The stored plan back in planner-input form (progress dropped; planFromInput
 *  restores it by lesson id). */
export function planToInput(course: Course): CoursePlanInput {
	return {
		title: course.title,
		summary: course.plan?.summary ?? "",
		intake: course.intake ?? { goal: course.subject, background: "" },
		modules: (course.plan?.modules ?? []).map((m) => ({
			id: m.id,
			title: m.title,
			goal: m.goal,
			lessons: m.lessons.map((l) => ({
				id: l.id, title: l.title, goal: l.goal, kind: l.kind, prereqs: [...l.prereqs], estMinutes: l.estMinutes,
				...(l.exercises ? { exercises: l.exercises } : {}),
				resources: l.resources.map((r) => ({ type: r.type, title: r.title, url: r.url, ...(r.why ? { why: r.why } : {}) })),
			})),
		})),
	};
}

type InputLesson = CoursePlanInput["modules"][number]["lessons"][number];

const toInputLesson = (l: PlanOpLesson): InputLesson => ({
	id: l.id, title: l.title, goal: l.goal, kind: l.kind, estMinutes: l.estMinutes,
	prereqs: [...(l.prereqs ?? [])],
	...(l.exercises ? { exercises: l.exercises } : {}),
	...(l.resources ? { resources: l.resources } : {}),
});

/** Apply plan changes to a course: the new plan (progress kept by id,
 *  revision bumped), or every problem in plain sentences. Pure. */
export function applyPlanOps(course: Course, ops: readonly PlanOp[]): { ok: true; plan: CoursePlan } | { ok: false; problems: string[] } {
	if (!course.plan) return { ok: false, problems: ["The course has no plan yet."] };
	if (!Array.isArray(ops) || ops.length === 0) return { ok: false, problems: ["A change needs at least one operation."] };
	const input = planToInput(course);
	const problems: string[] = [];
	const skips = new Set<string>();
	const statusOf = new Map(courseLessons(course.plan).map((l) => [l.id, l.status]));
	const locate = (id: string) => {
		for (const m of input.modules) {
			const index = m.lessons.findIndex((l) => l.id === id);
			if (index >= 0) return { m, index };
		}
		return null;
	};
	const insert = (moduleId: string, after: string | undefined, lessons: InputLesson[], label: string) => {
		const m = input.modules.find((x) => x.id === moduleId);
		if (!m) { problems.push(`${label}: module "${moduleId}" is not in the plan.`); return; }
		if (after === undefined) { m.lessons.unshift(...lessons); return; }
		const index = m.lessons.findIndex((l) => l.id === after);
		if (index < 0) { problems.push(`${label}: lesson "${after}" is not in module "${moduleId}".`); return; }
		m.lessons.splice(index + 1, 0, ...lessons);
	};
	for (const [i, op] of ops.entries()) {
		const label = `Change ${i + 1} (${(op as { op?: string })?.op ?? "?"})`;
		switch (op?.op) {
			case "add": {
				if (!op.lesson || typeof op.lesson !== "object") { problems.push(`${label}: needs a lesson.`); break; }
				insert(op.moduleId, op.after, [toInputLesson(op.lesson)], label);
				for (const id of op.requiredBy ?? []) {
					const at = locate(id);
					if (!at) { problems.push(`${label}: lesson "${id}" (requiredBy) is not in the plan.`); continue; }
					const target = at.m.lessons[at.index]!;
					if (!target.prereqs?.includes(op.lesson.id)) target.prereqs = [...(target.prereqs ?? []), op.lesson.id];
				}
				break;
			}
			case "skip": {
				if (!locate(op.lessonId)) problems.push(`${label}: lesson "${op.lessonId}" is not in the plan.`);
				else if (statusOf.get(op.lessonId) === "done") problems.push(`${label}: lesson "${op.lessonId}" is already done.`);
				else skips.add(op.lessonId);
				break;
			}
			case "move": {
				const at = locate(op.lessonId);
				if (!at) { problems.push(`${label}: lesson "${op.lessonId}" is not in the plan.`); break; }
				if (op.after === op.lessonId) { problems.push(`${label}: a lesson can't go after itself.`); break; }
				const [lesson] = at.m.lessons.splice(at.index, 1);
				insert(op.moduleId, op.after, [lesson!], label);
				break;
			}
			case "split": {
				const at = locate(op.lessonId);
				if (!at) { problems.push(`${label}: lesson "${op.lessonId}" is not in the plan.`); break; }
				if (statusOf.get(op.lessonId) === "done") { problems.push(`${label}: lesson "${op.lessonId}" is already done.`); break; }
				if (!Array.isArray(op.into) || op.into.length !== 2) { problems.push(`${label}: split needs exactly two lessons.`); break; }
				const original = at.m.lessons[at.index]!;
				const first = toInputLesson(op.into[0]);
				const second = toInputLesson(op.into[1]);
				first.prereqs = [...new Set([...(original.prereqs ?? []), ...(first.prereqs ?? [])])];
				second.prereqs = [...new Set([...(second.prereqs ?? []), first.id])];
				at.m.lessons.splice(at.index, 1, first, second);
				for (const m of input.modules) for (const l of m.lessons) {
					if (l.prereqs?.includes(original.id)) l.prereqs = [...new Set(l.prereqs.map((p) => p === original.id ? second.id : p))];
				}
				break;
			}
			default:
				problems.push(`${label}: unknown operation (use add, skip, move or split).`);
		}
	}
	if (problems.length) return { ok: false, problems };
	const invalid = coursePlanProblems(input);
	if (invalid.length) return { ok: false, problems: invalid };
	const plan = planFromInput(input, course.plan);
	for (const l of courseLessons(plan)) if (skips.has(l.id)) l.status = "skipped";
	return { ok: true, plan };
}

/** Plain-language line for one change (cards and the course page). */
export function describePlanOp(course: Course, op: PlanOp): string {
	const title = (id: string) => findCourseLesson(course.plan, id)?.lesson.title ?? id;
	const moduleTitle = (id: string) => course.plan?.modules.find((m) => m.id === id)?.title ?? id;
	switch (op.op) {
		case "add": return `Add "${op.lesson.title}" (${op.lesson.estMinutes} min) to ${moduleTitle(op.moduleId)}${op.after ? `, after "${title(op.after)}"` : ", at the start"}`;
		case "skip": return `Skip "${title(op.lessonId)}"`;
		case "move": return `Move "${title(op.lessonId)}" to ${moduleTitle(op.moduleId)}${op.after ? `, after "${title(op.after)}"` : ", at the start"}`;
		case "split": return `Split "${title(op.lessonId)}" into "${op.into[0]?.title}" and "${op.into[1]?.title}"`;
	}
}

// ─── Checkpoints (round 2) ────────────────────────────────────────────────────

/** A concluded problem in a practice chat, numbered from 1 in order. */
export interface ConcludedProblem {
	number: number;
	outcome: string;
	statement?: string;
}

/** Outcomes that count a unit as shown (light hints are fine). */
export const SHOWN_OUTCOMES: readonly string[] = ["solved", "solvedWithHints"];

/** The units a checkpoint attempt covers: the retest units after approved
 *  fixes, else the module's other lessons (not skipped), or for a capstone
 *  exam every module. */
export function checkpointUnits(course: Course, lessonId: string): string[] {
	const found = findCourseLesson(course.plan, lessonId);
	if (!found) return [];
	if (found.lesson.retest?.length) return [...found.lesson.retest];
	if (found.lesson.kind === "capstone") return (course.plan?.modules ?? []).map((m) => m.id);
	return found.module.lessons.filter((l) => l.id !== lessonId && l.kind !== "checkpoint" && l.status !== "skipped").map((l) => l.id);
}

/** A unit's display name: a lesson title, or a module title (capstone exam). */
export function checkpointUnitTitle(course: Course, unitId: string): string {
	return findCourseLesson(course.plan, unitId)?.lesson.title ?? course.plan?.modules.find((m) => m.id === unitId)?.title ?? unitId;
}

export interface CheckpointResultInput {
	units: Array<{ unitId: string; shown: boolean; reason: string; problems: number[] }>;
	fixLessons?: Array<{ unitId: string; title: string; goal: string; estMinutes: number }>;
}

/** The pass rule ("every lesson shown", owner 2026-12-18), checked against
 *  the chat's real concluded problems: every unit is covered by at least one
 *  concluded problem, "shown" needs a solved one, pass = every unit shown,
 *  and a miss carries 1–2 fix lessons for missed units. */
export function checkCheckpointResult(units: readonly string[], input: CheckpointResultInput, concluded: readonly ConcludedProblem[]): { ok: true; passed: boolean; units: CheckpointUnitResult[] } | { ok: false; problems: string[] } {
	const problems: string[] = [];
	const byNumber = new Map(concluded.map((p) => [p.number, p]));
	const list = Array.isArray(input?.units) ? input.units : [];
	const given = new Map(list.map((u) => [u?.unitId, u]));
	for (const id of given.keys()) if (!units.includes(id as string)) problems.push(`"${id}" is not one of this checkpoint's units (${units.join(", ")}).`);
	const results: CheckpointUnitResult[] = [];
	for (const id of units) {
		const u = given.get(id);
		if (!u) { problems.push(`Missing a result for "${id}". Every unit needs one.`); continue; }
		const numbers = Array.isArray(u.problems) ? [...new Set(u.problems)] : [];
		if (numbers.length === 0) { problems.push(`"${id}" lists no problems. Pose and conclude at least one problem on it first.`); continue; }
		const unknown = numbers.filter((n) => !byNumber.has(n));
		if (unknown.length) { problems.push(`"${id}" lists problem ${unknown.join(", ")}, but this chat has ${concluded.length} concluded problem${concluded.length === 1 ? "" : "s"} (numbered from 1).`); continue; }
		const solved = numbers.some((n) => SHOWN_OUTCOMES.includes(byNumber.get(n)!.outcome));
		if (u.shown && !solved) problems.push(`"${id}" is marked shown, but none of its problems (${numbers.join(", ")}) was solved.`);
		if (typeof u.reason !== "string" || !u.reason.trim()) problems.push(`"${id}" needs a one-line reason.`);
		results.push({ unitId: id, shown: !!u.shown && solved, reason: String(u.reason ?? "").trim().slice(0, 500), problems: numbers });
	}
	if (problems.length) return { ok: false, problems };
	const passed = results.every((r) => r.shown);
	const fixes = Array.isArray(input.fixLessons) ? input.fixLessons : [];
	if (passed && fixes.length) problems.push("A passed checkpoint takes no fix lessons.");
	if (!passed) {
		const missed = new Set(results.filter((r) => !r.shown).map((r) => r.unitId));
		if (fixes.length < 1 || fixes.length > 2) problems.push("A missed checkpoint needs 1 or 2 fix lessons.");
		for (const f of fixes) {
			if (!missed.has(f?.unitId)) problems.push(`Fix lesson "${f?.title}" must be for a missed unit (${[...missed].join(", ")}).`);
			if (typeof f?.title !== "string" || !f.title.trim() || typeof f?.goal !== "string" || !f.goal.trim()) problems.push("Each fix lesson needs a title and a goal.");
			if (typeof f?.estMinutes !== "number" || f.estMinutes < COURSE_LIMITS.minMinutes || f.estMinutes > 120) problems.push(`Fix lesson "${f?.title}" needs estMinutes from ${COURSE_LIMITS.minMinutes} to 120.`);
		}
	}
	return problems.length ? { ok: false, problems } : { ok: true, passed, units: results };
}

/** The fix proposal for a missed checkpoint: the fix lessons go right before
 *  the checkpoint (or capstone), which then requires them. */
export function checkpointFixOps(course: Course, checkpointId: string, fixes: NonNullable<CheckpointResultInput["fixLessons"]>): PlanOp[] {
	const found = findCourseLesson(course.plan, checkpointId);
	if (!found) return [];
	const index = found.module.lessons.findIndex((l) => l.id === checkpointId);
	let after = index > 0 ? found.module.lessons[index - 1]!.id : undefined;
	const taken = new Set(courseLessons(course.plan).map((l) => l.id));
	return fixes.map((f, i) => {
		const base = `fix-${checkpointId}`.slice(0, COURSE_LIMITS.idLength - 6).replace(/-+$/, "");
		let id = `${base}-${i + 1}`;
		for (let n = 2; taken.has(id); n++) id = `${base}-${i + 1}${String.fromCharCode(96 + n)}`;
		taken.add(id);
		const unitLesson = findCourseLesson(course.plan, f.unitId)?.lesson;
		const op: PlanOp = {
			op: "add", moduleId: found.module.id, ...(after ? { after } : {}),
			lesson: { id, title: f.title.trim(), goal: f.goal.trim(), kind: "teach", estMinutes: Math.round(f.estMinutes), ...(unitLesson ? { prereqs: [unitLesson.id] } : {}) },
			requiredBy: [checkpointId],
		};
		after = id;
		return op;
	});
}
