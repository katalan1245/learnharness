/** Study groups (docs/study-together.md): the front door's groups with each
 *  member's own process behind them. Three accounts = three data dirs; the
 *  bridge runs the real account-side handlers (group-bridge.ts) against
 *  each person's own folder, as the front door's internal calls would. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-groups-"));
process.env.LH_DATA_DIR = path.join(root, "unused");
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { checkSnapshot, paceFor, trimSnapshot, lessonMap, DEFAULT_SHOW } = await import("../src/core/contracts/group.ts");
const { applyCoursePlan, changeCourse, createCourse, readCourse } = await import("../src/store/courses.ts");
const { readExam, writeExam, newExamId } = await import("../src/store/exams.ts");
const { handleGroupBridge } = await import("../src/server/group-bridge.ts");
const { AccountsStore, ADMIN_ID } = await import("../src/frontdoor/accounts.ts");
const { GroupsStore, createGroupsApi } = await import("../src/frontdoor/groups.ts");
type PlanInput = import("../src/core/contracts/course.ts").CoursePlanInput;
type Bridge = import("../src/frontdoor/groups.ts").Bridge;
type GroupView = import("../src/core/contracts/group.ts").GroupView;

function plan(): PlanInput {
	return {
		title: "Transformers",
		summary: "From attention to a working model.",
		intake: { goal: "Read transformer papers", background: "PRIVATE-BACKGROUND" },
		modules: [
			{ id: "attention", title: "Attention", goal: "Explain attention", lessons: [
				{ id: "dot-product", title: "Dot-product attention", goal: "Derive it", kind: "teach", estMinutes: 45 },
				{ id: "multi-head", title: "Multi-head attention", goal: "Explain heads", kind: "teach", prereqs: ["dot-product"], estMinutes: 40 },
			] },
			{ id: "model", title: "The model", goal: "Build one", lessons: [
				{ id: "build", title: "Build a tiny transformer", goal: "Implement it", kind: "project", prereqs: ["multi-head"], estMinutes: 120 },
			] },
		],
	};
}

const QUESTIONS = [
	{ id: "q1", kind: "choice", prompt: "Why scale by 1/sqrt(d)?", options: ["Keeps softmax soft", "Speed", "Memory", "None"], correct: 0, explanation: "SECRET-EXPLANATION", topic: "scaling", lessonId: "dot-product" },
	{ id: "q2", kind: "short", prompt: "What does a head do?", modelAnswer: "SECRET-MODEL-ANSWER", explanation: "x", topic: "heads", lessonId: "multi-head" },
	{ id: "q3", kind: "choice", prompt: "Which is a residual?", options: ["x + f(x)", "f(x)"], correct: 0, explanation: "y", topic: "residual" },
];

describe("group checks", () => {
	const course = { title: "T", summary: "s", goal: "g", modules: [{ id: "m", title: "M", goal: "g", lessons: [
		{ id: "a", title: "Lesson A", goal: "", kind: "teach" as const, prereqs: [], estMinutes: 10, resources: [] },
		{ id: "b", title: "Lesson B", goal: "", kind: "teach" as const, prereqs: [], estMinutes: 10, resources: [] },
	] }] };

	it("keeps only what a member shows, and maps renamed lessons by title", () => {
		const raw = {
			hasCourse: true,
			progress: { lessons: [{ id: "a_1", title: "Lesson A", status: "done" }, { id: "b", title: "x", status: "in_progress", next: true }, { id: "zzz", title: "nope", status: "done" }], done: 1, total: 2 },
			study: { weekSeconds: 3600, streak: 3, lastStudied: "2027-01-01" },
			exams: { exam_local: { status: "graded", score: 250 } },
		};
		const all = checkSnapshot(raw, course, DEFAULT_SHOW, new Map([["gex_1", "exam_local"]]));
		assert.deepEqual(all.progress, { lessons: { a: "done", b: "in_progress" }, done: 1, total: 2, next: { lessonId: "b", title: "Lesson B" } });
		assert.deepEqual(all.study, { weekSeconds: 3600, streak: 3, lastStudied: "2027-01-01" });
		assert.equal(all.exams?.gex_1?.score, 100, "scores are clamped");
		const none = checkSnapshot(raw, course, { progress: false, study: false, exams: false }, new Map([["gex_1", "exam_local"]]));
		assert.equal(none.progress, undefined);
		assert.equal(none.study, undefined);
		assert.equal(none.exams, undefined);
		assert.equal(trimSnapshot(all, { progress: true, study: false, exams: false })?.study, undefined);
	});

	it("works out the pace to a target date", () => {
		assert.deepEqual(paceFor(5, 10, "2027-01-01T10:00:00Z", "2027-01-11", "2027-01-06"), { kind: "on-track", expected: 5, lessons: 0 });
		assert.equal(paceFor(8, 10, "2027-01-01T10:00:00Z", "2027-01-11", "2027-01-06")?.kind, "ahead");
		assert.equal(paceFor(1, 10, "2027-01-01T10:00:00Z", "2027-01-11", "2027-01-06")?.kind, "behind");
		assert.equal(paceFor(10, 10, "2027-01-01T10:00:00Z", "2027-01-11", "2027-01-06")?.kind, "done");
		assert.equal(paceFor(3, 10, "2027-01-01T10:00:00Z", "2027-01-11", "2027-01-20")?.kind, "past");
		assert.equal(paceFor(3, 10, "2027-01-01T10:00:00Z", "2027-01-11", "2027-01-01"), null, "nothing to compare on the first day");
	});
});

describe("a study group", () => {
	const accounts = new AccountsStore(root, { LH_ADMIN_USERNAME: "raz" });
	const groups = new GroupsStore(root);
	let dana = "", lee = "";
	const dirs = new Map<string, string>();
	let now = Date.parse("2027-01-02T10:00:00Z");
	const bridgeCalls: Array<{ user: string; action: string; start?: boolean }> = [];
	let paused = new Set<string>();

	const bridge: Bridge = async (account, action, body, options) => {
		bridgeCalls.push({ user: account.username, action, start: options?.start });
		if (options?.start === false && paused.has(account.id)) return null;
		const dataRoot = dirs.get(account.id)!;
		const response = await handleGroupBridge(action, new Request("http://lh/api/internal/groups/" + action, { method: "POST", body: JSON.stringify(body) }), {
			dataRoot, env: { LH_ACCOUNT_NAME: account.username } as unknown as NodeJS.ProcessEnv, now: () => now,
			createCourse: (title: string) => createCourse(title, `chat_${Math.random().toString(36).slice(2)}`, dataRoot).id,
		});
		return { status: response.status, body: await response.json() };
	};
	const api = createGroupsApi({ groups, accounts, bridge, now: () => now });
	const who = (id: string) => ({ id, username: id === ADMIN_ID ? "raz" : accounts.byId(id)!.username });
	const ask = (id: string, method: string, parts: string[], body: Record<string, unknown> = {}) => api.handle({ method, parts, body, who: who(id), origin: "https://lh.example" });
	const view = async (id: string, groupId: string) => {
		now += 61_000; // past the wait between progress reads
		const answer = await ask(id, "GET", [groupId]);
		assert.equal(answer.status, 200, JSON.stringify(answer.body));
		return answer.body.group as GroupView;
	};

	let razCourseId = "";
	let groupId = "";
	let token = "";

	before(() => {
		const d = accounts.acceptInvite(accounts.createLink("invite").token, "dana", "h");
		const l = accounts.acceptInvite(accounts.createLink("invite").token, "lee", "h");
		assert.ok(!("error" in d) && !("error" in l));
		dana = d.id; lee = l.id;
		for (const id of [ADMIN_ID, dana, lee]) dirs.set(id, path.join(root, "data", id));
		const razRoot = dirs.get(ADMIN_ID)!;
		const course = createCourse("Transformers", "chat_raz_planner", razRoot);
		assert.ok(applyCoursePlan(course.id, plan(), razRoot).ok);
		changeCourse(course.id, { action: "start" }, razRoot);
		changeCourse(course.id, { action: "lesson-done", lessonId: "dot-product", recap: "PRIVATE-RECAP" }, razRoot);
		razCourseId = course.id;
	});

	it("is made from the organizer's course, with only the plan in it", async () => {
		const made = await ask(ADMIN_ID, "POST", [], { courseId: razCourseId, name: "Transformers club" });
		assert.equal(made.status, 201, JSON.stringify(made.body));
		const group = made.body.group as GroupView;
		groupId = group.id;
		assert.match(group.joinUrl!, /^https:\/\/lh\.example\/groups\/join#[A-Za-z0-9_-]{32}$/);
		token = group.joinUrl!.split("#")[1]!;
		const file = fs.readFileSync(path.join(root, "groups", `${groupId}.json`), "utf-8");
		assert.doesNotMatch(file, /PRIVATE|chat_raz/);
		assert.equal(fs.statSync(path.join(root, "groups", `${groupId}.json`)).mode & 0o777, 0o600);
		assert.equal((await ask(ADMIN_ID, "POST", [], { courseId: "nope" })).status, 404);
	});

	it("is invisible to people who aren't in it", async () => {
		assert.equal((await ask(dana, "GET", [groupId])).status, 404);
		assert.deepEqual((await ask(dana, "GET", [])).body, { groups: [] });
		assert.equal((await ask(dana, "POST", [groupId, "notes"], { text: "hi" })).status, 404);
		assert.equal((await ask(dana, "POST", ["join"], { token: "x".repeat(32) })).status, 404);
	});

	it("shows a preview of the link, then copies the course into the friend's own account", async () => {
		const preview = await ask(dana, "POST", ["join"], { token });
		assert.deepEqual(preview.body.preview, { name: "Transformers club", courseTitle: "Transformers", lessons: 3, organizer: "raz", members: ["raz"], alreadyMember: false });
		const joined = await ask(dana, "POST", ["join"], { token, join: true, show: { progress: true, study: false, exams: true } });
		assert.equal(joined.status, 200, JSON.stringify(joined.body));
		const copy = readCourse(joined.body.courseId as string, dirs.get(dana)!);
		assert.equal(copy?.title, "Transformers");
		assert.ok(copy!.plan!.modules.flatMap((m) => m.lessons).every((l) => l.status === "todo"), "the friend starts fresh");
		const again = await ask(lee, "POST", ["join"], { token, join: true, show: { progress: false, study: false, exams: false } });
		assert.equal(again.status, 200);
	});

	it("shows each person's progress, only as far as they allow", async () => {
		const danaCourse = (await ask(dana, "GET", [groupId])).body.group as GroupView;
		changeCourse(danaCourse.yourCourseId!, { action: "start" }, dirs.get(dana)!);
		changeCourse(danaCourse.yourCourseId!, { action: "lesson-done", lessonId: "dot-product" }, dirs.get(dana)!);
		fs.mkdirSync(path.join(dirs.get(dana)!, "progress"), { recursive: true });
		fs.writeFileSync(path.join(dirs.get(dana)!, "progress", "study-time.json"), JSON.stringify({ version: 1, days: { "2027-01-02": 1800 }, updatedAt: "2027-01-02T00:00:00Z" }));
		await view(dana, groupId); // Dana's own visit reads Dana's progress
		const seen = await view(ADMIN_ID, groupId);
		const d = seen.members.find((m) => m.username === "dana")!;
		assert.deepEqual(d.snapshot?.progress?.lessons, { "dot-product": "done" });
		assert.equal(d.snapshot?.progress?.next?.lessonId, "multi-head");
		assert.equal(d.snapshot?.study, undefined, "Dana hides study time");
		const l = seen.members.find((m) => m.username === "lee")!;
		assert.equal(l.snapshot?.progress, undefined);
		assert.equal(l.snapshot?.study, undefined);
		const file = fs.readFileSync(path.join(root, "groups", `${groupId}.json`), "utf-8");
		assert.doesNotMatch(file, /weekSeconds":1800/, "hidden parts are never stored");
		const map = lessonMap(seen.course, seen.members);
		assert.deepEqual(map.get("dot-product")?.done.sort(), ["dana", "raz"]);
	});

	it("reads others' progress only from processes already running", async () => {
		paused = new Set([lee]);
		bridgeCalls.length = 0;
		await view(ADMIN_ID, groupId);
		const leeCall = bridgeCalls.find((c) => c.user === "lee");
		assert.equal(leeCall?.start, false, "a paused friend isn't woken up");
		assert.equal(bridgeCalls.find((c) => c.user === "raz")?.start, true);
		paused = new Set();
	});

	it("hiding something removes it from the group", async () => {
		assert.equal((await ask(dana, "PUT", [groupId, "me"], { show: { progress: false } })).status, 200);
		const seen = (await ask(ADMIN_ID, "GET", [groupId])).body.group as GroupView;
		assert.equal(seen.members.find((m) => m.username === "dana")!.snapshot?.progress, undefined);
		const stored = JSON.parse(fs.readFileSync(path.join(root, "groups", `${groupId}.json`), "utf-8")) as { members: Array<{ accountId: string; snapshot?: { progress?: unknown } }> };
		assert.equal(stored.members.find((m) => m.accountId === dana)!.snapshot?.progress, undefined, "and from the file");
		await ask(dana, "PUT", [groupId, "me"], { show: { progress: true, study: true, exams: true } });
	});

	it("shares an exam: the same questions for everyone, answers never in the group's view", async () => {
		const razRoot = dirs.get(ADMIN_ID)!;
		const at = new Date(now).toISOString();
		const razExam = writeExam({ id: newExamId(), createdAt: at, updatedAt: at, source: { kind: "course", courseId: razCourseId, title: "Transformers" }, questionCount: 3, minutes: 20, status: "ready", questions: QUESTIONS as never, answers: {} }, razRoot);
		const posted = await ask(ADMIN_ID, "POST", [groupId, "exams"], { examId: razExam.id });
		assert.equal(posted.status, 201, JSON.stringify(posted.body));
		assert.equal(posted.body.pending, false);
		assert.equal((await ask(ADMIN_ID, "POST", [groupId, "exams"], { examId: razExam.id })).status, 409, "once only");

		const seen = await view(dana, groupId);
		assert.doesNotMatch(JSON.stringify(seen), /SECRET/);
		const groupExam = seen.exams[0]!;
		assert.equal(groupExam.questionCount, 3);
		const took = await ask(dana, "POST", [groupId, "exams", groupExam.id, "take"]);
		assert.equal(took.status, 201, JSON.stringify(took.body));
		const danaExam = readExam(took.body.examId as string, dirs.get(dana)!)!;
		assert.equal(danaExam.status, "ready");
		assert.deepEqual(danaExam.questions.map((q) => q.prompt), QUESTIONS.map((q) => q.prompt));
		assert.equal(danaExam.group?.by, "raz");
		assert.equal(danaExam.source.kind === "course" && danaExam.source.courseId, seen.yourCourseId);
		assert.equal((await ask(dana, "POST", [groupId, "exams", groupExam.id, "take"])).body.examId, danaExam.id, "taking again opens the same one");

		// Dana finishes; her score shows to the group.
		writeExam({ ...danaExam, status: "graded", result: { score: 80, grades: [], summary: "", weakSpotIds: [], gradedAt: at } }, dirs.get(dana)!);
		await view(dana, groupId);
		const after = await view(ADMIN_ID, groupId);
		assert.deepEqual(after.exams[0]!.scores.map((s) => [s.username, s.score]), [["dana", 80]]);
	});

	it("posts an exam that's still being written, and fills it in once it's ready", async () => {
		const danaRoot = dirs.get(dana)!;
		const me = (await ask(dana, "GET", [groupId])).body.group as GroupView;
		const at = new Date(now).toISOString();
		const writing = writeExam({ id: newExamId(), createdAt: at, updatedAt: at, source: { kind: "course", courseId: me.yourCourseId!, title: "Transformers: Attention" }, questionCount: 5, minutes: 10, status: "generating", questions: [], answers: {} }, danaRoot);
		const posted = await ask(dana, "POST", [groupId, "exams"], { examId: writing.id });
		assert.equal(posted.body.pending, true);
		assert.equal((await ask(lee, "POST", [groupId, "exams", posted.body.examId as string, "take"])).status, 409);
		writeExam({ ...writing, status: "ready", questions: QUESTIONS as never }, danaRoot);
		await view(dana, groupId);
		const seen = await view(lee, groupId);
		assert.equal(seen.exams.find((e) => e.id === posted.body.examId)?.pending, false);
	});

	it("refuses an exam on another course", async () => {
		const razRoot = dirs.get(ADMIN_ID)!;
		const other = createCourse("Other", "chat_other", razRoot);
		const at = new Date(now).toISOString();
		const exam = writeExam({ id: newExamId(), createdAt: at, updatedAt: at, source: { kind: "course", courseId: other.id, title: "Other" }, questionCount: 3, minutes: 20, status: "ready", questions: QUESTIONS as never, answers: {} }, razRoot);
		assert.equal((await ask(ADMIN_ID, "POST", [groupId, "exams"], { examId: exam.id })).status, 400);
	});

	it("keeps notes, which only their author or the organizer removes", async () => {
		const note = await ask(dana, "POST", [groupId, "notes"], { text: "<script>alert(1)</script> the 3b1b video helped", lessonId: "dot-product" });
		assert.equal(note.status, 201);
		assert.equal((await ask(lee, "DELETE", [groupId, "notes", note.body.noteId as string])).status, 403);
		assert.equal((await ask(dana, "POST", [groupId, "notes"], { text: "x".repeat(1001) })).status, 400);
		const seen = (await ask(lee, "GET", [groupId])).body.group as GroupView;
		assert.equal(seen.notes[0]!.by, "dana");
		assert.equal(seen.notes[0]!.lessonId, "dot-product");
		assert.equal((await ask(ADMIN_ID, "DELETE", [groupId, "notes", note.body.noteId as string])).status, 200);
	});

	it("lets only the organizer rename, set a date, make a new link and remove people", async () => {
		assert.equal((await ask(dana, "PUT", [groupId], { name: "Mine now" })).status, 403);
		assert.equal((await ask(dana, "POST", [groupId, "link"])).status, 403);
		assert.equal((await ask(dana, "DELETE", [groupId, "members", lee])).status, 403);
		assert.equal((await ask(dana, "DELETE", [groupId])).status, 403);
		assert.equal((await ask(ADMIN_ID, "PUT", [groupId], { targetDate: "2027-02-30" })).status, 400);
		assert.equal((await ask(ADMIN_ID, "PUT", [groupId], { name: "Attention club", targetDate: "2027-03-01" })).status, 200);
		const link = await ask(ADMIN_ID, "POST", [groupId, "link"]);
		assert.notEqual(String(link.body.joinUrl).split("#")[1], token);
		assert.equal((await ask(lee, "POST", ["join"], { token })).status, 404, "the old link stops");
		const seen = (await ask(dana, "GET", [groupId])).body.group as GroupView;
		assert.equal(seen.joinUrl, undefined, "only the organizer sees the link");
		assert.equal(seen.name, "Attention club");
		assert.equal((await ask(ADMIN_ID, "DELETE", [groupId, "members", lee])).status, 200);
		assert.equal((await ask(lee, "GET", [groupId])).status, 404);
	});

	it("passes the organizer on when they leave, and drops removed accounts", async () => {
		assert.equal((await ask(ADMIN_ID, "POST", [groupId, "leave"])).status, 200);
		const seen = (await ask(dana, "GET", [groupId])).body.group as GroupView;
		assert.equal(seen.organizer, true);
		assert.deepEqual(seen.members.map((m) => m.username), ["dana"]);
		const danaWho = who(dana);
		accounts.remove(dana);
		assert.equal((await api.handle({ method: "GET", parts: [groupId], body: {}, who: danaWho })).status, 404, "a removed account is in no group");
	});
});
