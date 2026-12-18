import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type } from "typebox";
import { invalidInputResult, serverExecute, toToolResult } from "../tool-execute.ts";
import type { CoursePlanInput } from "../../core/contracts/course.ts";

/**
 * COURSE TOOLS (docs/courses-plan.md):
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
