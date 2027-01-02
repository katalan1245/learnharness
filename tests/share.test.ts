/** Sharing (docs/sharing.md): a course plan or card deck travels without
 *  anything private, a friend's copy is independent, share links live in
 *  the shared folder and only their maker can stop them, and files from
 *  another account are re-checked. Two accounts = two data dirs sharing
 *  one share folder, as under the front door. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { after, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-share-"));
const friendRoot = path.join(root, "friend");
const razRoot = path.join(root, "raz");
const shares = path.join(root, "shares");
process.env.LH_DATA_DIR = friendRoot;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { checkSharePackage, courseSharePackage, deckSharePackage, summarizeShare } = await import("../src/core/contracts/share.ts");
const { applyCoursePlan, changeCourse, createCourse, readCourse, listCourses } = await import("../src/store/courses.ts");
const { handleShareAction, handleShareGet, handleShareList, readShareLinks, shareDir } = await import("../src/server/share.ts");
const { PluginHostError } = await import("../src/server/plugin-host.ts");
const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
const { config } = await import("../proxy.ts");
type PlanInput = import("../src/core/contracts/course.ts").CoursePlanInput;
type PluginCall = import("../src/server/share.ts").PluginCall;

const require = createRequire(import.meta.url);
const { activate } = require("../plugins/flashcards/src/backend.cjs") as { activate: (ctx: unknown) => void };

function flashcards() {
	const handlers = new Map<string, (input: unknown) => unknown>();
	activate({
		dataDirectory: path.join(root, `plugin-${Math.random().toString(36).slice(2)}`), signal: new AbortController().signal,
		workers: { register: () => () => {}, list: () => [], get: () => { throw new Error("none"); }, subscribe: () => () => {}, wait: async () => {}, start: () => { throw new Error("no workers"); }, cancel: () => {} },
		learning: { graph: () => ({ propositions: [], chains: [], sessions: {}, fileSources: {} }) },
		inference: { catalog: async () => ({ slots: {}, models: [] }), complete: async () => { throw new Error("no model"); } },
		events: { emit() {} }, handle: (name: string, handler: (input: unknown) => unknown) => handlers.set(name, handler), cleanup: () => {},
	});
	const call: PluginCall = async (_id, operation, input) => {
		const handler = handlers.get(operation);
		if (!handler) throw new PluginHostError(404, `Unknown plugin operation: ${operation}`);
		return handler(input ?? {});
	};
	type View = { decks: { id: string; name: string; propositionIds: string[] }[]; propositions: { id: string; name: string; cues: { question: string; answer: string }[]; schedule: unknown }[]; reviews?: unknown[] };
	return { call, view: () => handlers.get("get-state")!({}) as View };
}

function plan(): PlanInput {
	return {
		title: "Transformers",
		summary: "From attention to a working model.",
		intake: { goal: "Read transformer papers", background: "PRIVATE-BACKGROUND", hoursPerWeek: 5, deadline: "2027-06-01" },
		modules: [
			{ id: "attention", title: "Attention", goal: "Explain attention", lessons: [
				{ id: "dot-product", title: "Dot-product attention", goal: "Derive it", kind: "teach", estMinutes: 45, resources: [{ type: "paper", title: "Attention Is All You Need", url: "https://arxiv.org/abs/1706.03762" }] },
				{ id: "multi-head", title: "Multi-head attention", goal: "Explain heads", kind: "teach", prereqs: ["dot-product"], estMinutes: 40 },
				{ id: "attention-check", title: "Checkpoint", goal: "Show it", kind: "checkpoint", prereqs: ["dot-product", "multi-head"], estMinutes: 30 },
			] },
			{ id: "model", title: "The model", goal: "Build one", lessons: [
				{ id: "build", title: "Build a tiny transformer", goal: "Implement it", kind: "project", prereqs: ["attention-check"], estMinutes: 120, exercises: "NumPy" },
			] },
		],
	};
}

/** Raz's course, started, with a lesson done (recap) and a saved paper copy. */
function razCourse() {
	const course = createCourse("Transformers", "chat_raz_planner", razRoot);
	assert.ok(applyCoursePlan(course.id, plan(), razRoot).ok);
	changeCourse(course.id, { action: "resource-saved", lessonId: "dot-product", url: "https://arxiv.org/abs/1706.03762", path: "/data/data/uploads/PRIVATE-PATH.pdf" }, razRoot);
	changeCourse(course.id, { action: "start" }, razRoot);
	changeCourse(course.id, { action: "lesson-done", lessonId: "dot-product", recap: "PRIVATE-RECAP", gaps: "PRIVATE-GAPS" }, razRoot);
	return readCourse(course.id, razRoot)!;
}

