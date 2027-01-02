/** The Progress dashboard (docs/archive/night-plan.md, group C): the study-time
 *  rules, the store, the Flashcards mirror, and the assembled payload. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { after, describe, it, mock } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-progress-"));
process.env.LH_DATA_DIR = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const core = await import("../src/core/study-time.ts");
const { activeCredit, addDays, calendarLevel, calendarWeeks, dayKeyIn, formatStudyTime, isStudyPath, minuteOfDayIn, reviewMinutes, streaks, weekStartOf, ACTIVE_IDLE_MS } = core;
const { addStudyTime, readStudyTime, studyTimeFile } = await import("../src/store/study-time.ts");
const { flashcardIsDue, flashcardStudyDay, flashcardsDue, flashcardsFile, readFlashcardsRecord } = await import("../src/server/flashcard-stats.ts");
const { handleStudyHeartbeat, progressPayload, studiedToday, weeklySummary } = await import("../src/server/progress.ts");
const { applyCoursePlan, changeCourse, createCourse } = await import("../src/store/courses.ts");
const { stores } = await import("../src/server/stores.ts");
const scheduler = createRequire(import.meta.url)("../plugins/flashcards/src/scheduler.cjs") as {
	studyDay(now: number, startHour?: number): string;
	isDue(schedule: unknown, now?: number, startHour?: number): boolean;
};

const MIN = 60;

describe("study-time rules", () => {
	it("days are calendar days in the learner's zone", () => {
		const t = Date.parse("2027-01-01T23:30:00Z");
		assert.equal(dayKeyIn(t, "UTC"), "2027-01-01");
		assert.equal(dayKeyIn(t, "Asia/Jerusalem"), "2027-01-02");
		assert.equal(dayKeyIn(t, "America/Los_Angeles"), "2027-01-01");
		assert.equal(minuteOfDayIn(t, "UTC"), 23 * 60 + 30);
		assert.equal(addDays("2027-03-01", -1), "2027-02-28");
	});

	it("weeks start on Monday", () => {
		assert.equal(weekStartOf("2027-01-01"), "2026-12-28"); // a Friday
		assert.equal(weekStartOf("2026-12-28"), "2026-12-28");
		assert.equal(weekStartOf("2027-01-03"), "2026-12-28"); // Sunday closes the week
	});

	it("a streak day is 10 minutes or more", () => {
		const days = { "2026-12-29": 10 * MIN, "2026-12-30": 9 * MIN + 59, "2026-12-31": 25 * MIN };
		assert.deepEqual(streaks(days, "2026-12-31"), { current: 1, best: 1, todayCounts: true });
	});

	it("today stays open: yesterday's run is current until today ends", () => {
		const days = { "2026-12-29": 600, "2026-12-30": 600, "2026-12-31": 600 };
		assert.deepEqual(streaks(days, "2027-01-01"), { current: 3, best: 3, todayCounts: false });
		assert.deepEqual(streaks({ ...days, "2027-01-01": 600 }, "2027-01-01"), { current: 4, best: 4, todayCounts: true });
		assert.equal(streaks(days, "2027-01-02").current, 0, "a missed day breaks it");
	});

	it("best streak is the longest run ever", () => {
		const days = { "2026-11-01": 700, "2026-11-02": 700, "2026-11-03": 700, "2026-11-04": 700, "2026-12-31": 700 };
		assert.deepEqual(streaks(days, "2027-01-01"), { current: 1, best: 4, todayCounts: false });
	});

	it("counts only active time: in front, a study place, input in the last 2 minutes", () => {
		const t0 = 1_000_000;
		assert.equal(activeCredit({ settledAt: t0, lastInputAt: t0 }, t0 + 30_000, true), 30_000);
		assert.equal(activeCredit({ settledAt: t0, lastInputAt: t0 }, t0 + 30_000, false), 0, "not in front / not a study place");
		assert.equal(activeCredit({ settledAt: t0, lastInputAt: t0 }, t0 + 5 * 60_000, true), ACTIVE_IDLE_MS, "idle after 2 minutes");
		assert.equal(activeCredit({ settledAt: t0 + 3 * 60_000, lastInputAt: t0 }, t0 + 4 * 60_000, true), 0, "already idle");
		assert.equal(activeCredit({ settledAt: t0, lastInputAt: -Infinity }, t0 + 60_000, true), 0, "never touched");
		assert.equal(activeCredit({ settledAt: t0, lastInputAt: t0 + 10_000 }, t0 + 20_000, true), 10_000, "counts from the input");
	});

	it("study places: sessions and the Flashcards review", () => {
		assert.ok(isStudyPath("/chat/c_123"));
		assert.ok(isStudyPath("/plugins/flashcards/library"));
		for (const p of ["/", "/chat/new", "/courses", "/progress", "/settings", "/plugins/drawing-pad/x", null]) assert.ok(!isStudyPath(p), String(p));
	});

	it("the calendar is 12 Monday-first weeks ending with this one", () => {
		const weeks = calendarWeeks({ "2027-01-01": 900 }, "2027-01-01");
		assert.equal(weeks.length, 12);
		assert.ok(weeks.every((w) => w.length === 7));
		assert.equal(weeks[0]![0]!.day, "2026-10-12");
		const last = weeks[11]!;
		assert.equal(last[0]!.day, "2026-12-28");
		assert.deepEqual(last[4], { day: "2027-01-01", seconds: 900, future: false });
		assert.equal(last[5]!.future, true);
		assert.deepEqual([0, 60, 600, 1800, 3600].map(calendarLevel), [0, 1, 2, 3, 4]);
	});

	it("formats time and review minutes", () => {
		assert.equal(formatStudyTime(59), "0 min");
		assert.equal(formatStudyTime(45 * MIN), "45 min");
		assert.equal(formatStudyTime(80 * MIN), "1 h 20 min");
		assert.equal(formatStudyTime(120 * MIN), "2 h");
		assert.equal(reviewMinutes(12), 6, "12 cards · about 6 min");
		assert.equal(reviewMinutes(1), 1);
		assert.equal(reviewMinutes(0), 0);
	});
});

describe("study-time store", () => {
	const now = Date.parse("2027-01-01T12:00:00Z");
	it("adds heartbeats per day and keeps the zone", () => {
		assert.deepEqual(readStudyTime().days, {});
		assert.equal(addStudyTime([{ day: "2027-01-01", seconds: 60 }], "Europe/Paris", now).ok, true);
		assert.equal(addStudyTime([{ day: "2027-01-01", seconds: 45.4 }, { day: "2026-12-31", seconds: 30 }], "Europe/Paris", now).ok, true);
		const record = readStudyTime();
		assert.deepEqual(record.days, { "2027-01-01": 105, "2026-12-31": 30 });
		assert.equal(record.timeZone, "Europe/Paris");
		assert.ok(fs.existsSync(studyTimeFile()));
	});

	it("refuses days far from today, bad seconds and long lists, and caps an entry", () => {
		assert.equal(addStudyTime([{ day: "2026-12-01", seconds: 60 }], null, now).ok, false);
		assert.equal(addStudyTime([{ day: "2027-01-05", seconds: 60 }], null, now).ok, false);
		assert.equal(addStudyTime([{ day: "2027-01-01", seconds: -5 }], null, now).ok, false);
		assert.equal(addStudyTime([{ day: "2027-02-30", seconds: 5 }], null, now).ok, false);
		assert.equal(addStudyTime([], null, now).ok, false);
		assert.equal(addStudyTime(Array(5).fill({ day: "2027-01-01", seconds: 1 }), null, now).ok, false);
		const before = readStudyTime().days["2027-01-02"] ?? 0;
		assert.equal(addStudyTime([{ day: "2027-01-02", seconds: 99_999 }], "Not/AZone", now).ok, true);
		assert.equal(readStudyTime().days["2027-01-02"], before + 15 * 60);
		assert.equal(readStudyTime().timeZone, "Europe/Paris", "an invalid zone is ignored");
	});

	it("the heartbeat route answers 400 on bad input", async () => {
		const bad = await handleStudyHeartbeat(new Request("http://x/api/progress/heartbeat", { method: "POST", body: "nope" }));
		assert.equal(bad.status, 400);
		const today = dayKeyIn(Date.now(), "UTC");
		const ok = await handleStudyHeartbeat(new Request("http://x/api/progress/heartbeat", { method: "POST", body: JSON.stringify({ entries: [{ day: today, seconds: 1 }] }) }));
		assert.equal(ok.status, 200);
	});
});

describe("flashcards mirror", () => {
	it("matches the plugin's scheduler day and due rules", () => {
		const times = [Date.parse("2027-01-01T03:59:00"), Date.parse("2027-01-01T04:00:00"), Date.parse("2027-01-01T23:00:00")];
		for (const t of times) for (const h of [0, 4, 23]) assert.equal(flashcardStudyDay(t, h), scheduler.studyDay(t, h));
		const schedules = [
			{ state: 2, due: 0, dueDay: "2027-01-01" },
			{ state: 2, due: 0, dueDay: "2027-01-02" },
			{ state: 1, due: times[1]! - 1 },
			{ state: 3, due: times[1]! + 1 },
		];
		for (const s of schedules) for (const t of times) assert.equal(flashcardIsDue(s, t, 4), scheduler.isDue(s, t, 4), JSON.stringify(s));
	});

	it("counts due like the deck view: live, not new, with a card", () => {
		const now = Date.parse("2027-01-01T12:00:00");
		const card = (id: string, origin: string, schedule: { state: number; due: number; dueDay?: string }, deleted = false) => ({ id, origin, cues: [{ deleted }], schedule });
		const record = {
			version: 1, settings: { dayStart: 4 }, reviews: [],
			propositions: {
				a: card("a", "graph", { state: 2, due: 0, dueDay: "2026-12-30" }),
				b: card("b", "graph", { state: 2, due: 0, dueDay: "2026-12-30" }), // archived: not in the graph
				c: card("c", "manual", { state: 1, due: now - 1 }),
				d: card("d", "file", { state: 0, due: 0 }), // new
				e: card("e", "manual", { state: 1, due: now - 1 }, true), // no card left
				f: card("f", "manual", { state: 2, due: 0, dueDay: "2027-01-09" }), // later
			},
		};
		assert.equal(flashcardsDue(record, new Set(["a"]), now), 2);
	});
});

describe("progress payload", () => {
	const now = Date.parse("2027-01-01T12:00:00Z"); // a Friday
	it("assembles time, streak, cards, courses and topics; the reminders' reads agree", () => {
		// Study time: Mon–Thu 10+ min, Friday 5 so far (on top of the store tests' data).
		fs.writeFileSync(studyTimeFile(), JSON.stringify({ version: 1, timeZone: "UTC", updatedAt: "", days: { "2026-12-28": 700, "2026-12-29": 700, "2026-12-30": 700, "2026-12-31": 700, "2027-01-01": 300 } }));
		// A course with one lesson done this week.
		const chat = stores.chatStore.createChat("Course plan: Attention");
		const course = createCourse("Attention", chat.id);
		assert.ok(applyCoursePlan(course.id, {
			title: "Attention", summary: "s", intake: { goal: "g", background: "b" },
			modules: [{ id: "m", title: "M", goal: "g", lessons: [
				{ id: "l1", title: "Dot products", goal: "g", kind: "teach", estMinutes: 30 },
				{ id: "l2", title: "Softmax", goal: "g", kind: "teach", estMinutes: 30 },
			] }],
		}).ok);
		assert.ok(changeCourse(course.id, { action: "start" }).ok);
		// The lesson is marked done "now" (the test's Friday), not on the real clock,
		// or the test breaks once the real date leaves that week.
		mock.timers.enable({ apis: ["Date"], now });
		try {
			assert.ok(changeCourse(course.id, { action: "lesson-done", lessonId: "l1" }).ok);
		} finally {
			mock.timers.reset();
		}
		// Flashcards: one due card, two reviews this week (one today), one old.
		fs.mkdirSync(path.dirname(flashcardsFile()), { recursive: true });
		fs.writeFileSync(flashcardsFile(), JSON.stringify({
			version: 1, revision: 1, decks: [], batches: [], settings: { dayStart: 4 },
			propositions: { p: { id: "p", origin: "manual", cues: [{}], schedule: { state: 1, due: now - 1000 } } },
			reviews: [{ at: now - 1000 }, { at: Date.parse("2026-12-29T10:00:00Z") }, { at: Date.parse("2026-12-20T10:00:00Z") }],
		}));
		assert.ok(readFlashcardsRecord());
		// The graph: three propositions born this week in one session, one older.
		const session = stores.chatStore.createChat("Attention basics");
		const node = (id: string, createdAt: string) => ({ id, name: id, statement: `${id} is true.`, aliases: [], createdAt, provenance: [{ chatId: session.id, messageId: "m1" }] });
		for (const [id, at] of [["n_1", "2026-12-30T10:00:00Z"], ["n_2", "2026-12-31T10:00:00Z"], ["n_3", "2027-01-01T09:00:00Z"], ["n_4", "2026-12-01T10:00:00Z"]]) stores.graphStore.appendNode(node(id!, at!) as never);

		const p = progressPayload({ now, timeZone: "UTC" });
		assert.equal(p.today, "2027-01-01");
		assert.equal(p.todaySeconds, 300);
		assert.equal(p.weekSeconds, 4 * 700 + 300);
		assert.deepEqual(p.streak, { current: 4, best: 4, todayCounts: false });
		assert.deepEqual(p.flashcards, { due: 1, dueMinutes: 1, reviewedToday: 1, reviewedThisWeek: 2 });
		assert.equal(p.courses.length, 1);
		assert.deepEqual({ ...p.courses[0], id: undefined }, { id: undefined, title: "Attention", status: "active", lessonsDone: 1, lessonsTotal: 2, doneThisWeek: 1, next: { lessonId: "l2", title: "Softmax" } });
		assert.equal(p.lessonsFinishedThisWeek, 1);
		assert.deepEqual(p.topics, [{ id: session.id, label: "Attention basics", added: 3 }]);
		assert.deepEqual(p.week, { weekStart: "2026-12-28", weekEnd: "2027-01-01", seconds: 3100, streak: 4, lessonsFinished: 1, cardsReviewed: 2, topics: p.topics });
		assert.equal(p.calendar.length, 12);

		assert.equal(progressPayload({ now, timeZone: "UTC", flashcardsEnabled: false }).flashcards, null);
		assert.deepEqual(weeklySummary({ now, timeZone: "UTC" }), p.week);
		assert.equal(studiedToday(now, "UTC"), false);
		assert.ok(addStudyTime([{ day: "2027-01-01", seconds: 300 }], "UTC", now).ok);
		assert.equal(studiedToday(now, "UTC"), true, "10 minutes today");
		assert.equal(studiedToday(now), true, "the stored zone when none is given");
	});
});
