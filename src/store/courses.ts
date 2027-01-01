/**
 * The course store (docs/archive/courses-plan.md): one JSON file per course under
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
	applyPlanOps,
	courseFinished,
	coursePlanProblems,
	findCourseLesson,
	planFromInput,
	summarizeCourse,
	type Course,
	type CoursePlanInput,
	type CourseSummary,
	type CheckpointUnitResult,
	type PlanOp,
	type PlanProposal,
	type PlanProposalSource,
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
	| { action: "resource-saved"; lessonId: string; url: string; path: string }
	// Round 2
	| { action: "set-pace"; hoursPerWeek: number | null }
	| { action: "proposal-add"; source: PlanProposalSource; reason: string; ops: PlanOp[]; chatId?: string; lessonId?: string; checkpoint?: { lessonId: string; units: string[] } }
	| { action: "proposal-apply"; proposalId: string }
	| { action: "proposal-dismiss"; proposalId: string }
	| { action: "checkpoint-started"; lessonId: string; chatId: string; units: string[] }
	| { action: "checkpoint-result"; lessonId: string; chatId: string; passed: boolean; units: CheckpointUnitResult[]; fixOps?: PlanOp[] }
	| { action: "move-on"; lessonId: string }
	| { action: "capstone-mode"; lessonId: string; mode: "project" | "exam" };

/** The changes the course page may send; the rest come from the server. */
export const LEARNER_COURSE_ACTIONS: readonly CourseChange["action"][] = ["start", "lesson-done", "lesson-reopen", "set-pace", "proposal-apply", "proposal-dismiss", "move-on"];

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_RECAP) : undefined);
const MAX_PROPOSALS = 100;

