/** Courses (docs/archive/courses-plan.md): plan checks, progress, the store, lesson
 *  chats, the lesson context, paper links and the planner's tools. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-courses-"));
process.env.LH_DATA_DIR = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { coursePlanProblems, planFromInput, nextCourseLesson, lessonReady, summarizeCourse, findCourseLesson } = await import("../src/core/contracts/course.ts");
const { applyCoursePlan, changeCourse, createCourse, listCourses, readCourse } = await import("../src/store/courses.ts");
const { courseLessonContext, createCourseSession, openCourseLesson, lessonOfChat, plannerCourseOf, handleCourseChange } = await import("../src/server/courses.ts");
const { pdfUrlFor, paperFileName, importPaperFromUrl } = await import("../src/server/paper-import.ts");
const { safeFetchOverride } = await import("../src/agent/tools/safe-fetch.ts");
const { createCoursePlannerTools, createTeacherTools } = await import("../src/agent/tools.ts");
const { stores } = await import("../src/server/stores.ts");
const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
const { config } = await import("../proxy.ts");
type PlanInput = import("../src/core/contracts/course.ts").CoursePlanInput;

function samplePlan(): PlanInput {
	return {
		title: "Transformers",
		summary: "From attention to a working model.",
		intake: { goal: "Read and implement transformer papers", background: "Knows linear algebra and MLPs" },
		modules: [
			{ id: "attention", title: "Attention", goal: "Explain attention", lessons: [
				{ id: "dot-product", title: "Dot-product attention", goal: "Derive softmax(QK^T/sqrt d)V", kind: "teach", estMinutes: 45, resources: [{ type: "paper", title: "Attention Is All You Need", url: "https://arxiv.org/abs/1706.03762" }] },
				{ id: "multi-head", title: "Multi-head attention", goal: "Explain heads", kind: "teach", prereqs: ["dot-product"], estMinutes: 40 },
				{ id: "attention-check", title: "Checkpoint", goal: "Show attention mastery", kind: "checkpoint", prereqs: ["dot-product", "multi-head"], estMinutes: 30 },
			] },
			{ id: "model", title: "The model", goal: "Build one", lessons: [
				{ id: "build", title: "Build a tiny transformer", goal: "Implement it", kind: "project", prereqs: ["attention-check"], estMinutes: 120, exercises: "Implement in NumPy" },
			] },
		],
	};
}

describe("plan checks", () => {
	it("accepts a good plan", () => {
		assert.deepEqual(coursePlanProblems(samplePlan()), []);
	});

	it("explains every problem the planner must fix", () => {
		const p = samplePlan();
		p.modules[0]!.lessons[1]!.prereqs = ["nope", "multi-head"];
		p.modules[0]!.lessons[0]!.prereqs = ["build"]; // later in the plan
		p.modules[1]!.lessons.push({ id: "build", title: "Dup", goal: "g", kind: "teach", estMinutes: 2 });
		p.modules[1]!.lessons[0]!.resources = [{ type: "link", title: "x", url: "ftp://x" }];
		const problems = coursePlanProblems(p).join("\n");
		assert.match(problems, /needs "nope", which is not a lesson/);
		assert.match(problems, /lists itself as a prerequisite/);
		assert.match(problems, /needs "build", which comes later/);
		assert.match(problems, /Duplicate id "build"/);
		assert.match(problems, /estMinutes must be a whole number/);
		assert.match(problems, /url must be an http\(s\) link/);
	});

	it("time budget is optional, but must be sensible when given", () => {
		const p = samplePlan();
		assert.deepEqual(coursePlanProblems(p), []);
		p.intake.hoursPerWeek = 0;
		p.intake.deadline = "soon";
		const problems = coursePlanProblems(p).join("\n");
		assert.match(problems, /hoursPerWeek/);
		assert.match(problems, /deadline/);
	});
});

describe("progress", () => {
	it("Continue goes to the lesson in progress, else the first ready one", () => {
		const plan = planFromInput(samplePlan());
		assert.equal(nextCourseLesson(plan)?.id, "dot-product");
		const multi = findCourseLesson(plan, "multi-head")!.lesson;
		assert.equal(lessonReady(plan, multi), false);
		findCourseLesson(plan, "dot-product")!.lesson.status = "done";
		assert.equal(lessonReady(plan, multi), true);
		assert.equal(nextCourseLesson(plan)?.id, "multi-head");
		findCourseLesson(plan, "build")!.lesson.status = "in_progress";
		assert.equal(nextCourseLesson(plan)?.id, "build");
	});

	it("a revision keeps progress of lessons that stay, by id", () => {
		const first = planFromInput(samplePlan());
		const kept = findCourseLesson(first, "dot-product")!.lesson;
		Object.assign(kept, { status: "done", chatId: "chat_x", recap: "Gets it" });
		kept.resources[0]!.path = "/data/uploads/x/attention.pdf";
		const revised = samplePlan();
		revised.modules[0]!.lessons[0]!.title = "Attention, from scratch";
		const second = planFromInput(revised, first);
		const lesson = findCourseLesson(second, "dot-product")!.lesson;
		assert.equal(second.revision, 2);
		assert.equal(lesson.title, "Attention, from scratch");
		assert.equal(lesson.status, "done");
		assert.equal(lesson.chatId, "chat_x");
		assert.equal(lesson.recap, "Gets it");
		assert.equal(lesson.resources[0]!.path, "/data/uploads/x/attention.pdf");
		assert.equal(findCourseLesson(second, "multi-head")!.lesson.status, "todo");
	});
});

describe("the course store", () => {
	it("plans, starts, marks lessons done and finishes", () => {
		const course = createCourse("Transformers", "chat_plan");
		assert.equal(course.status, "planning");
		const refused = applyCoursePlan(course.id, { ...samplePlan(), modules: [] });
		assert.equal(refused.ok, false);
		assert.ok(!refused.ok && refused.problems?.length);
		const planned = applyCoursePlan(course.id, samplePlan());
		assert.ok(planned.ok);
		assert.equal(planned.ok && planned.course.status, "review");
		assert.ok(changeCourse(course.id, { action: "start" }).ok);
		assert.equal(readCourse(course.id)?.status, "active");
		for (const id of ["dot-product", "multi-head", "attention-check"]) assert.ok(changeCourse(course.id, { action: "lesson-done", lessonId: id, recap: "ok" }).ok);
		assert.equal(summarizeCourse(readCourse(course.id)!).next?.lessonId, "build");
		assert.ok(changeCourse(course.id, { action: "lesson-done", lessonId: "build" }).ok);
		assert.equal(readCourse(course.id)?.status, "finished");
		assert.ok(changeCourse(course.id, { action: "lesson-reopen", lessonId: "build" }).ok);
		assert.equal(readCourse(course.id)?.status, "active");
		const err = changeCourse(course.id, { action: "lesson-done", lessonId: "missing" });
		assert.equal(err.ok, false);
		assert.ok(listCourses().some((c) => c.id === course.id && c.lessonsTotal === 4));
	});

	it("the course page may only start, mark done or reopen", async () => {
		const course = createCourse("X", "chat_p");
		const res = await handleCourseChange(course.id, new Request("http://lh/api/courses/x", { method: "POST", body: JSON.stringify({ action: "lesson-opened", lessonId: "a", chatId: "c" }) }));
		assert.equal(res.status, 400);
		assert.equal((await handleCourseChange("../etc", new Request("http://lh", { method: "POST", body: "{}" }))).status, 404);
	});

	it("every /api/courses route sits behind the sign-in proxy", () => {
		for (const url of ["/api/courses", "/api/courses/course_a", "/api/courses/course_a/lessons/x/open", "/api/papers/import"]) {
			assert.equal(unstable_doesMiddlewareMatch({ config, url }), true, url);
		}
	});
});

describe("course chats", () => {
	it("creates the planning chat linked to its course, hidden lesson chats on open", () => {
		const { course, chatId } = createCourseSession("Transformers");
		assert.deepEqual(stores.chatStore.getChat(chatId)?.course, { courseId: course.id });
		assert.equal(plannerCourseOf({ courseId: course.id })?.id, course.id);
		assert.equal(openCourseLesson(course.id, "dot-product").ok, false); // not started
		applyCoursePlan(course.id, samplePlan());
		changeCourse(course.id, { action: "start" });
		const opened = openCourseLesson(course.id, "dot-product");
		assert.ok(opened.ok && opened.created);
		const chat = stores.chatStore.getChat(opened.ok ? opened.chatId : "")!;
		assert.deepEqual(chat.course, { courseId: course.id, lessonId: "dot-product" });
		assert.equal(chat.title, "Dot-product attention");
		assert.equal(readCourse(course.id) && findCourseLesson(readCourse(course.id)!.plan, "dot-product")!.lesson.status, "in_progress");
		const again = openCourseLesson(course.id, "dot-product");
		assert.ok(again.ok && !again.created && again.chatId === chat.id);
		assert.deepEqual(lessonOfChat(chat.course), { courseId: course.id, lessonId: "dot-product" });
		assert.equal(lessonOfChat({ courseId: course.id }), null);
		// The summary carries the link, so the sidebar can hide course chats.
		assert.ok(stores.chatStore.listChats().some((c) => c.id === chat.id && c.course?.lessonId === "dot-product"));
	});

	it("gives the lesson agents the course, the goal, prerequisite recaps and the material", () => {
		const { course } = createCourseSession("Transformers");
		applyCoursePlan(course.id, samplePlan());
		changeCourse(course.id, { action: "start" });
		changeCourse(course.id, { action: "lesson-done", lessonId: "dot-product", recap: "Derives the formula", gaps: "Scaling factor" });
		const text = courseLessonContext({ courseId: course.id, lessonId: "multi-head" })!;
		assert.match(text, /Course: Transformers/);
		assert.match(text, /Read and implement transformer papers/);
		assert.match(text, /Lesson goal: Explain heads/);
		assert.match(text, /Dot-product attention \(done\)/);
		assert.match(text, /Recap: Derives the formula/);
		assert.match(text, /Gaps noted: Scaling factor/);
		assert.equal(courseLessonContext({ courseId: course.id }), null);
		assert.match(courseLessonContext({ courseId: course.id, lessonId: "dot-product" })!, /paper: Attention Is All You Need/);
	});
});

describe("papers from links", () => {
	it("turns arXiv pages into PDF links and names files readably", () => {
		assert.equal(pdfUrlFor("https://arxiv.org/abs/1706.03762"), "https://arxiv.org/pdf/1706.03762");
		assert.equal(pdfUrlFor("https://arxiv.org/abs/1706.03762v7"), "https://arxiv.org/pdf/1706.03762v7");
		assert.equal(pdfUrlFor("https://www.arxiv.org/pdf/1706.03762.pdf"), "https://arxiv.org/pdf/1706.03762");
		assert.equal(pdfUrlFor("https://example.com/a.pdf"), "https://example.com/a.pdf");
		assert.equal(pdfUrlFor("file:///etc/passwd"), null);
		assert.equal(pdfUrlFor("not a url"), null);
		assert.equal(paperFileName("https://arxiv.org/pdf/1706.03762"), "1706.03762.pdf");
		assert.equal(paperFileName("https://x.org/p.pdf", "Attention Is All You Need"), "Attention Is All You Need.pdf");
	});

	it("saves PDFs only, within the size cap, in cloud mode only", async () => {
		const env = { LH_CLOUD: "1" } as unknown as NodeJS.ProcessEnv;
		const uploads = path.join(root, "uploads-test");
		try {
			safeFetchOverride.current = async (url) => url.includes("html")
				? new Response("<html>")
				: url.includes("big") ? new Response("%PDF-" + "x".repeat(200)) : new Response("%PDF-1.4 paper");
			const ok = await importPaperFromUrl("https://arxiv.org/abs/1706.03762", { env, root: uploads });
			assert.ok(ok.ok);
			assert.equal(ok.ok && fs.readFileSync(ok.path, "utf8"), "%PDF-1.4 paper");
			assert.ok(ok.ok && ok.path.startsWith(uploads));
			const html = await importPaperFromUrl("https://example.com/html", { env, root: uploads });
			assert.equal(!html.ok && html.error, "That link isn't a PDF.");
			const big = await importPaperFromUrl("https://example.com/big.pdf", { env, root: uploads, maxBytes: 100 });
			assert.ok(!big.ok && /larger than/.test(big.error));
			const local = await importPaperFromUrl("https://arxiv.org/abs/1", { env: {} as NodeJS.ProcessEnv, root: uploads });
			assert.equal(local.ok, false);
		} finally {
			safeFetchOverride.current = undefined;
		}
	});
});

describe("the planner and lesson tools", () => {
	const jobCtx = { chatId: "chat_plan", jobStore: stores.jobStore, spawn: () => {} };

	it("the planner interviews, probes, researches and writes the plan", async () => {
		let saved: PlanInput | null = null;
		const tools = createCoursePlannerTools({ ...jobCtx, coursePlan: { write: (p) => { saved = p; return coursePlanProblems(p).length ? { ok: false, problems: coursePlanProblems(p) } : { ok: true, summary: "Saved plan revision 1" }; } } });
		for (const name of ["probe", "ask_user_question", "research", "pdf", "course_plan"]) assert.ok(tools[name], name);
		for (const name of ["plan_init", "quiz", "probe_done", "demo"]) assert.equal(tools[name], undefined, name);
		const good = await tools.course_plan!.execute("t1", samplePlan());
		assert.equal(good.isError, undefined);
		assert.match((good.content[0] as { text: string }).text, /Saved plan revision 1/);
		assert.ok(saved);
		const bad = await tools.course_plan!.execute("t2", { ...samplePlan(), modules: [] });
		assert.equal(bad.isError, true);
		assert.match((bad.content[0] as { text: string }).text, /at least one module/);
	});

	it("lesson_done exists only in course lessons", () => {
		const base = { chatId: "c", chatStore: stores.chatStore, jobStore: stores.jobStore, spawn: () => {} };
		assert.ok(createTeacherTools({ ...base, courseLesson: true }).lesson_done);
		assert.equal(createTeacherTools(base).lesson_done, undefined);
	});
});
