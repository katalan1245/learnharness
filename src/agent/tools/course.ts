import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { invalidInputResult, serverExecute, toToolResult } from "../tool-execute.ts";
import type { CheckpointResultInput, CoursePlanInput, PlanOp } from "../../core/contracts/course.ts";

/**
 * COURSE TOOLS (docs/archive/courses-plan.md):
 *  - course_plan: the planner writes or revises the whole course plan.
 *    The server validates it (ids, prerequisites, bounds) and saves it; a
 *    refusal comes back as an error listing what to fix.
 *  - lesson_done: the teacher of a course lesson suggests the lesson is
 *    done. It only shows the learner a card; the learner confirms.
 * The writers are injected by the composition root (the agent layer never
 * touches the store).
 */
export const COURSE_PLAN_TOOL = "course_plan";
export const LESSON_DONE_TOOL = "lesson_done";
export const CHECKPOINT_RESULT_TOOL = "checkpoint_result";
export const PROPOSE_PLAN_CHANGE_TOOL = "propose_plan_change";
export const CAPSTONE_CHOICE_TOOL = "capstone_choice";

const resource = Type.Object({
	type: Type.Union([Type.Literal("paper"), Type.Literal("video"), Type.Literal("link")]),
	title: Type.String({ minLength: 1 }),
	url: Type.String({ minLength: 1, description: "http(s) link. For a paper prefer its arXiv or direct PDF link." }),
	why: Type.Optional(Type.String({ description: "One line: why this resource, for this lesson." })),
});

const lesson = Type.Object({
	id: Type.String({ minLength: 1, description: "Stable slug, lowercase with dashes, unique in the course (keep ids when revising)." }),
	title: Type.String({ minLength: 1 }),
	goal: Type.String({ minLength: 1, description: "What the learner can do or explain after this lesson." }),
	kind: Type.Union([Type.Literal("teach"), Type.Literal("reading"), Type.Literal("project"), Type.Literal("checkpoint"), Type.Literal("capstone")]),
	prereqs: Type.Optional(Type.Array(Type.String(), { description: "Ids of lessons that must come first (earlier in the plan)." })),
	estMinutes: Type.Integer({ minimum: 5, maximum: 600 }),
	exercises: Type.Optional(Type.String({ description: "Only when the lesson needs practice: what kind (problems, a derivation, a coding task)." })),
	resources: Type.Optional(Type.Array(resource, { maxItems: 8 })),
});

const coursePlanParameters = Type.Object({
	title: Type.String({ minLength: 1, description: "The course title." }),
	summary: Type.String({ minLength: 1, description: "Two or three sentences: what the course covers and how it is built for this learner." }),
	intake: Type.Object({
		goal: Type.String({ minLength: 1, description: "The learner's goal, in their words." }),
		background: Type.String({ minLength: 1, description: "What they already know (from the interview and the probe)." }),
		hoursPerWeek: Type.Optional(Type.Number({ description: "Only if the learner gave one; leave out otherwise." })),
		deadline: Type.Optional(Type.String({ description: "YYYY-MM-DD, only if the learner gave one." })),
	}),
	modules: Type.Array(Type.Object({
		id: Type.String({ minLength: 1 }),
		title: Type.String({ minLength: 1 }),
		goal: Type.String({ minLength: 1 }),
		lessons: Type.Array(lesson, { minItems: 1 }),
	}), { minItems: 1 }),
});

const coursePlanDescription = "Write or revise the whole course plan (modules → lessons). Send the complete plan every time; it replaces the previous one. Keep lesson ids stable when revising so progress is kept. The server checks the plan; if it is refused, fix the listed problems and call again. The learner sees the plan as a card with a link to the course page.";

/** The composition root's writer for this planning chat's course. */
export interface CoursePlanWriter {
	write: (input: CoursePlanInput) => { ok: true; summary: string } | { ok: false; problems: string[] };
}

export function createCoursePlanTool(writer: CoursePlanWriter): AgentTool<typeof coursePlanParameters> {
	return {
		name: COURSE_PLAN_TOOL,
		label: COURSE_PLAN_TOOL,
		description: coursePlanDescription,
		parameters: coursePlanParameters,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const result = writer.write(input as CoursePlanInput);
			if (!result.ok) return invalidInputResult(COURSE_PLAN_TOOL, result.problems);
			return toToolResult(result.summary);
		},
	};
}

const lessonDoneParameters = Type.Object({
	recap: Type.String({ minLength: 1, description: "Two to four sentences: what the learner now understands and can do. Saved to the course and shown to later lessons." }),
	gaps: Type.Optional(Type.String({ description: "What is still shaky, if anything. Later lessons see it." })),
});

const lessonDoneDescription = "Suggest that this course lesson is done, once its goal is reached. Shows the learner a card with your recap and a button to mark the lesson done; nothing changes until they confirm. Use once per lesson, at the end.";

/** Present only in course lesson chats. */
export function createLessonDoneTool(): AgentTool<typeof lessonDoneParameters> {
	return {
		name: LESSON_DONE_TOOL,
		label: LESSON_DONE_TOOL,
		description: lessonDoneDescription,
		parameters: lessonDoneParameters,
		executionMode: "sequential",
		execute: serverExecute(LESSON_DONE_TOOL, lessonDoneParameters, () =>
			"The card is shown. The learner decides whether to mark the lesson done; if they keep going, keep teaching."),
	};
}

// ─── Round 2 ─────────────────────────────────────────────────────────────────

