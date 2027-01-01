/** Courses round 2 (docs/archive/round2-plan.md): soft lock, pace, plan changes,
 *  checkpoints with fix lessons and retests, and the capstone choice. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-courses2-"));
process.env.LH_DATA_DIR = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { applyPlanOps, checkCheckpointResult, checkpointUnits, courseLessons, coursePace, courseProgress, findCourseLesson, lessonLock, nextCourseLesson } = await import("../src/core/contracts/course.ts");
const { applyCoursePlan, changeCourse, readCourse } = await import("../src/store/courses.ts");
const { checkpointContext, chooseCapstoneMode, createCourseSession, handleCourseChange, openCourseLesson, proposePlanChange, recordCheckpointResult, writeCoursePlan } = await import("../src/server/courses.ts");
const { practiceTools } = await import("../src/agent/tools/practice.ts");
const { createCoursePlannerTools, createTeacherTools } = await import("../src/agent/tools.ts");
const { stores } = await import("../src/server/stores.ts");
type PlanInput = import("../src/core/contracts/course.ts").CoursePlanInput;
type Course = import("../src/core/contracts/course.ts").Course;

function samplePlan(): PlanInput {
	return {
		title: "Transformers",
		summary: "From attention to a working model.",
		intake: { goal: "Implement a transformer", background: "Linear algebra" },
		modules: [
			{ id: "attention", title: "Attention", goal: "Explain attention", lessons: [
				{ id: "dot-product", title: "Dot-product attention", goal: "Derive it", kind: "teach", estMinutes: 60 },
				{ id: "multi-head", title: "Multi-head attention", goal: "Explain heads", kind: "teach", prereqs: ["dot-product"], estMinutes: 60 },
				{ id: "attention-check", title: "Checkpoint: attention", goal: "Show attention", kind: "checkpoint", estMinutes: 30 },
			] },
			{ id: "model", title: "The model", goal: "Build one", lessons: [
				{ id: "positional", title: "Positional encodings", goal: "Explain order", kind: "teach", estMinutes: 30 },
				{ id: "build", title: "Build it", goal: "Implement", kind: "project", prereqs: ["positional"], estMinutes: 120 },
				{ id: "capstone", title: "Capstone", goal: "Tie it together", kind: "capstone", prereqs: ["build"], estMinutes: 180 },
			] },
		],
	};
}

function startedCourse(): Course {
	const { course } = createCourseSession("Transformers");
	assert.ok(applyCoursePlan(course.id, samplePlan()).ok);
	assert.ok(changeCourse(course.id, { action: "start" }).ok);
	return readCourse(course.id)!;
}

const lesson = (course: Course, id: string) => findCourseLesson(readCourse(course.id)!.plan, id)!.lesson;

describe("soft lock", () => {
	it("locks later modules until the checkpoint is passed or moved on from", () => {
		const course = startedCourse();
		assert.equal(lessonLock(course.plan, lesson(course, "positional")), "checkpoint");
		assert.equal(lessonLock(course.plan, lesson(course, "multi-head")), "prereqs");
		assert.equal(lessonLock(course.plan, lesson(course, "dot-product")), null);
		assert.ok(changeCourse(course.id, { action: "move-on", lessonId: "attention-check" }).ok);
		const after = readCourse(course.id)!;
		assert.equal(lessonLock(after.plan, lesson(course, "positional")), null);
		assert.equal(lesson(course, "attention-check").movedOn, true);
		assert.equal(changeCourse(course.id, { action: "move-on", lessonId: "dot-product" }).ok, false, "only checkpoints");
	});
});

describe("pace", () => {
	it("is absent without hours per week, and gives finish and ahead/behind with it", () => {
		const course = startedCourse();
		assert.equal(coursePace(course), null);
		assert.ok(changeCourse(course.id, { action: "set-pace", hoursPerWeek: 2 }).ok);
		const withPace = { ...readCourse(course.id)!, startedAt: "2026-01-01T00:00:00.000Z" };
		// 480 min left at 2 h/week = 4 weeks.
		const now = new Date("2026-01-15T00:00:00.000Z");
		const pace = coursePace(withPace, now)!;
		assert.equal(pace.finish, "2026-02-12");
		assert.equal(pace.state, "behind"); // 2 weeks in, 0 h done, 4 h expected
		assert.equal(pace.deltaHours, -4);
		const ahead = { ...withPace, plan: { ...withPace.plan!, modules: withPace.plan!.modules.map((m) => ({ ...m, lessons: m.lessons.map((l) => ["dot-product", "multi-head", "attention-check", "positional"].includes(l.id) ? { ...l, status: "done" as const } : l) })) } };
		assert.equal(coursePace(ahead, now)!.state, "on_track"); // 3 h done vs 4 expected: within 1 h
		assert.ok(changeCourse(course.id, { action: "set-pace", hoursPerWeek: null }).ok);
		assert.equal(readCourse(course.id)!.intake?.hoursPerWeek, undefined);
		assert.equal(changeCourse(course.id, { action: "set-pace", hoursPerWeek: 0 }).ok, false);
	});
});

describe("plan changes", () => {
	it("adds, skips, moves and splits, keeping progress and validating the result", () => {
		const course = startedCourse();
		changeCourse(course.id, { action: "lesson-done", lessonId: "dot-product", recap: "ok" });
		const c = readCourse(course.id)!;
		const added = applyPlanOps(c, [{ op: "add", moduleId: "attention", after: "multi-head", lesson: { id: "masking", title: "Masking", goal: "Explain masks", kind: "teach", estMinutes: 20 }, requiredBy: ["attention-check"] }]);
		assert.ok(added.ok);
		const plan = added.ok ? added.plan : undefined;
		assert.deepEqual(plan!.modules[0]!.lessons.map((l) => l.id), ["dot-product", "multi-head", "masking", "attention-check"]);
		assert.ok(findCourseLesson(plan, "attention-check")!.lesson.prereqs.includes("masking"));
		assert.equal(findCourseLesson(plan, "dot-product")!.lesson.status, "done", "progress kept");
		assert.equal(plan!.revision, c.plan!.revision + 1);

		const skipped = applyPlanOps(c, [{ op: "skip", lessonId: "positional" }]);
		assert.ok(skipped.ok);
		assert.equal(findCourseLesson(skipped.ok ? skipped.plan : undefined, "positional")!.lesson.status, "skipped");
		const progress = courseProgress(skipped.ok ? skipped.plan : undefined);
		assert.equal(progress.total, 5, "skipped lessons leave the count");
		assert.equal(lessonLock(skipped.ok ? skipped.plan : undefined, findCourseLesson(skipped.ok ? skipped.plan : undefined, "build")!.lesson), "checkpoint", "skip clears the prerequisite; the checkpoint lock remains");

		const split = applyPlanOps(c, [{ op: "split", lessonId: "build", into: [
			{ id: "build-encoder", title: "Encoder", goal: "Build the encoder", kind: "project", estMinutes: 60 },
			{ id: "build-decoder", title: "Decoder", goal: "Build the decoder", kind: "project", estMinutes: 60 },
		] }]);
		assert.ok(split.ok);
		const sp = split.ok ? split.plan : undefined;
		assert.deepEqual(findCourseLesson(sp, "build-encoder")!.lesson.prereqs, ["positional"]);
		assert.deepEqual(findCourseLesson(sp, "build-decoder")!.lesson.prereqs, ["build-encoder"]);
		assert.deepEqual(findCourseLesson(sp, "capstone")!.lesson.prereqs, ["build-decoder"]);

		const moved = applyPlanOps(c, [{ op: "move", lessonId: "positional", moduleId: "attention", after: "dot-product" }]);
		assert.ok(moved.ok);

		const bad = applyPlanOps(c, [{ op: "skip", lessonId: "dot-product" }, { op: "add", moduleId: "nope", lesson: { id: "x", title: "X", goal: "x", kind: "teach", estMinutes: 10 } }]);
		assert.ok(!bad.ok);
		assert.match(bad.ok ? "" : bad.problems.join("\n"), /already done[\s\S]*module "nope"/);
		const order = applyPlanOps(c, [{ op: "move", lessonId: "dot-product", moduleId: "model" }]);
		assert.ok(!order.ok, "moving a prerequisite after its dependent is refused by plan validation");
	});

	it("proposals wait for the learner, apply once, and refuse when they no longer fit", () => {
		const course = startedCourse();
		const link = { courseId: course.id, lessonId: "dot-product" };
		const proposed = proposePlanChange(link, "chat_x", "teacher", "They already know positional encodings.", [{ op: "skip", lessonId: "positional" }]);
		assert.ok(proposed.ok);
		assert.match(proposed.ok ? proposed.summary : "", /Skip "Positional encodings"/);
		const p = readCourse(course.id)!.proposals![0]!;
		assert.equal(p.status, "pending");
		assert.equal(lesson(course, "positional").status, "todo", "nothing changes until applied");
		assert.equal(proposePlanChange(link, "chat_x", "teacher", "bad", [{ op: "skip", lessonId: "ghost" }]).ok, false);

		// Conflict: the lesson got done before the learner applied the skip.
		changeCourse(course.id, { action: "lesson-done", lessonId: "positional" });
		const refused = changeCourse(course.id, { action: "proposal-apply", proposalId: p.id });
		assert.equal(refused.ok, false);
		assert.match(refused.ok ? "" : refused.error, /no longer fits/);
		changeCourse(course.id, { action: "lesson-reopen", lessonId: "positional" });
		assert.ok(changeCourse(course.id, { action: "proposal-apply", proposalId: p.id }).ok);
		assert.equal(lesson(course, "positional").status, "skipped");
		assert.equal(readCourse(course.id)!.proposals![0]!.status, "applied");

		proposePlanChange(link, "chat_x", "teacher", "Another", [{ op: "skip", lessonId: "build" }]);
		const second = readCourse(course.id)!.proposals![1]!;
		assert.ok(changeCourse(course.id, { action: "proposal-dismiss", proposalId: second.id }).ok);
		assert.equal(lesson(course, "build").status, "todo");
	});

	it("the planner proposes instead of replacing a started course's plan", () => {
		const course = startedCourse();
		const replaced = writeCoursePlan(course.id, samplePlan());
		assert.equal(replaced.ok, false);
		assert.match(replaced.ok ? "" : replaced.problems[0]!, /propose_plan_change/);
		const jobCtx = { chatId: "chat_plan", jobStore: stores.jobStore, spawn: () => {} };
		const tools = createCoursePlannerTools({ ...jobCtx, coursePlan: { write: () => ({ ok: true, summary: "" }) }, planProposer: { propose: () => ({ ok: true, summary: "ok" }) } });
		assert.ok(tools.propose_plan_change);
		const teacher = createTeacherTools({ chatId: "c", chatStore: stores.chatStore, jobStore: stores.jobStore, spawn: () => {}, courseLesson: true, planProposer: { propose: () => ({ ok: true, summary: "ok" }) } });
		assert.ok(teacher.propose_plan_change);
		assert.equal(teacher.capstone_choice, undefined);
	});

	it("the course page sends only the learner's own actions", async () => {
		const course = startedCourse();
		const post = (body: object) => handleCourseChange(course.id, new Request("http://lh", { method: "POST", body: JSON.stringify(body) }));
		assert.equal((await post({ action: "set-pace", hoursPerWeek: 3 })).status, 200);
		assert.equal((await post({ action: "checkpoint-result", lessonId: "attention-check", chatId: "x", passed: true, units: [] })).status, 400);
		assert.equal((await post({ action: "proposal-add", source: "teacher", reason: "x", ops: [] })).status, 400);
	});
});

describe("checkpoints", () => {
	const concluded = (...outcomes: string[]) => outcomes.map((outcome, i) => ({ number: i + 1, outcome }));

	it("the pass rule needs every unit covered by a concluded problem, and a solved one to count as shown", () => {
		const units = ["a", "b"];
		const ok = checkCheckpointResult(units, { units: [
			{ unitId: "a", shown: true, reason: "Derived it", problems: [1] },
			{ unitId: "b", shown: true, reason: "With a hint", problems: [2] },
		] }, concluded("solved", "solvedWithHints"));
		assert.ok(ok.ok && ok.passed);
		const problems = (r: ReturnType<typeof checkCheckpointResult>) => (r.ok ? "" : r.problems.join("\n"));
		assert.match(problems(checkCheckpointResult(units, { units: [{ unitId: "a", shown: true, reason: "x", problems: [1] }] }, concluded("solved"))), /Missing a result for "b"/);
		assert.match(problems(checkCheckpointResult(units, { units: [{ unitId: "a", shown: true, reason: "x", problems: [3] }, { unitId: "b", shown: false, reason: "x", problems: [1] }] }, concluded("solved"))), /lists problem 3, but this chat has 1 concluded problem/);
		assert.match(problems(checkCheckpointResult(units, { units: [{ unitId: "a", shown: true, reason: "x", problems: [1] }, { unitId: "b", shown: true, reason: "x", problems: [2] }] }, concluded("solved", "surrendered"))), /"b" is marked shown, but none of its problems/);
		assert.match(problems(checkCheckpointResult(units, { units: [{ unitId: "a", shown: true, reason: "x", problems: [1] }, { unitId: "b", shown: false, reason: "x", problems: [2] }] }, concluded("solved", "movedOn"))), /needs 1 or 2 fix lessons/);
		assert.match(problems(checkCheckpointResult(units, { units: [{ unitId: "a", shown: true, reason: "x", problems: [1] }, { unitId: "b", shown: true, reason: "x", problems: [2] }], fixLessons: [{ unitId: "a", title: "t", goal: "g", estMinutes: 20 }] }, concluded("solved", "solved"))), /passed checkpoint takes no fix lessons/);
		assert.match(problems(checkCheckpointResult(units, { units: [{ unitId: "a", shown: true, reason: "x", problems: [1] }, { unitId: "b", shown: false, reason: "x", problems: [2] }], fixLessons: [{ unitId: "a", title: "t", goal: "g", estMinutes: 20 }] }, concluded("solved", "surrendered"))), /must be for a missed unit/);
	});

	it("a miss proposes fix lessons; applying them sets up a retest of only the missed lessons; passing it unlocks the next module", () => {
		const course = startedCourse();
		changeCourse(course.id, { action: "lesson-done", lessonId: "dot-product" });
		changeCourse(course.id, { action: "lesson-done", lessonId: "multi-head" });
		const opened = openCourseLesson(course.id, "attention-check");
		assert.ok(opened.ok && opened.created);
		const chatId = opened.ok ? opened.chatId : "";
		const chat = stores.chatStore.getChat(chatId)!;
		assert.equal(chat.kind, "practice");
		assert.deepEqual(lesson(course, "attention-check").attempts![0]!.units, ["dot-product", "multi-head"]);
		const again = openCourseLesson(course.id, "attention-check");
		assert.ok(again.ok && !again.created && again.chatId === chatId, "reopens the attempt in progress");
		const link = { courseId: course.id, lessonId: "attention-check" };
		assert.match(checkpointContext(link, chatId)!, /`multi-head`: Multi-head attention/);

		const missed = recordCheckpointResult(link, chatId, {
			units: [
				{ unitId: "dot-product", shown: true, reason: "Derived it", problems: [1] },
				{ unitId: "multi-head", shown: false, reason: "Mixed up head dims", problems: [2] },
			],
			fixLessons: [{ unitId: "multi-head", title: "Head dimensions", goal: "Compute head sizes", estMinutes: 20 }],
		}, concluded("solved", "surrendered"));
		assert.ok(missed.ok, missed.ok ? "" : missed.problems.join(" "));
		let c = readCourse(course.id)!;
		const attempt = findCourseLesson(c.plan, "attention-check")!.lesson.attempts![0]!;
		assert.equal(attempt.result!.passed, false);
		const proposal = c.proposals!.find((p) => p.id === attempt.result!.proposalId)!;
		assert.equal(proposal.source, "checkpoint");
		assert.deepEqual(proposal.checkpoint, { lessonId: "attention-check", units: ["multi-head"] });
		assert.equal(recordCheckpointResult(link, chatId, { units: [] }, []).ok, false, "one result per attempt");
		assert.equal(lessonLock(c.plan, lesson(course, "positional")), "checkpoint");

		assert.ok(changeCourse(course.id, { action: "proposal-apply", proposalId: proposal.id }).ok);
		c = readCourse(course.id)!;
		assert.deepEqual(c.plan!.modules[0]!.lessons.map((l) => l.id), ["dot-product", "multi-head", "fix-attention-check-1", "attention-check"]);
		const check = findCourseLesson(c.plan, "attention-check")!.lesson;
		assert.ok(check.prereqs.includes("fix-attention-check-1"));
		assert.deepEqual(check.retest, ["multi-head"]);
		assert.equal(check.status, "todo");
		assert.deepEqual(checkpointUnits(c, "attention-check"), ["multi-head"]);
		assert.equal(nextCourseLesson(c.plan)!.id, "fix-attention-check-1");

		changeCourse(course.id, { action: "lesson-done", lessonId: "fix-attention-check-1" });
		const retest = openCourseLesson(course.id, "attention-check");
		assert.ok(retest.ok && retest.created && retest.chatId !== chatId);
		const retestChat = retest.ok ? retest.chatId : "";
		assert.match(stores.chatStore.getChat(retestChat)!.title, /\(retest\)/);
		assert.match(checkpointContext(link, retestChat)!, /retest after fix lessons/);
		const passed = recordCheckpointResult(link, retestChat, { units: [{ unitId: "multi-head", shown: true, reason: "Got it", problems: [1] }] }, concluded("solvedWithHints"));
		assert.ok(passed.ok);
		c = readCourse(course.id)!;
		const done = findCourseLesson(c.plan, "attention-check")!.lesson;
		assert.equal(done.status, "done");
		assert.equal(done.retest, undefined);
		assert.equal(lessonLock(c.plan, lesson(course, "positional")), null);
	});

	it("checkpoint_result scores this turn's concluded problems too, and exists only in checkpoint chats", async () => {
		const chat = stores.chatStore.createChat("cp", "practice");
		let seen: number[] = [];
		const ctx = { chatId: chat.id, chatStore: stores.chatStore, checkpoint: { record: (_input: unknown, done: ReadonlyArray<{ number: number }>) => { seen = done.map((d) => d.number); return { ok: true as const, summary: "Recorded" }; } } };
		const tools = practiceTools(ctx);
		assert.ok(tools.checkpoint_result);
		assert.equal(practiceTools({ chatId: chat.id, chatStore: stores.chatStore }).checkpoint_result, undefined);
		await tools.problem!.execute("p1", { statement: "Compute it", modelSolution: "42" } as never);
		await tools.conclude!.execute("c1", { outcome: "solved", verdict: "ok", rung: null, missClass: null, retest: false } as never);
		const r = await tools.checkpoint_result!.execute("r1", { units: [{ unitId: "x", shown: true, reason: "ok", problems: [1] }] } as never);
		assert.equal(r.isError, undefined);
		assert.deepEqual(seen, [1]);
	});
});

describe("capstone", () => {
	it("records project or exam; an exam gets a practice attempt over every module", () => {
		const course = startedCourse();
		const opened = openCourseLesson(course.id, "capstone");
		assert.ok(opened.ok);
		const teachChat = opened.ok ? opened.chatId : "";
		assert.notEqual(stores.chatStore.getChat(teachChat)!.kind, "practice", "the capstone opens as a lesson that asks first");
		const teacher = createTeacherTools({ chatId: "c", chatStore: stores.chatStore, jobStore: stores.jobStore, spawn: () => {}, courseLesson: true, capstoneChooser: { choose: () => ({ ok: true, summary: "ok" }) } });
		assert.ok(teacher.capstone_choice);
		const link = { courseId: course.id, lessonId: "capstone" };
		assert.ok(chooseCapstoneMode(link, "exam").ok);
		const capstone = lesson(course, "capstone");
		assert.equal(capstone.capstoneMode, "exam");
		assert.deepEqual(capstone.attempts![0]!.units, ["attention", "model"]);
		const exam = stores.chatStore.getChat(capstone.attempts![0]!.chatId)!;
		assert.equal(exam.kind, "practice");
		assert.match(exam.title, /exam/);
		assert.match(checkpointContext(link, exam.id)!, /final exam[\s\S]*module "Attention"/);
		const reopen = openCourseLesson(course.id, "capstone");
		assert.ok(reopen.ok && reopen.chatId === exam.id);
		assert.equal(chooseCapstoneMode({ courseId: course.id, lessonId: "build" }, "exam").ok, false);
	});

	it("finishing every lesson (skipped ones too) finishes the course", () => {
		const course = startedCourse();
		for (const l of courseLessons(course.plan)) if (l.id !== "positional") changeCourse(course.id, { action: "lesson-done", lessonId: l.id });
		proposePlanChange({ courseId: course.id }, "chat_p", "planner", "Known already", [{ op: "skip", lessonId: "positional" }]);
		const p = readCourse(course.id)!.proposals!.at(-1)!;
		assert.ok(changeCourse(course.id, { action: "proposal-apply", proposalId: p.id }).ok);
		const c = readCourse(course.id)!;
		assert.equal(c.status, "finished");
		assert.ok(c.finishedAt);
	});
});
