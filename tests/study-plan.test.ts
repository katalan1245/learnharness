/** The study plan (docs/study-plan.md): the pure schedule, the store, the
 *  HTTP handlers, the Progress payload and the daily reminder's lesson. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-study-plan-"));
process.env.LH_DATA_DIR = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const core = await import("../src/core/study-plan.ts");
const { buildStudyPlan, checkStudyPlanInput, fillDays, interleave, planLessonToday, planStateLine, studyDaysBetween, suggestDate } = core;
type Settings = import("../src/core/study-plan.ts").StudyPlanSettings;
type CourseIn = import("../src/core/study-plan.ts").PlanCourseInput;
const { readStudyPlan, studyPlanFile } = await import("../src/store/study-plan.ts");
const { handleStudyPlanDelete, handleStudyPlanGet, handleStudyPlanPut, readWeakSpots, saveStudyPlan, studyPlanView } = await import("../src/server/study-plan.ts");
const { progressPayload } = await import("../src/server/progress.ts");
const { nextLessonForReminder } = await import("../src/server/reminders.ts");
const { applyCoursePlan, changeCourse, createCourse } = await import("../src/store/courses.ts");
const { stores } = await import("../src/server/stores.ts");
const { studyTimeFile } = await import("../src/store/study-time.ts");

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6] as const;
const WEEKDAYS = [0, 1, 2, 3, 4] as const;

function settings(over: Partial<Settings> = {}): Settings {
	return { version: 1, goal: "", courseIds: ["c1"], targetDate: "2027-01-10", studyDays: [...EVERY_DAY], startDay: "2027-01-04", createdAt: "", updatedAt: "", ...over };
}
function course(id: string, lessons: Array<[string, number, CourseIn["lessons"][number]["status"]?, string?]>, title = id.toUpperCase()): CourseIn {
	return { id, title, status: "active", lessons: lessons.map(([lid, min, status = "todo", doneDay]) => ({ id: lid, title: `Lesson ${lid}`, kind: "teach", estMinutes: min, status, ...(doneDay ? { doneDay } : {}) })) };
}
const lessonIds = (items: ReadonlyArray<{ kind: string }>) => items.filter((i) => i.kind === "lesson").map((i) => (i as unknown as { lessonId: string }).lessonId);

describe("study plan rules", () => {
	it("counts study days between two dates", () => {
		// 2027-01-04 is a Monday.
		assert.deepEqual(studyDaysBetween("2027-01-04", "2027-01-10", WEEKDAYS), ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"]);
		assert.equal(studyDaysBetween("2027-01-04", "2027-01-10", [5, 6]).length, 2);
		assert.deepEqual(studyDaysBetween("2027-01-04", "2027-01-10", []), []);
	});

	it("interleaves courses by their own pace", () => {
		const q = interleave([
			{ course: course("a", []), lessons: course("a", [["a1", 30], ["a2", 30]]).lessons },
			{ course: course("b", []), lessons: course("b", [["b1", 20], ["b2", 20], ["b3", 20], ["b4", 20]]).lessons },
		]);
		assert.deepEqual(q.map((i) => i.lessonId), ["b1", "a1", "b2", "b3", "a2", "b4"]);
	});

	it("spreads lessons evenly without splitting them, first one on the first day", () => {
		const q = interleave([{ course: course("a", []), lessons: course("a", [["1", 30], ["2", 30], ["3", 30], ["4", 90]]).lessons }]);
		const ids = (m: Map<string, Array<{ lessonId: string }>>) => [...m.values()].map((items) => items.map((i) => i.lessonId));
		assert.deepEqual(ids(fillDays(q, ["d1", "d2", "d3"])), [["1", "2"], ["3", "4"], []]);
		assert.deepEqual(ids(fillDays(q.slice(0, 3), ["d1", "d2", "d3", "d4", "d5"])), [["1"], ["2"], [], ["3"], []]);
		assert.deepEqual(ids(fillDays(q, ["d1"])), [["1", "2", "3", "4"]]);
	});

	it("suggests the date that fits about an hour a study day", () => {
		assert.equal(suggestDate("2027-01-04", 300, EVERY_DAY), "2027-01-08");
		assert.equal(suggestDate("2027-01-04", 300, WEEKDAYS), "2027-01-08");
		assert.equal(suggestDate("2027-01-04", 360, WEEKDAYS), "2027-01-11");
	});

	it("checks the learner's choices", () => {
		const known = new Set(["c1"]);
		assert.ok(checkStudyPlanInput({ courseIds: ["c1"], targetDate: "2027-02-01", studyDays: [4, 0, 0] }, "2027-01-04", known).ok);
		const bad = checkStudyPlanInput({ courseIds: ["nope"], targetDate: "2026-12-01", studyDays: [] }, "2027-01-04", known);
		assert.equal(bad.ok, false);
		if (!bad.ok) {
			assert.ok(bad.problems.some((p) => /no course "nope"/.test(p)));
			assert.ok(bad.problems.some((p) => /in the past/.test(p)));
			assert.ok(bad.problems.some((p) => /study day/.test(p)));
		}
		const none = checkStudyPlanInput({ targetDate: "2027-02-30" }, "2027-01-04", known);
		assert.equal(none.ok, false);
	});
});

describe("buildStudyPlan", () => {
	const lessons: Array<[string, number]> = [["1", 30], ["2", 30], ["3", 30], ["4", 30], ["5", 30], ["6", 30], ["7", 30]];

	it("spreads lessons evenly over the study days up to the date", () => {
		const view = buildStudyPlan({ settings: settings(), today: "2027-01-04", courses: [course("c1", lessons)], cardsDue: { due: 12, minutes: 6 }, weakSpots: [] });
		assert.equal(view.studyDaysLeft, 7);
		assert.equal(view.minutesPerDay, 30);
		assert.equal(view.state, "on_track");
		assert.equal(view.lessonsLeft, 7);
		assert.equal(view.finishDay, "2027-01-10");
		assert.deepEqual(lessonIds(view.days[0]!.items), ["1"]);
		assert.deepEqual(view.days[0]!.items.find((i) => i.kind === "cards"), { kind: "cards", due: 12, minutes: 6 });
		assert.deepEqual(view.days[1]!.items.find((i) => i.kind === "cards"), { kind: "cards", due: null, minutes: null });
		assert.equal(planLessonToday(view)?.lessonId, "1");
	});

	it("a lesson done today stays on today and doesn't pull in the next one", () => {
		const c = course("c1", [["1", 30, "done", "2027-01-04"], ...lessons.slice(1)]);
		const view = buildStudyPlan({ settings: settings(), today: "2027-01-04", courses: [c], cardsDue: null, weakSpots: [] });
		assert.deepEqual(lessonIds(view.days[0]!.items), ["1"]);
		assert.equal((view.days[0]!.items[0] as { done: boolean }).done, true);
		assert.equal(planLessonToday(view), null, "today's work is done");
		assert.equal(view.state, "on_track");
		assert.deepEqual(lessonIds(view.days[1]!.items), ["2"]);
	});

	it("a missed day moves the work forward and says it's behind", () => {
		// Two days gone by, nothing done: five days left for seven lessons.
		const view = buildStudyPlan({ settings: settings(), today: "2027-01-06", courses: [course("c1", lessons)], cardsDue: null, weakSpots: [] });
		assert.equal(view.studyDaysLeft, 5);
		assert.equal(view.minutesPerDay, 42);
		assert.equal(view.state, "behind");
		assert.equal(view.daysDelta, -2);
		assert.equal(planStateLine(view), "About 2 days behind");
		assert.equal(view.finishDay, "2027-01-10");
	});

	it("ahead when lessons were finished early", () => {
		const c = course("c1", lessons.map(([id, m], i) => [id, m, i < 3 ? "done" : "todo", i < 3 ? "2027-01-04" : undefined] as [string, number, "done" | "todo", string?]));
		const view = buildStudyPlan({ settings: settings(), today: "2027-01-05", courses: [c], cardsDue: null, weakSpots: [] });
		assert.equal(view.state, "ahead");
		assert.equal(planStateLine(view), "About 2 days ahead");
	});

	it("too tight: says so and suggests a later date", () => {
		const big = course("c1", Array.from({ length: 10 }, (_, i) => [`l${i}`, 120] as [string, number]));
		const view = buildStudyPlan({ settings: settings({ targetDate: "2027-01-05" }), today: "2027-01-04", courses: [big], cardsDue: null, weakSpots: [] });
		assert.equal(view.state, "too_tight");
		assert.equal(view.minutesPerDay, 600);
		assert.equal(view.suggestedDate, "2027-01-23"); // 1200 min / 60 = 20 study days from the 4th
	});

	it("past the date: everything on the next study day, and a new date suggested", () => {
		const view = buildStudyPlan({ settings: settings({ targetDate: "2027-01-03", startDay: "2026-12-28" }), today: "2027-01-04", courses: [course("c1", lessons)], cardsDue: null, weakSpots: [] });
		assert.equal(view.state, "past_date");
		assert.ok(view.suggestedDate);
		assert.equal(lessonIds(view.days[0]!.items).length, 7);
	});

	it("a day off has no lessons and only mentions cards due", () => {
		const view = buildStudyPlan({ settings: settings({ studyDays: [...WEEKDAYS] }), today: "2027-01-09", courses: [course("c1", lessons)], cardsDue: { due: 3, minutes: 2 }, weakSpots: [] });
		assert.equal(view.todayIsStudyDay, false);
		assert.deepEqual(view.days[0]!.items.map((i) => i.kind), ["cards"]);
		assert.equal(planLessonToday(view), null);
		assert.equal(view.days[1]!.studyDay, false); // Sunday
		assert.deepEqual(lessonIds(view.days[2]!.items).length > 0, true); // Monday
	});

	it("schedules open weak spots, one a study day, oldest first", () => {
		const spots = [
			{ id: "w2", title: "Softmax scaling", examId: "e1", foundAt: "2027-01-03T10:00:00Z", courseId: "c1", lessonIds: ["3"] },
			{ id: "w1", title: "Dot products", examId: "e1", foundAt: "2027-01-02T10:00:00Z" },
			{ id: "w0", title: "Done one", examId: "e0", foundAt: "2027-01-01T10:00:00Z", resolvedAt: "2027-01-03T10:00:00Z" },
			{ id: "wx", title: "Other course", examId: "e2", foundAt: "2027-01-01T10:00:00Z", courseId: "zzz" },
		];
		const view = buildStudyPlan({ settings: settings(), today: "2027-01-04", courses: [course("c1", lessons)], cardsDue: null, weakSpots: spots });
		assert.equal(view.openWeakSpots, 2);
		const w = (n: number) => view.days[n]!.items.find((i) => i.kind === "weak-spot") as { id: string; lessonId?: string } | undefined;
		assert.equal(w(0)?.id, "w1");
		assert.equal(w(1)?.id, "w2");
		assert.equal(w(1)?.lessonId, "3");
		assert.equal(w(2), undefined);
	});

	it("done when no lessons are left", () => {
		const view = buildStudyPlan({ settings: settings(), today: "2027-01-06", courses: [course("c1", [["1", 30, "done", "2027-01-05"], ["2", 30, "skipped"]])], cardsDue: null, weakSpots: [] });
		assert.equal(view.state, "done");
		assert.equal(view.finishDay, null);
	});

	it("a deleted course shows as missing", () => {
		const view = buildStudyPlan({ settings: settings({ courseIds: ["c1", "gone"] }), today: "2027-01-04", courses: [course("c1", lessons)], cardsDue: null, weakSpots: [] });
		assert.deepEqual(view.courses.map((c) => c.missing ?? false), [false, true]);
	});
});

describe("study plan on the server", () => {
	const now = Date.parse("2027-01-04T09:00:00Z"); // a Monday
	fs.mkdirSync(path.dirname(studyTimeFile()), { recursive: true });
	fs.writeFileSync(studyTimeFile(), JSON.stringify({ version: 1, timeZone: "UTC", updatedAt: "", days: {} }));
	const chat = stores.chatStore.createChat("Course plan: Attention");
	const c = createCourse("Attention", chat.id);
	assert.ok(applyCoursePlan(c.id, {
		title: "Attention", summary: "s", intake: { goal: "g", background: "b", deadline: "2027-01-08" },
		modules: [{ id: "m", title: "M", goal: "g", lessons: [
			{ id: "l1", title: "Dot products", goal: "g", kind: "teach", estMinutes: 30 },
			{ id: "l2", title: "Softmax", goal: "g", kind: "teach", estMinutes: 30 },
			{ id: "l3", title: "Attention", goal: "g", kind: "teach", estMinutes: 30 },
		] }],
	}).ok);
	assert.ok(changeCourse(c.id, { action: "start" }).ok);

	it("no plan: null everywhere, and the reminder names the course's next lesson", () => {
		assert.equal(studyPlanView({ now }), null);
		assert.equal(progressPayload({ now, timeZone: "UTC", flashcardsEnabled: false }).studyPlan, null);
		assert.equal(nextLessonForReminder(undefined, now, "UTC")?.lessonId, "l1");
	});

	it("saves, reads back and shows on Progress", () => {
		const bad = saveStudyPlan({ courseIds: ["nope"], targetDate: "2027-01-06" }, { now, timeZone: "UTC" });
		assert.equal(bad.ok, false);
		assert.ok(saveStudyPlan({ goal: " Ready ", courseIds: [c.id], targetDate: "2027-01-06", studyDays: [0, 1, 2, 3, 4] }, { now, timeZone: "UTC" }).ok);
		const stored = readStudyPlan();
		assert.equal(stored?.goal, "Ready");
		assert.equal(stored?.startDay, "2027-01-04");
		assert.ok(fs.existsSync(studyPlanFile()));
		const view = progressPayload({ now, timeZone: "UTC", flashcardsEnabled: false }).studyPlan!;
		assert.equal(view.minutesPerDay, 30);
		assert.deepEqual(lessonIds(view.days[0]!.items), ["l1"]);
		assert.deepEqual(lessonIds(view.days[2]!.items), ["l3"]);
	});

	it("the reminder names today's plan lesson, and none on a day off", () => {
		assert.equal(nextLessonForReminder(undefined, now, "UTC")?.lessonId, "l1");
		assert.ok(changeCourse(c.id, { action: "lesson-done", lessonId: "l1" }).ok);
		const saturday = Date.parse("2027-01-09T09:00:00Z");
		assert.ok(saveStudyPlan({ courseIds: [c.id], targetDate: "2027-01-20", studyDays: [0, 1, 2, 3, 4] }, { now: saturday, timeZone: "UTC" }).ok);
		assert.equal(nextLessonForReminder(undefined, saturday, "UTC"), null);
	});

	it("reads exam weak spots tolerantly", () => {
		assert.deepEqual(readWeakSpots(), []);
		fs.mkdirSync(path.join(root, "exams"), { recursive: true });
		fs.writeFileSync(path.join(root, "exams", "weak-spots.json"), JSON.stringify({ version: 1, spots: [
			{ id: "w1", title: "Softmax", detail: "Forgot the scaling.", examId: "e1", foundAt: "2027-01-03T10:00:00Z", courseId: c.id, lessonIds: ["l2"] },
			{ id: 5, title: "broken" },
		] }));
		assert.deepEqual(readWeakSpots().map((w) => w.id), ["w1"]);
		fs.writeFileSync(path.join(root, "exams", "weak-spots.json"), "not json");
		assert.deepEqual(readWeakSpots(), []);
	});

	it("HTTP: GET lists courses, PUT validates and saves, DELETE removes", async () => {
		const get = await (await handleStudyPlanGet(new Request("http://x/api/study-plan?tz=UTC"))).json() as { plan: unknown; courses: Array<{ id: string; deadline?: string }> };
		assert.ok(get.plan);
		assert.deepEqual(get.courses.map((x) => [x.id, x.deadline]), [[c.id, "2027-01-08"]]);
		const bad = await handleStudyPlanPut(new Request("http://x/api/study-plan", { method: "PUT", body: JSON.stringify({ courseIds: [], targetDate: "x" }) }));
		assert.equal(bad.status, 400);
		const res = await handleStudyPlanPut(new Request("http://x/api/study-plan", { method: "PUT", body: JSON.stringify({ courseIds: [c.id], targetDate: "2099-01-01", studyDays: [5, 6], timeZone: "UTC" }) }));
		assert.equal(res.status, 400, "more than three years away");
		const ok = await handleStudyPlanPut(new Request("http://x/api/study-plan", { method: "PUT", body: JSON.stringify({ courseIds: [c.id], targetDate: "2028-01-01", studyDays: [5, 6], timeZone: "UTC" }) }));
		assert.equal(ok.status, 200);
		assert.deepEqual(readStudyPlan()?.studyDays, [5, 6]);
		assert.equal((await handleStudyPlanDelete()).status, 200);
		assert.equal(readStudyPlan(), null);
	});
});