const checkpointResultParameters = Type.Object({
	units: Type.Array(Type.Object({
		unitId: Type.String({ minLength: 1, description: "A unit id from the checkpoint context (a lesson id, or a module id in a capstone exam)." }),
		shown: Type.Boolean({ description: "True only if one of its problems was solved (light hints are fine)." }),
		reason: Type.String({ minLength: 1, description: "One line: what the learner showed, or exactly what fell short." }),
		problems: Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, description: "Numbers of this chat's concluded problems that covered the unit, counting from 1 in the order they were concluded." }),
	}), { minItems: 1, description: "Exactly one entry per unit." }),
	fixLessons: Type.Optional(Type.Array(Type.Object({
		unitId: Type.String({ minLength: 1, description: "The missed unit this lesson fixes." }),
		title: Type.String({ minLength: 1 }),
		goal: Type.String({ minLength: 1, description: "Exactly what the learner will be able to do that they couldn't in this checkpoint." }),
		estMinutes: Type.Integer({ minimum: 5, maximum: 120 }),
	}), { maxItems: 2, description: "Only on a miss: 1 or 2 short lessons on exactly what was missed." })),
});

const checkpointResultDescription = "Record this checkpoint's result once every unit has had at least one concluded problem. The server checks it against the concluded problems; pass = every unit shown. On a miss, include 1 or 2 fix lessons; the learner then sees a card to add them and retest, or move on. If refused, fix the listed problems (or pose more problems) and call again.";

/** The composition root's recorder for this checkpoint chat. */
export interface CheckpointRecorder {
	record: (input: CheckpointResultInput) => { ok: true; summary: string } | { ok: false; problems: string[] };
}

export function createCheckpointResultTool(recorder: CheckpointRecorder): AgentTool<typeof checkpointResultParameters> {
	return {
		name: CHECKPOINT_RESULT_TOOL,
		label: CHECKPOINT_RESULT_TOOL,
		description: checkpointResultDescription,
		parameters: checkpointResultParameters,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const result = recorder.record(input as CheckpointResultInput);
			if (!result.ok) return invalidInputResult(CHECKPOINT_RESULT_TOOL, result.problems);
			return toToolResult(result.summary);
		},
	};
}

const opLesson = Type.Object({
	id: Type.String({ minLength: 1, description: "New unique slug, lowercase with dashes." }),
	title: Type.String({ minLength: 1 }),
	goal: Type.String({ minLength: 1 }),
	kind: Type.Union([Type.Literal("teach"), Type.Literal("reading"), Type.Literal("project")]),
	estMinutes: Type.Integer({ minimum: 5, maximum: 600 }),
	prereqs: Type.Optional(Type.Array(Type.String())),
	exercises: Type.Optional(Type.String()),
	resources: Type.Optional(Type.Array(resource, { maxItems: 8 })),
});

const planOp = Type.Union([
	Type.Object({ op: Type.Literal("add"), moduleId: Type.String(), after: Type.Optional(Type.String({ description: "Lesson id it goes after; leave out for the module's start." })), lesson: opLesson, requiredBy: Type.Optional(Type.Array(Type.String(), { description: "Lesson ids that should now require the new lesson." })) }),
	Type.Object({ op: Type.Literal("skip"), lessonId: Type.String() }),
	Type.Object({ op: Type.Literal("move"), lessonId: Type.String(), moduleId: Type.String(), after: Type.Optional(Type.String()) }),
	Type.Object({ op: Type.Literal("split"), lessonId: Type.String(), into: Type.Tuple([opLesson, opLesson]) }),
]);

const proposeParameters = Type.Object({
	reason: Type.String({ minLength: 1, description: "One or two sentences the learner reads: why this change helps them." }),
	ops: Type.Array(planOp, { minItems: 1, maxItems: 6 }),
});

const proposeDescription = "Propose a change to the course plan: add, skip, move or split lessons. Nothing changes until the learner applies it on the card or the course page. Use it only for a real reason (they already showed a later lesson's content, a gap needs its own lesson, a lesson is too big). The server checks it fits the plan; if refused, fix the listed problems.";

export interface PlanChangeProposer {
	propose: (reason: string, ops: PlanOp[]) => { ok: true; summary: string } | { ok: false; problems: string[] };
}

export function createProposePlanChangeTool(proposer: PlanChangeProposer): AgentTool<typeof proposeParameters> {
	return {
		name: PROPOSE_PLAN_CHANGE_TOOL,
		label: PROPOSE_PLAN_CHANGE_TOOL,
		description: proposeDescription,
		parameters: proposeParameters,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const result = proposer.propose(input.reason, input.ops as PlanOp[]);
			if (!result.ok) return invalidInputResult(PROPOSE_PLAN_CHANGE_TOOL, result.problems);
			return toToolResult(result.summary);
		},
	};
}

const capstoneParameters = Type.Object({
	mode: Type.Union([Type.Literal("project"), Type.Literal("exam")], { description: "The learner's choice." }),
});

const capstoneDescription = "Record the learner's capstone choice, after asking them (project or exam). project: you then set and review the build task here. exam: a separate exam session is created and the learner gets a card to start it; don't pose exam problems here.";

export interface CapstoneChooser {
	choose: (mode: "project" | "exam") => { ok: true; summary: string } | { ok: false; problems: string[] };
}

export function createCapstoneChoiceTool(chooser: CapstoneChooser): AgentTool<typeof capstoneParameters> {
	return {
		name: CAPSTONE_CHOICE_TOOL,
		label: CAPSTONE_CHOICE_TOOL,
		description: capstoneDescription,
		parameters: capstoneParameters,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const result = chooser.choose(input.mode);
			if (!result.ok) return invalidInputResult(CAPSTONE_CHOICE_TOOL, result.problems);
			return toToolResult(result.summary);
		},
	};
}