function newProposalId(): string {
	return `prop_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

/** Status follows the lessons: finished once every lesson is done or
 *  skipped, back to active when one reopens. */
function settleStatus(course: Course): Course {
	const finished = courseFinished(course.plan);
	if (course.status === "active" && finished) return { ...course, status: "finished", finishedAt: new Date().toISOString() };
	if (course.status === "finished" && !finished) {
		const { finishedAt: _gone, ...rest } = course;
		return { ...rest, status: "active" };
	}
	return course;
}

/** Apply one change. Errors are plain sentences (shown to the learner or
 *  returned to the agent). Returns the written course; proposal-add also
 *  returns the new proposal's id. */
export function changeCourse(id: string, change: CourseChange, dataRoot: string = PATHS.data): CourseResult & { proposalId?: string } {
	const course = readCourse(id, dataRoot);
	if (!course) return { ok: false, error: "Course not found." };
	if (!change || typeof change !== "object") return { ok: false, error: "Invalid change." };
	const now = new Date().toISOString();
	const write = (next: Course) => ({ ok: true as const, course: writeCourse(settleStatus(next), dataRoot) });
	switch (change.action) {
		case "start":
			if (!course.plan) return { ok: false, error: "The course has no plan yet." };
			if (course.status !== "review") return { ok: true, course };
			return write({ ...course, status: "active", startedAt: now });
		case "set-pace": {
			const h = change.hoursPerWeek;
			if (h !== null && (typeof h !== "number" || !(h > 0 && h <= 80))) return { ok: false, error: "Hours per week must be between 0 and 80." };
			const { hoursPerWeek: _old, ...intake } = course.intake ?? { goal: course.subject, background: "" };
			return write({ ...course, intake: h === null ? intake : { ...intake, hoursPerWeek: Math.round(h * 10) / 10 } });
		}
		case "proposal-add": {
			if (!course.plan) return { ok: false, error: "The course has no plan yet." };
			const reason = text(change.reason);
			if (!reason) return { ok: false, error: "A proposed change needs a reason." };
			const check = applyPlanOps(course, change.ops);
			if (!check.ok) return { ok: false, error: "The change doesn't fit the plan.", problems: check.problems };
			const proposal: PlanProposal = {
				id: newProposalId(), createdAt: now, source: change.source, reason, ops: change.ops, status: "pending",
				...(change.chatId ? { chatId: change.chatId } : {}),
				...(change.lessonId ? { lessonId: change.lessonId } : {}),
				...(change.checkpoint ? { checkpoint: change.checkpoint } : {}),
			};
			const saved = write({ ...course, proposals: [...(course.proposals ?? []), proposal].slice(-MAX_PROPOSALS) });
			return { ...saved, proposalId: proposal.id };
		}
		case "proposal-apply":
		case "proposal-dismiss": {
			const proposal = course.proposals?.find((p) => p.id === change.proposalId);
			if (!proposal) return { ok: false, error: "That suggestion no longer exists." };
			if (proposal.status !== "pending") return { ok: true, course };
			if (change.action === "proposal-dismiss") {
				return write({ ...course, proposals: course.proposals!.map((p) => p.id === proposal.id ? { ...p, status: "dismissed", decidedAt: now } : p) });
			}
			const applied = applyPlanOps(course, proposal.ops);
			if (!applied.ok) return { ok: false, error: `This change no longer fits the plan: ${applied.problems.join(" ")}` };
			const plan = applied.plan;
			if (proposal.checkpoint) {
				const target = findCourseLesson(plan, proposal.checkpoint.lessonId)?.lesson;
				if (target) {
					target.retest = [...proposal.checkpoint.units];
					target.status = "todo";
					delete target.chatId;
					delete target.movedOn;
					delete target.doneAt;
				}
			}
			return write({ ...course, plan, proposals: course.proposals!.map((p) => p.id === proposal.id ? { ...p, status: "applied", decidedAt: now } : p) });
		}
		default:
			break;
	}
	const found = typeof change.lessonId === "string" ? findCourseLesson(course.plan, change.lessonId) : null;
	if (!found) return { ok: false, error: "That lesson is not in the course." };
	const { lesson } = found;
	switch (change.action) {
		case "lesson-done": {
			lesson.status = "done";
			lesson.doneAt = now;
			const recap = text(change.recap), gaps = text(change.gaps);
			if (recap) lesson.recap = recap;
			if (gaps) lesson.gaps = gaps; else if (recap) delete lesson.gaps;
			break;
		}
		case "lesson-reopen":
			lesson.status = lesson.chatId ? "in_progress" : "todo";
			delete lesson.doneAt;
			delete lesson.movedOn;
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
		case "checkpoint-started":
			if (typeof change.chatId !== "string" || !change.chatId) return { ok: false, error: "Invalid chat." };
			lesson.attempts = [...(lesson.attempts ?? []), { chatId: change.chatId, startedAt: now, units: [...change.units] }];
			lesson.chatId = change.chatId;
			if (lesson.status === "todo") lesson.status = "in_progress";
			break;
		case "checkpoint-result": {
			const attempt = lesson.attempts?.find((a) => a.chatId === change.chatId);
			if (!attempt) return { ok: false, error: "This chat is not an attempt at that checkpoint." };
			if (attempt.result) return { ok: false, error: "This attempt already has a result." };
			attempt.result = { passed: change.passed, at: now, units: change.units };
			if (change.passed) {
				lesson.status = "done";
				lesson.doneAt = now;
				delete lesson.retest;
				delete lesson.movedOn;
				for (const p of course.proposals ?? []) if (p.status === "pending" && p.checkpoint?.lessonId === lesson.id) { p.status = "dismissed"; p.decidedAt = now; }
				break;
			}
			if (change.fixOps?.length) {
				const missed = change.units.filter((u) => !u.shown).map((u) => u.unitId);
				const check = applyPlanOps(course, change.fixOps);
				if (!check.ok) return { ok: false, error: "The fix lessons don't fit the plan.", problems: check.problems };
				const proposal: PlanProposal = {
					id: newProposalId(), createdAt: now, source: "checkpoint", status: "pending", ops: change.fixOps,
					reason: `Checkpoint missed on: ${missed.map((u) => findCourseLesson(course.plan, u)?.lesson.title ?? course.plan?.modules.find((m) => m.id === u)?.title ?? u).join(", ")}.`,
					chatId: change.chatId, lessonId: lesson.id, checkpoint: { lessonId: lesson.id, units: missed },
				};
				attempt.result.proposalId = proposal.id;
				course.proposals = [...(course.proposals ?? []), proposal].slice(-MAX_PROPOSALS);
			}
			break;
		}
		case "move-on": {
			if (lesson.kind !== "checkpoint" && lesson.kind !== "capstone") return { ok: false, error: "Only a checkpoint can be moved on from." };
			lesson.status = "done";
			lesson.doneAt = now;
			lesson.movedOn = true;
			for (const p of course.proposals ?? []) if (p.status === "pending" && p.checkpoint?.lessonId === lesson.id) { p.status = "dismissed"; p.decidedAt = now; }
			break;
		}
		case "capstone-mode":
			if (lesson.kind !== "capstone") return { ok: false, error: "That lesson is not the capstone." };
			if (change.mode !== "project" && change.mode !== "exam") return { ok: false, error: "Choose project or exam." };
			lesson.capstoneMode = change.mode;
			break;
		default:
			return { ok: false, error: "Unknown change." };
	}
	return write(course);
}