const raz = (extra: object = {}) => ({ env: { LH_SHARE_DIR: shares, LH_ACCOUNT_NAME: "raz" } as unknown as NodeJS.ProcessEnv, dataRoot: razRoot, ...extra });
const friend = (extra: object = {}) => ({ env: { LH_SHARE_DIR: shares } as unknown as NodeJS.ProcessEnv, dataRoot: friendRoot, ...extra });
const act = (body: unknown, options: object) => handleShareAction(new Request("http://lh/api/share", { method: "POST", body: JSON.stringify(body) }), options);

describe("what travels", () => {
	it("a course shares its plan only: no chats, progress, recaps, background, pace or saved paths", () => {
		const course = razCourse();
		const pkg = courseSharePackage(course, "raz")!;
		const text = JSON.stringify(pkg);
		for (const secret of ["PRIVATE", "chat_", "hoursPerWeek", "deadline", "status", "recap", "doneAt", "startedAt", "/data/"]) assert.doesNotMatch(text, new RegExp(secret), secret);
		assert.equal(pkg.kind, "course");
		assert.deepEqual(summarizeShare(pkg).counts, { modules: 2, lessons: 4, minutes: 235 });
		assert.equal(pkg.from, "raz");
	});

	it("a deck shares card names and text only, no schedules or reviews", async () => {
		const fc = flashcards();
		await fc.call("flashcards", "create-deck", { name: "Attention" });
		const deckId = fc.view().decks[0]!.id;
		const card = await fc.call("flashcards", "create-card", { requestId: "req-00000001", deckId, name: "Scaling", question: "Why 1/sqrt(d)?", answer: "Keeps softmax soft." }) as { propositionId: string };
		await fc.call("flashcards", "create-cue", { requestId: "req-00000002", propositionId: card.propositionId, question: "What is d?", answer: "Key size." });
		const pkg = deckSharePackage(fc.view(), deckId)!;
		assert.deepEqual(pkg.kind === "deck" && pkg.deck, { name: "Attention", cards: [{ name: "Scaling", cues: [{ question: "Why 1/sqrt(d)?", answer: "Keeps softmax soft." }, { question: "What is d?", answer: "Key size." }] }] });
		assert.doesNotMatch(JSON.stringify(pkg), /schedule|review|latestRating|propositionIds/);
	});

	it("a course with ids the plan checks don't allow still shares and opens", async () => {
		// Hand-made or hand-edited records can carry ids like "l_1" (the app's
		// own plans never do); sharing maps them to valid, unique ids.
		const course = razCourse();
		const lessons = course.plan!.modules.flatMap((m) => m.lessons);
		const rename = new Map([["dot-product", "Dot_Product"], ["multi-head", "dot-product"], ["attention-check", "check_1"], ["build", "a".repeat(60)]]);
		for (const l of lessons) { l.id = rename.get(l.id) ?? l.id; l.prereqs = l.prereqs.map((p) => rename.get(p) ?? p); }
		course.plan!.modules[0]!.id = "Module_A";
		course.plan!.modules[1]!.id = "check_1";
		const { writeCourse } = await import("../src/store/courses.ts");
		writeCourse(course, razRoot);
		const pkg = courseSharePackage(course)!;
		assert.ok(checkSharePackage(pkg).ok, JSON.stringify(checkSharePackage(pkg)));
		const shared = pkg.kind === "course" ? pkg.course : null;
		const ids = shared!.modules.flatMap((m) => [m.id, ...m.lessons.map((l) => l.id)]);
		assert.equal(new Set(ids).size, ids.length);
		const [first, second, check] = shared!.modules[0]!.lessons;
		assert.deepEqual([first!.prereqs, second!.prereqs, check!.prereqs], [[], [first!.id], [first!.id, second!.id]]);
		const made = await act({ action: "create", kind: "course", id: course.id }, raz());
		assert.equal(made.status, 201);
		const { link } = await made.json() as { link: { code: string } };
		assert.equal((await handleShareGet(link.code, friend())).status, 200);
		assert.equal((await act({ action: "import", code: link.code }, friend())).status, 201);
	});

	it("refuses to make a link that wouldn't open", async () => {
		const course = razCourse();
		course.plan!.modules[0]!.lessons[0]!.resources[0]!.url = "ftp://example.com/paper.pdf";
		const { writeCourse } = await import("../src/store/courses.ts");
		writeCourse(course, razRoot);
		const res = await act({ action: "create", kind: "course", id: course.id }, raz());
		assert.equal(res.status, 409);
		assert.match(((await res.json()) as { error: string }).error, /can't be shared as it is/);
	});

	it("re-checks untrusted files field by field and drops unknown fields", () => {
		const pkg = courseSharePackage(razCourse())!;
		const tampered = JSON.parse(JSON.stringify(pkg)) as Record<string, any>;
		tampered.course.modules[0].lessons[0].chatId = "chat_evil";
		tampered.course.modules[0].lessons[0].status = "done";
		tampered.extra = "x";
		const checked = checkSharePackage(tampered);
		assert.ok(checked.ok);
		assert.doesNotMatch(JSON.stringify(checked.ok && checked.pkg), /chat_evil|"status"|extra/);
		for (const bad of [null, [], "x", { format: "other" }, { ...pkg, version: 2 }, { ...pkg, kind: "paper" },
			{ ...pkg, course: { ...(pkg.kind === "course" ? pkg.course : {}), modules: [{ id: "m", title: "M", goal: "G", lessons: [{ id: "a", title: "A", goal: "G", kind: "teach", estMinutes: 10, resources: [{ type: "link", title: "x", url: "javascript:alert(1)" }] }] }] } },
			{ format: "learnharness-share", version: 1, kind: "deck", deck: { name: "D", cards: [{ name: "c", cues: [{ question: "", answer: "a" }] }] } },
		]) assert.equal(checkSharePackage(bad).ok, false, JSON.stringify(bad)?.slice(0, 80));
	});
});

describe("share links between two accounts", () => {
	it("Raz makes a link, the friend opens it and copies an independent course", async () => {
		const course = razCourse();
		const made = await act({ action: "create", kind: "course", id: course.id }, raz());
		assert.equal(made.status, 201);
		const { link, url } = await made.json() as { link: { code: string }; url: string };
		assert.equal(url, `/shared/${link.code}`);
		assert.ok(fs.existsSync(path.join(shares, `${link.code}.json`)));
		assert.equal(readShareLinks(razRoot).length >= 1, true);

		const seen = await (await handleShareGet(link.code, friend())).json() as { summary: { title: string; from: string }; mine: boolean };
		assert.equal(seen.summary.title, "Transformers");
		assert.equal(seen.summary.from, "raz");
		assert.equal(seen.mine, false);

		const copied = await act({ action: "import", code: link.code }, friend());
		assert.equal(copied.status, 201);
		const { imported } = await copied.json() as { imported: { kind: "course"; courseId: string } };
		const mine = readCourse(imported.courseId, friendRoot)!;
		assert.equal(mine.status, "review");
		assert.notEqual(mine.id, course.id);
		assert.notEqual(mine.planningChatId, course.planningChatId);
		assert.ok(mine.plan!.modules.flatMap((m) => m.lessons).every((l) => l.status === "todo" && !l.recap && !l.chatId && l.resources.every((r) => !r.path)));
		assert.doesNotMatch(JSON.stringify(mine), /PRIVATE/);
		assert.equal(mine.intake?.hoursPerWeek, undefined);
		// Independent: the friend's start doesn't touch Raz's course.
		changeCourse(mine.id, { action: "start" }, friendRoot);
		assert.equal(readCourse(course.id, razRoot)!.plan!.modules[0]!.lessons[1]!.status, "todo");
		assert.ok(listCourses(friendRoot).some((c) => c.id === mine.id));
	});

	it("only the maker can stop a link; a stopped link stops opening", async () => {
		const course = razCourse();
		const { link } = await (await act({ action: "create", kind: "course", id: course.id }, raz())).json() as { link: { code: string } };
		assert.equal((await act({ action: "stop", code: link.code }, friend())).status, 404);
		assert.equal((await handleShareGet(link.code, friend())).status, 200);
		assert.equal((await act({ action: "stop", code: link.code }, raz())).status, 200);
		assert.equal((await handleShareGet(link.code, friend())).status, 404);
		assert.equal((await act({ action: "import", code: link.code }, friend())).status, 404);
		assert.equal(readShareLinks(razRoot).some((l) => l.code === link.code), false);
	});

	it("refuses path tricks, junk files in the share folder and unknown actions", async () => {
		for (const code of ["../raz/share-links", "..%2f..", "short", ""]) assert.equal((await handleShareGet(code, friend())).status, 404);
		fs.mkdirSync(shares, { recursive: true });
		fs.writeFileSync(path.join(shares, "AAAAAAAAAAAAAAAAAAAAAAAA.json"), JSON.stringify({ format: "learnharness-share", version: 1, kind: "course", course: { title: "x" } }));
		assert.equal((await handleShareGet("AAAAAAAAAAAAAAAAAAAAAAAA", friend())).status, 404);
		assert.equal((await act({ action: "delete-everything" }, raz())).status, 400);
		assert.equal((await act({ action: "create", kind: "course", id: "course_nope" }, raz())).status, 404);
	});

	it("a deck copy gets new cards with a fresh schedule in the friend's Flashcards", async () => {
		const razCards = flashcards();
		await razCards.call("flashcards", "create-deck", { name: "Attention" });
		const deckId = razCards.view().decks[0]!.id;
		for (const [i, q] of ["Q1", "Q2", "Q3"].entries()) await razCards.call("flashcards", "create-card", { requestId: `req-0000010${i}`, deckId, name: `Card ${i}`, question: q, answer: `A${i}` });
		const { link } = await (await act({ action: "create", kind: "deck", id: deckId }, raz({ call: razCards.call }))).json() as { link: { code: string } };

		const friendCards = flashcards();
		await friendCards.call("flashcards", "create-deck", { name: "Attention" }); // a name clash
		const res = await act({ action: "import", code: link.code }, friend({ call: friendCards.call }));
		assert.equal(res.status, 201);
		const { imported } = await res.json() as { imported: { deckName: string; cards: number } };
		assert.deepEqual([imported.deckName, imported.cards], ["Attention (copy)", 3]);
		const view = friendCards.view();
		const copy = view.decks.find((d) => d.name === "Attention (copy)")!;
		assert.equal(copy.propositionIds.length, 3);
		assert.deepEqual(view.propositions.map((p) => p.cues[0]!.question).sort(), ["Q1", "Q2", "Q3"]);
		assert.equal(razCards.view().propositions.length, 3);
	});

	it("says so when Flashcards is off, and still lists courses", async () => {
		const off: PluginCall = async () => { throw new PluginHostError(409, "Plugin is disabled or unavailable"); };
		const res = await act({ action: "preview", kind: "deck", id: "x" }, raz({ call: off }));
		assert.equal(res.status, 409);
		assert.match(((await res.json()) as { error: string }).error, /Turn on the Flashcards plugin/);
		const list = await (await handleShareList(raz({ call: off }))).json() as { decks: unknown; courses: unknown[]; links: unknown[] };
		assert.equal(list.decks, null);
		assert.ok(list.courses.length > 0 && list.links.length > 0);
	});

	it("Clear all data stops every link you made", async () => {
		const { stopAllShareLinks } = await import("../src/server/share.ts");
		const course = razCourse();
		const { link } = await (await act({ action: "create", kind: "course", id: course.id }, raz())).json() as { link: { code: string } };
		stopAllShareLinks(razRoot, raz().env);
		assert.equal((await handleShareGet(link.code, friend())).status, 404);
		assert.deepEqual(readShareLinks(razRoot), []);
	});

	it("imports a downloaded share file", async () => {
		const pkg = courseSharePackage(razCourse())!;
		const res = await act({ action: "import", package: pkg }, friend());
		assert.equal(res.status, 201);
		assert.equal((await act({ action: "import", package: { format: "nope" } }, friend())).status, 400);
	});
});

describe("setup", () => {
	it("uses LH_SHARE_DIR, else the data dir", () => {
		assert.equal(shareDir({ LH_SHARE_DIR: "/data/shares" } as unknown as NodeJS.ProcessEnv, "/x"), "/data/shares");
		assert.equal(shareDir({} as NodeJS.ProcessEnv, "/x/data"), path.join("/x/data", "shares"));
	});

	it("every share route and page sits behind the sign-in proxy", () => {
		for (const url of ["/api/share", "/api/share/abc", "/share", "/shared/abc"]) assert.equal(unstable_doesMiddlewareMatch({ config, url }), true, url);
	});
});
