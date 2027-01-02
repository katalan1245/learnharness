/** Exam mode (docs/exams.md): writing an exam from a course or a paper (model
 *  mocked), the server's clock, answers hidden until marked, marking with
 *  weak spots, resolving them, and missed questions to flashcards. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-exams-"));
process.env.LH_DATA_DIR = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { parseExamQuestions, parseExamGrading, examScore, gradeChoice, examForLearner, formatClock, examTimeLeft } = await import("../src/core/contracts/exam.ts");
const { isStudyPath } = await import("../src/core/study-time.ts");
const { applyCoursePlan, createCourse, changeCourse } = await import("../src/store/courses.ts");
const { handleExamCreate, handleExamGet, handleExamChange, handleExamList, examWork, examLessons, listWeakSpots } = await import("../src/server/exams.ts");
const { readCourse } = await import("../src/store/courses.ts");
type ExamOptions = import("../src/server/exams.ts").ExamOptions;
type Exam = import("../src/core/contracts/exam.ts").Exam;

const dataRoot = path.join(root, "data");
const uploadsRoot = path.join(root, "uploads");
fs.mkdirSync(path.join(uploadsRoot, "2027-01-01-abc"), { recursive: true });
const paper = path.join(uploadsRoot, "2027-01-01-abc", "Attention Is All You Need.pdf");
fs.writeFileSync(paper, "%PDF-1.4");

const QUESTIONS = JSON.stringify({ questions: [
	{ kind: "choice", prompt: "Why scale by $1/\\sqrt{d_k}$?", options: ["Speed", "Keep softmax out of saturation", "Memory", "Nothing"], correct: 1, explanation: "Large dot products saturate softmax.", topic: "Scaling", lessonId: "dot-product" },
	{ kind: "short", prompt: "What do multiple heads buy?", modelAnswer: "Attention to different subspaces at once.", explanation: "Each head projects differently.", topic: "Multi-head", lessonId: "multi-head" },
	{ kind: "choice", prompt: "Softmax is over?", options: ["Keys", "Queries"], correct: 0, explanation: "Each query's weights over keys.", topic: "Softmax", lessonId: "not-a-lesson" },
	{ kind: "choice", prompt: "Broken", options: ["Only one"], correct: 0, explanation: "", topic: "x" },
] });

function mockModel() {
	const calls: { system: string; prompt: string }[] = [];
	const replies: string[] = [];
	const model = async (system: string, prompt: string) => {
		calls.push({ system, prompt });
		const text = replies.shift();
		if (text === undefined) throw new Error("no reply queued");
		return { text, cost: 0.01 };
	};
	return { calls, replies, model };
}

let clock = Date.parse("2027-01-02T10:00:00Z");
const base = (m: ReturnType<typeof mockModel>, extra: Partial<ExamOptions> = {}): ExamOptions => ({
	dataRoot, uploadsRoot, env: { LH_CLOUD: "1" } as unknown as NodeJS.ProcessEnv, model: m.model, now: () => clock,
	paperPages: async () => ["Attention weights are softmax(QK^T / sqrt(d_k)).", "", "Heads attend to subspaces."],
	papers: () => [{ path: paper, name: path.basename(paper) }], ...extra,
});
const post = (body: unknown) => new Request("http://lh/api/exams", { method: "POST", body: JSON.stringify(body) });
async function body<T = { exam: Exam }>(res: Response | Promise<Response>): Promise<T> { return (await res).json() as Promise<T>; }

function makeCourse(): string {
	const course = createCourse("Transformers", "chat_planner", dataRoot);
	const r = applyCoursePlan(course.id, {
		title: "Transformers", summary: "s", intake: { goal: "Understand attention", background: "MLPs" },
		modules: [{ id: "attention", title: "Attention", goal: "Explain attention", lessons: [
			{ id: "dot-product", title: "Dot-product attention", goal: "Derive it", kind: "teach", estMinutes: 45 },
			{ id: "multi-head", title: "Multi-head attention", goal: "Explain heads", kind: "teach", prereqs: ["dot-product"], estMinutes: 40 },
			{ id: "later", title: "Later", goal: "Later", kind: "teach", prereqs: ["multi-head"], estMinutes: 40 },
			{ id: "attention-check", title: "Checkpoint", goal: "Show it", kind: "checkpoint", prereqs: ["later"], estMinutes: 30 },
		] }],
	}, dataRoot);
	assert.ok(r.ok);
	changeCourse(course.id, { action: "start" }, dataRoot);
	changeCourse(course.id, { action: "lesson-done", lessonId: "dot-product", recap: "Learned scaling" }, dataRoot);
	changeCourse(course.id, { action: "lesson-done", lessonId: "multi-head" }, dataRoot);
	return course.id;
}

describe("exam contract", () => {
	it("keeps only well-formed questions and known lessons", () => {
		const qs = parseExamQuestions("Here you go:\n```json\n" + QUESTIONS + "\n```", ["dot-product", "multi-head"]);
		assert.equal(qs.length, 3);
		assert.deepEqual(qs.map((q) => q.id), ["q1", "q2", "q3"]);
		assert.equal(qs[0]!.lessonId, "dot-product");
		assert.equal(qs[2]!.lessonId, undefined);
		assert.deepEqual(parseExamQuestions("no json"), []);
	});
	it("scores, hides answers, and formats the clock", () => {
		const qs = parseExamQuestions(QUESTIONS);
		const g = gradeChoice(qs[0] as never, { choice: 1 });
		assert.equal(g.score, 1);
		assert.equal(gradeChoice(qs[0] as never, { choice: 0 }).score, 0);
		assert.equal(examScore(qs, [g, { questionId: "q2", score: 0.5, feedback: "" }]), 50);
		const hidden = examForLearner({ status: "in_progress", questions: qs } as Exam);
		assert.equal((hidden.questions[0] as { correct: number }).correct, -1);
		assert.equal((hidden.questions[1] as { modelAnswer: string }).modelAnswer, "");
		assert.equal(formatClock(125_000), "2:05");
		assert.equal(examTimeLeft({ deadline: "2027-01-02T10:00:10Z" }, Date.parse("2027-01-02T10:00:00Z")), 10_000);
		assert.equal(examTimeLeft({}, 0), null);
	});
	it("checks the marker's reply", () => {
		const qs = parseExamQuestions(QUESTIONS);
		const parsed = parseExamGrading(JSON.stringify({ grades: [{ questionId: "q2", score: 3, feedback: "ok" }, { questionId: "nope", score: 1 }], weakSpots: [{ title: "Heads", detail: "Mixes up heads.", questionIds: ["q2", "zz"] }, { title: "" }], resolved: ["spot_a", "spot_other"], summary: "Fine" }), qs, ["spot_a"]);
		assert.ok(parsed);
		assert.deepEqual(parsed.grades, [{ questionId: "q2", score: 1, feedback: "ok" }]);
		assert.deepEqual(parsed.weakSpots, [{ title: "Heads", detail: "Mixes up heads.", questionIds: ["q2"] }]);
		assert.deepEqual(parsed.resolved, ["spot_a"]);
	});
	it("counts exam time as study time", () => {
		assert.equal(isStudyPath("/exams/exam_abc_123"), true);
		assert.equal(isStudyPath("/exams"), false);
	});
});

describe("exams over HTTP", () => {
	const courseId = makeCourse();

	it("tests the lessons done so far, without checkpoints", () => {
		assert.deepEqual(examLessons(readCourse(courseId, dataRoot)!).map((l) => l.id), ["dot-product", "multi-head"]);
	});

	it("writes, runs, marks a course exam and records weak spots", async () => {
		const m = mockModel();
		const o = base(m);
		m.replies.push(QUESTIONS);
		const created = await body(handleExamCreate(post({ source: { kind: "course", courseId }, questionCount: 5, minutes: 10 }), o));
		assert.equal(created.exam.status, "generating");
		const id = created.exam.id;
		await examWork(id);
		assert.match(m.calls[0]!.prompt, /lessonId: dot-product/);
		assert.match(m.calls[0]!.prompt, /Learned scaling/);
		assert.doesNotMatch(m.calls[0]!.prompt, /lessonId: later/);
		let exam = (await body(handleExamGet(id, o))).exam;
		assert.equal(exam.status, "ready");
		assert.equal(exam.questions.length, 3);
		assert.equal((exam.questions[0] as { correct: number }).correct, -1, "answers hidden");

		const change = (b: unknown) => body<{ exam: Exam; error?: string }>(handleExamChange(id, new Request("http://lh", { method: "POST", body: JSON.stringify(b) }), o));
		assert.match((await change({ action: "answer", questionId: "q1", choice: 1 })).error!, /hasn't started/);
		exam = (await change({ action: "start" })).exam;
		assert.equal(exam.deadline, "2027-01-02T10:10:00.000Z");
		await change({ action: "answer", questionId: "q1", choice: 1 });
		await change({ action: "answer", questionId: "q2", text: "Different subspaces" });
		await change({ action: "answer", questionId: "q3", choice: 1 });
		assert.ok((await change({ action: "answer", questionId: "q3", choice: 7 })).error);

		m.replies.push(JSON.stringify({ grades: [{ questionId: "q2", score: 0.5, feedback: "Half there." }], weakSpots: [{ title: "Softmax direction", detail: "Thinks softmax runs over queries.", questionIds: ["q3"] }, { title: "Heads", detail: "Vague.", questionIds: ["q2"] }], summary: "Good start." }));
		clock += 5 * 60_000;
		exam = (await change({ action: "submit" })).exam;
		assert.equal(exam.status, "grading");
		await examWork(id);
		const graded = await body<{ exam: Exam; weakSpots: import("../src/core/contracts/exam.ts").WeakSpot[] }>(handleExamGet(id, o));
		assert.equal(graded.exam.status, "graded");
		assert.equal(graded.exam.result!.score, 50);
		assert.equal((graded.exam.questions[0] as { correct: number }).correct, 1, "answers shown once marked");
		assert.equal(graded.weakSpots.length, 2);
		assert.match(m.calls[1]!.prompt, /Learner picked: Queries → wrong/);
		const spots = listWeakSpots(dataRoot);
		assert.equal(spots.length, 2);
		assert.deepEqual(spots.find((s) => s.title === "Heads")!.lessonIds, ["multi-head"]);
		assert.equal(spots[0]!.courseId, courseId);
		assert.equal(spots.find((s) => s.title === "Softmax direction")!.lessonIds, undefined);
		const onDisk = JSON.parse(fs.readFileSync(path.join(dataRoot, "exams", "weak-spots.json"), "utf8"));
		assert.equal(onDisk.version, 1);
		assert.equal(onDisk.spots.length, 2);

		// Got it, then Not yet.
		const spot = spots[0]!;
		await change({ action: "resolve-spot", spotId: spot.id });
		assert.ok(listWeakSpots(dataRoot).find((s) => s.id === spot.id)!.resolvedAt);
		await change({ action: "resolve-spot", spotId: spot.id, reopen: true });
		assert.equal(listWeakSpots(dataRoot).find((s) => s.id === spot.id)!.resolvedAt, undefined);

		// Missed questions → one deck, idempotent cards.
		const calls: { op: string; input: Record<string, unknown> }[] = [];
		const decks: { id: string; name: string }[] = [];
		const call = async (_p: string, op: string, input?: unknown) => {
			calls.push({ op, input: input as Record<string, unknown> });
			if (op === "create-deck") decks.push({ id: "deck1", name: (input as { name: string }).name });
			return { decks };
		};
		const cards = await body<{ added: number; exam: Exam }>(handleExamChange(id, new Request("http://lh", { method: "POST", body: JSON.stringify({ action: "cards" }) }), { ...o, call }));
		assert.equal(cards.added, 2);
		assert.equal(cards.exam.deckId, "deck1");
		const made = calls.filter((c) => c.op === "create-card");
		assert.deepEqual(made.map((c) => c.input.requestId), [`${id}-q2`, `${id}-q3`]);
		assert.match(String(made[1]!.input.answer), /^A\. Keys/);

		// A later exam that shows it's understood resolves the earlier spot.
		m.replies.push(QUESTIONS);
		const second = (await body(handleExamCreate(post({ source: { kind: "course", courseId }, questionCount: 5, minutes: 10 }), o))).exam.id;
		await examWork(second);
		const change2 = (b: unknown) => body<{ exam: Exam }>(handleExamChange(second, new Request("http://lh", { method: "POST", body: JSON.stringify(b) }), o));
		await change2({ action: "start" });
		await change2({ action: "answer", questionId: "q3", choice: 0 });
		const softmax = listWeakSpots(dataRoot).find((s) => s.title === "Softmax direction")!;
		m.replies.push(JSON.stringify({ grades: [], weakSpots: [], resolved: [softmax.id], summary: "Better." }));
		await change2({ action: "submit" });
		await examWork(second);
		assert.match(m.calls.at(-1)!.prompt, new RegExp(softmax.id));
		assert.ok(listWeakSpots(dataRoot).find((s) => s.id === softmax.id)!.resolvedAt);

		const list = await body<{ exams: { id: string; score?: number }[]; sources: { courses: { id: string }[]; papers: unknown[] } }>(handleExamList(new Request("http://lh"), o));
		assert.equal(list.exams.length, 2);
		assert.equal(list.sources.courses[0]!.id, courseId);
		assert.equal(list.sources.papers.length, 1);
	});

	it("hands in on time-out and refuses late answers", async () => {
		const m = mockModel();
		const o = base(m);
		m.replies.push(QUESTIONS);
		const id = (await body(handleExamCreate(post({ source: { kind: "paper", path: paper }, questionCount: 5, minutes: 10 }), o))).exam.id;
		await examWork(id);
		assert.match(m.calls[0]!.prompt, /\[page 3\]\nHeads attend/);
		const change = (b: unknown) => body<{ exam: Exam; error?: string }>(handleExamChange(id, new Request("http://lh", { method: "POST", body: JSON.stringify(b) }), o));
		await change({ action: "start" });
		clock += 11 * 60_000;
		m.replies.push("not json");
		const late = await change({ action: "answer", questionId: "q1", choice: 1 });
		assert.match(late.error!, /Time's up/);
		await examWork(id);
		let exam = (await body(handleExamGet(id, o))).exam;
		assert.equal(exam.status, "failed");
		assert.equal(exam.timedOut, true);
		assert.match(exam.error!, /mark/);
		// Retry marks again, keeping the answers.
		m.replies.push(JSON.stringify({ grades: [], weakSpots: [], summary: "Ran out of time." }));
		await change({ action: "retry" });
		await examWork(id);
		exam = (await body(handleExamGet(id, o))).exam;
		assert.equal(exam.status, "graded");
		assert.equal(exam.result!.score, 0);
		assert.equal(listWeakSpots(dataRoot).filter((s) => s.examId === id).length, 0);
	});

	it("refuses bad setups and reports a model failure", async () => {
		const m = mockModel();
		const o = base(m);
		assert.equal((await handleExamCreate(post({ source: { kind: "course", courseId }, questionCount: 7 }), o)).status, 400);
		assert.equal((await handleExamCreate(post({ source: { kind: "paper", path: "/etc/passwd" } }), o)).status, 400);
		assert.equal((await handleExamCreate(post({ source: { kind: "paper", path: paper } }), { ...o, env: {} as NodeJS.ProcessEnv })).status, 400);
		assert.equal((await handleExamGet("../x", o)).status, 404);
		const id = (await body(handleExamCreate(post({ source: { kind: "course", courseId } }), o))).exam.id;
		await examWork(id);
		const exam = (await body(handleExamGet(id, o))).exam;
		assert.equal(exam.status, "failed");
		assert.match(exam.error!, /no reply queued/);
		const del = await body<{ deleted?: boolean }>(handleExamChange(id, new Request("http://lh", { method: "POST", body: JSON.stringify({ action: "delete" }) }), o));
		assert.equal(del.deleted, true);
		assert.equal((await handleExamGet(id, o)).status, 404);
	});
});
