/** Daily reminders (docs/archive/night-plan.md, group B): back-off, timing, wording,
 *  the device store, the scheduler pass and the HTTP handlers. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-reminders-"));
process.env.LH_DATA_DIR = root;
delete process.env.LH_VAPID_PUBLIC_KEY;
delete process.env.LH_VAPID_PRIVATE_KEY;
delete process.env.LH_VAPID_SUBJECT;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { addDays } = await import("../src/core/study-time.ts");
const r = await import("../src/core/reminders.ts");
const store = await import("../src/store/reminders.ts");
const { studyTimeFile } = await import("../src/store/study-time.ts");
const server = await import("../src/server/reminders.ts");
const { applyCoursePlan, changeCourse, createCourse } = await import("../src/store/courses.ts");
const { flashcardsFile } = await import("../src/server/flashcard-stats.ts");
const { cloudPublicPath } = await import("../src/server/cloud-auth.ts");
const webpush = (await import("web-push")).default;
type Message = import("../src/core/reminders.ts").ReminderMessage;

const sub = (n: number) => ({ endpoint: `https://push.example.com/send/${n}`, keys: { p256dh: `p${n}`, auth: `a${n}` } });
function writeStudy(days: Record<string, number>, timeZone = "UTC") {
	fs.mkdirSync(path.dirname(studyTimeFile()), { recursive: true });
	fs.writeFileSync(studyTimeFile(), JSON.stringify({ version: 1, timeZone, updatedAt: "", days }));
}

describe("back-off", () => {
	it("levels by ignored days in a row", () => {
		assert.deepEqual([0, 1, 2, 5, 6, 12, 13, 40].map((n) => r.backoffFor(n).level),
			["daily", "daily", "every-2nd-day", "every-2nd-day", "twice-a-week", "twice-a-week", "weekly", "weekly"]);
	});

	it("ignored days count back from yesterday, not before reminders were turned on", () => {
		const days = { "2027-01-01": 600 };
		assert.equal(r.ignoredDaysBefore(days, "2027-01-05", "2026-12-01"), 3);
		assert.equal(r.ignoredDaysBefore(days, "2027-01-05", "2027-01-04"), 1);
		assert.equal(r.ignoredDaysBefore({ "2027-01-04": 599 }, "2027-01-05", "2027-01-01"), 4, "under 10 minutes is ignored");
	});

	it("a learner who never studies: daily, every 2nd day, twice a week, then weekly", () => {
		const start = "2027-01-04";
		let lastSentDay: string | null = null;
		const sent: number[] = [];
		for (let i = 0; i < 30; i++) {
			const today = addDays(start, i);
			const d = r.decideDaily({ days: {}, today, since: start, lastSentDay });
			if (d.send) { sent.push(i); lastSentDay = today; }
		}
		assert.deepEqual(sent, [0, 1, 3, 5, 9, 16, 23]);
		// At most two in any 7 days once twice-a-week starts.
		for (let i = 6; i < 30; i++) assert.ok(sent.filter((s) => s >= i && s < i + 7).length <= 2);
	});

	it("one study day puts it back to daily; a studied day gets none", () => {
		const start = "2027-01-04";
		const days: Record<string, number> = { [addDays(start, 24)]: 900 };
		assert.deepEqual(r.decideDaily({ days, today: addDays(start, 24), since: start, lastSentDay: addDays(start, 23) }), { send: false, reason: "studied", level: "weekly" });
		assert.deepEqual(r.decideDaily({ days, today: addDays(start, 25), since: start, lastSentDay: addDays(start, 23) }), { send: true, level: "daily" });
		assert.equal(r.decideDaily({ days, today: addDays(start, 25), since: start, lastSentDay: addDays(start, 25) }).send, false, "once a day");
	});
});

describe("timing and wording", () => {
	it("times and the window", () => {
		assert.ok(r.isReminderTime("19:00") && r.isReminderTime("07:05") && !r.isReminderTime("7:05") && !r.isReminderTime("24:00"));
		assert.equal(r.reminderMinute("19:30"), 1170);
		assert.equal(r.reminderWindowOpen(1139, "19:00"), false);
		assert.equal(r.reminderWindowOpen(1140, "19:00"), true);
		assert.equal(r.reminderWindowOpen(1140 + 180, "19:00"), true);
		assert.equal(r.reminderWindowOpen(1140 + 181, "19:00"), false, "too late: skipped, not sent at night");
		assert.ok(r.isSunday("2027-01-03") && !r.isSunday("2027-01-04"));
	});

	it("daily: cards due and the next lesson; a tap opens the review, else the lesson", () => {
		const lesson = { courseId: "course_a", courseTitle: "Transformers", lessonId: "l2", title: "Softmax" };
		assert.deepEqual(r.dailyMessage({ due: 12, minutes: 6 }, lesson), { title: "12 cards due · about 6 min", body: "Next lesson: Softmax (Transformers)", url: "/plugins/flashcards/library", tag: "lh-daily" });
		assert.deepEqual(r.dailyMessage({ due: 0, minutes: 0 }, lesson), { title: "Next lesson: Softmax", body: "Transformers", url: "/courses/course_a?lesson=l2", tag: "lh-daily" });
		assert.equal(r.dailyMessage({ due: 1, minutes: 1 }, null)?.title, "1 card due · about 1 min");
		assert.equal(r.dailyMessage(null, null), null, "nothing due, no lesson: none");
		assert.equal(r.dailyMessage({ due: 0, minutes: 0 }, null), null);
	});

	it("weekly summary", () => {
		const week = { weekStart: "2026-12-28", weekEnd: "2027-01-03", seconds: 8520, streak: 5, lessonsFinished: 1, cardsReviewed: 40, topics: [{ id: "a", label: "Attention", added: 4 }, { id: "b", label: "Priors", added: 1 }] };
		assert.deepEqual(r.weeklyMessage(week), { title: "Your week: 2 h 22 min studied", body: "5-day streak · 1 lesson · 40 cards reviewed\nGrew: Attention, Priors", url: "/progress", tag: "lh-weekly" });
		assert.equal(r.weeklyMessage({ ...week, seconds: 0, lessonsFinished: 0, cardsReviewed: 0 }), null, "an empty week sends nothing");
	});
});

describe("device store", () => {
	beforeEach(() => fs.rmSync(store.remindersFile(), { force: true }));

	it("saves, finds, keeps back-off on re-save, removes", () => {
		const first = store.saveReminderDevice({ subscription: sub(1), timeZone: "Asia/Jerusalem", label: "iPhone", today: "2027-01-01" });
		assert.ok(first.ok);
		assert.equal(first.ok && first.device.time, "19:00");
		store.markReminderDevice(first.ok ? first.device.id : "", { lastSentDay: "2027-01-02" });
		const again = store.saveReminderDevice({ subscription: { ...sub(1), keys: { p256dh: "new", auth: "new" } }, time: "08:30", timeZone: "Europe/Paris", today: "2027-01-05" });
		assert.ok(again.ok);
		const d = store.findReminderDevice(sub(1).endpoint)!;
		assert.deepEqual([d.time, d.timeZone, d.since, d.lastSentDay, d.label, d.subscription.keys.p256dh], ["08:30", "Europe/Paris", "2027-01-01", "2027-01-02", "iPhone", "new"]);
		assert.equal(store.listReminderDevices().length, 1);
		assert.equal((fs.statSync(store.remindersFile()).mode & 0o777).toString(8), "600");
		assert.ok(store.removeReminderDevice(sub(1).endpoint));
		assert.equal(store.findReminderDevice(sub(1).endpoint), null);
	});

	it("refuses bad subscriptions, zones and times", () => {
		assert.equal(store.saveReminderDevice({ subscription: { endpoint: "http://x/1", keys: { p256dh: "a", auth: "b" } }, timeZone: "UTC", today: "2027-01-01" }).ok, false);
		assert.equal(store.saveReminderDevice({ subscription: { endpoint: "https://x/1" }, timeZone: "UTC", today: "2027-01-01" }).ok, false);
		assert.equal(store.saveReminderDevice({ subscription: sub(2), timeZone: "Mars/Base", today: "2027-01-01" }).ok, false);
		assert.equal(store.saveReminderDevice({ subscription: sub(2), timeZone: "UTC", time: "25:00", today: "2027-01-01" }).ok, false);
	});
});

describe("scheduler pass", () => {
	beforeEach(() => fs.rmSync(store.remindersFile(), { force: true }));
	const fake = (outcome: "sent" | "gone" | "failed" = "sent") => {
		const sent: Array<{ endpoint: string; message: Message }> = [];
		return { sent, send: async (s: { endpoint: string }, message: Message) => { sent.push({ endpoint: s.endpoint, message }); return outcome; } };
	};

	it("sends once at the device's time in its zone, with cards and the lesson; survives a restart", async () => {
		writeStudy({});
		fs.mkdirSync(path.dirname(flashcardsFile()), { recursive: true });
		const now0 = Date.parse("2027-01-05T17:00:00Z"); // a Tuesday; 19:00 in Jerusalem
		const props = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, { id: `p${i}`, origin: "manual", cues: [{}], schedule: { state: 1, due: now0 - 1 } }]));
		fs.writeFileSync(flashcardsFile(), JSON.stringify({ version: 1, settings: { dayStart: 4 }, propositions: props, reviews: [] }));
		const chat = (await import("../src/server/stores.ts")).stores.chatStore.createChat("Course plan: T");
		const course = createCourse("Transformers", chat.id);
		applyCoursePlan(course.id, { title: "Transformers", summary: "s", intake: { goal: "g", background: "b" }, modules: [{ id: "m", title: "M", goal: "g", lessons: [{ id: "l1", title: "Attention", goal: "g", kind: "teach", estMinutes: 30 }] }] });
		changeCourse(course.id, { action: "start" });
		store.saveReminderDevice({ subscription: sub(1), timeZone: "Asia/Jerusalem", today: "2027-01-05" });
		store.saveReminderDevice({ subscription: sub(2), timeZone: "America/New_York", today: "2027-01-05" }); // 12:00 there

		const a = fake();
		await server.runReminderTick({ now: now0 - 60_000, send: a.send, flashcardsEnabled: true });
		assert.equal(a.sent.length, 0, "18:59: not yet");
		await server.runReminderTick({ now: now0, send: a.send, flashcardsEnabled: true });
		assert.deepEqual(a.sent.map((s) => s.endpoint), [sub(1).endpoint]);
		assert.deepEqual(a.sent[0]!.message, { title: "12 cards due · about 6 min", body: "Next lesson: Attention (Transformers)", url: "/plugins/flashcards/library", tag: "lh-daily" });
		// A restart: a fresh pass reads the saved state and does not send again.
		await server.runReminderTick({ now: now0 + 5 * 60_000, send: a.send, flashcardsEnabled: true });
		assert.equal(a.sent.length, 1);
		assert.equal(store.findReminderDevice(sub(1).endpoint)?.lastSentDay, "2027-01-05");
	});

	it("skips a studied day and a day with nothing to do", async () => {
		const now = Date.parse("2027-01-06T19:05:00Z"); // Wednesday
		store.saveReminderDevice({ subscription: sub(3), timeZone: "UTC", today: "2027-01-06" });
		writeStudy({ "2027-01-06": 600 });
		const a = fake();
		const reports = await server.runReminderTick({ now, send: a.send, flashcardsEnabled: true });
		assert.equal(a.sent.length, 0);
		assert.deepEqual(reports.map((x) => x.reason), ["studied"]);
		// Next day: not studied, but no cards (plugin off) and no active course.
		writeStudy({ "2027-01-06": 600 });
		fs.rmSync(path.join(root, "courses"), { recursive: true, force: true });
		const reports2 = await server.runReminderTick({ now: now + 86_400_000, send: a.send, flashcardsEnabled: false });
		assert.deepEqual(reports2.map((x) => x.reason), ["nothing-due"]);
		assert.equal(a.sent.length, 0);
	});

	it("Sunday: the weekly summary too, not counted for back-off; a gone device is forgotten", async () => {
		const sunday = Date.parse("2027-01-10T19:00:00Z");
		writeStudy({ "2027-01-04": 1200, "2027-01-05": 900 });
		store.saveReminderDevice({ subscription: sub(4), timeZone: "UTC", today: "2027-01-04" });
		const id = store.findReminderDevice(sub(4).endpoint)!.id;
		store.markReminderDevice(id, { lastSentDay: "2027-01-10", lastCheckedDay: "2027-01-10" });
		const a = fake();
		await server.runReminderTick({ now: sunday, send: a.send, flashcardsEnabled: false });
		assert.equal(a.sent.length, 1);
		assert.equal(a.sent[0]!.message.tag, "lh-weekly");
		assert.match(a.sent[0]!.message.title, /^Your week: 35 min studied$/);
		const d = store.findReminderDevice(sub(4).endpoint)!;
		assert.equal(d.lastWeeklyDay, "2027-01-10");
		assert.equal(d.lastSentDay, "2027-01-10", "the summary didn't touch the daily state");
		await server.runReminderTick({ now: sunday + 60_000, send: a.send, flashcardsEnabled: false });
		assert.equal(a.sent.length, 1, "once per Sunday");

		store.saveReminderDevice({ subscription: sub(5), timeZone: "UTC", today: "2027-01-04" });
		const gone = fake("gone");
		await server.runReminderTick({ now: Date.parse("2027-01-11T19:00:00Z"), send: gone.send, flashcardsEnabled: false });
		// No cards and no course: nothing was sent, so sub(5) stays; force a test send instead.
		const res = await server.handleReminderTest(new Request("http://x", { method: "POST", body: JSON.stringify({ endpoint: sub(5).endpoint }) }), gone.send);
		assert.equal(res.status, 410);
		assert.equal(store.findReminderDevice(sub(5).endpoint), null);
	});
});

describe("push setup and HTTP", () => {
	it("push keys come from the environment; missing keys leave push off", async () => {
		assert.equal(server.vapidConfig({}), null);
		const keys = webpush.generateVAPIDKeys(); // throwaway
		assert.equal(server.vapidConfig({ LH_VAPID_PUBLIC_KEY: keys.publicKey, LH_VAPID_PRIVATE_KEY: keys.privateKey, LH_VAPID_SUBJECT: "not-a-url" }), null);
		assert.deepEqual(server.vapidConfig({ LH_VAPID_PUBLIC_KEY: keys.publicKey, LH_VAPID_PRIVATE_KEY: keys.privateKey, LH_VAPID_SUBJECT: "mailto:owner@example.com" }), { publicKey: keys.publicKey, privateKey: keys.privateKey, subject: "mailto:owner@example.com" });
		const off = await server.handleRemindersGet().json() as { configured: boolean; publicKey: string | null };
		assert.deepEqual([off.configured, off.publicKey], [false, null]);
		const save = await server.handleReminderDeviceSave(new Request("http://x", { method: "PUT", body: JSON.stringify({ subscription: sub(9), timeZone: "UTC" }) }));
		assert.equal(save.status, 409, "can't turn on without keys");

		process.env.LH_VAPID_PUBLIC_KEY = keys.publicKey;
		process.env.LH_VAPID_PRIVATE_KEY = keys.privateKey;
		process.env.LH_VAPID_SUBJECT = "mailto:owner@example.com";
		try {
			const on = await server.handleRemindersGet().json() as { configured: boolean; publicKey: string };
			assert.deepEqual([on.configured, on.publicKey], [true, keys.publicKey]);
			const saved = await server.handleReminderDeviceSave(new Request("http://x", { method: "PUT", body: JSON.stringify({ subscription: sub(9), timeZone: "Europe/Paris", time: "07:45", label: "iPhone" }) }));
			assert.equal(saved.status, 200);
			const view = (await saved.json() as { device: Record<string, unknown> }).device;
			assert.deepEqual(Object.keys(view).sort(), ["id", "label", "scheduled", "time", "timeZone"], "keys never go back to the client");
			const lookup = await server.handleReminderDeviceLookup(new Request("http://x", { method: "POST", body: JSON.stringify({ endpoint: sub(9).endpoint }) }));
			assert.equal((await lookup.json() as { device: { time: string } }).device.time, "07:45");
			const bad = await server.handleReminderDeviceSave(new Request("http://x", { method: "PUT", body: JSON.stringify({ subscription: sub(9), timeZone: "UTC", time: "7pm" }) }));
			assert.equal(bad.status, 400);
			const ok = fake();
			const test = await server.handleReminderTest(new Request("http://x", { method: "POST", body: JSON.stringify({ endpoint: sub(9).endpoint }) }), ok.send);
			assert.equal(test.status, 200);
			assert.equal(ok.sent[0]!.message.title, "Reminders are on");
			const del = await server.handleReminderDeviceDelete(new Request("http://x", { method: "DELETE", body: JSON.stringify({ endpoint: sub(9).endpoint }) }));
			assert.equal(del.status, 200);
			assert.equal(store.findReminderDevice(sub(9).endpoint), null);
			const none = await server.handleReminderTest(new Request("http://x", { method: "POST", body: JSON.stringify({ endpoint: sub(9).endpoint }) }), ok.send);
			assert.equal(none.status, 404);
		} finally {
			delete process.env.LH_VAPID_PUBLIC_KEY;
			delete process.env.LH_VAPID_PRIVATE_KEY;
			delete process.env.LH_VAPID_SUBJECT;
		}
	});

	it("the service worker is public in cloud mode (its update checks may lack a session)", () => {
		assert.ok(cloudPublicPath("/sw.js"));
		const sw = fs.readFileSync(path.join(import.meta.dirname, "..", "public", "sw.js"), "utf8");
		// Its fetch handler only reads the offline review page the app saved (docs/offline-review.md).
		assert.ok(!/cache\.(put|add|addAll)\(|caches\.delete/.test(sw), "the service worker saves nothing itself");
	});
});

function fake(outcome: "sent" | "gone" | "failed" = "sent") {
	const sent: Array<{ endpoint: string; message: Message }> = [];
	return { sent, send: async (s: { endpoint: string }, message: Message) => { sent.push({ endpoint: s.endpoint, message }); return outcome; } };
}

describe("scheduled (one-off) reminders", () => {
	beforeEach(() => fs.rmSync(store.remindersFile(), { force: true }));
	const now = Date.parse("2027-01-06T10:00:00Z");
	const fake = (outcome: "sent" | "gone" | "failed" = "sent") => {
		const sent: Message[] = [];
		return { sent, send: async (_s: { endpoint: string }, message: Message) => { sent.push(message); return outcome; } };
	};

	it("the message: the note as the title, else what the daily reminder says, else 'Time to study'", () => {
		const daily = { title: "3 cards due · about 2 min", body: "Next lesson: A (B)", url: "/plugins/flashcards/library", tag: "lh-daily" };
		assert.deepEqual(r.scheduledMessage("x", " Exam prep ", daily), { title: "Exam prep", body: "3 cards due · about 2 min\nNext lesson: A (B)", url: "/plugins/flashcards/library", tag: "lh-scheduled-x" });
		assert.deepEqual(r.scheduledMessage("x", "", daily), { ...daily, tag: "lh-scheduled-x" });
		assert.equal(r.scheduledMessage("x", "", null).title, "Time to study");
	});

	it("store: adds in time order, refuses bad times and unknown devices, cancels", () => {
		store.saveReminderDevice({ subscription: sub(1), timeZone: "UTC", today: "2027-01-06" });
		const e = sub(1).endpoint;
		assert.equal(store.addScheduledReminder({ endpoint: sub(9).endpoint, at: "2027-01-06T11:00:00Z", now }, undefined).ok, false);
		for (const at of ["nope", "2027-01-06T09:00:00Z", "2029-01-01T00:00:00Z", 5]) assert.equal(store.addScheduledReminder({ endpoint: e, at, now }).ok, false, String(at));
		const late = store.addScheduledReminder({ endpoint: e, at: "2027-01-06T12:00:00Z", note: "later", now });
		const soon = store.addScheduledReminder({ endpoint: e, at: "2027-01-06T10:05:00+00:00", now });
		assert.ok(late.ok && soon.ok);
		const d = store.findReminderDevice(e)!;
		assert.deepEqual(d.scheduled!.map((s) => [s.at, s.note]), [["2027-01-06T10:05:00.000Z", ""], ["2027-01-06T12:00:00.000Z", "later"]]);
		assert.ok(store.removeScheduledReminder(e, late.ok ? late.reminder.id : ""));
		assert.equal(store.findReminderDevice(e)!.scheduled!.length, 1);
		// Re-saving the device (a new time) keeps its scheduled reminders.
		store.saveReminderDevice({ subscription: sub(1), timeZone: "UTC", time: "08:00", today: "2027-01-06" });
		assert.equal(store.findReminderDevice(e)!.scheduled!.length, 1);
	});

	it("scheduler: sends once at its time, any day (even a studied one), drops one hours late", async () => {
		writeStudy({ "2027-01-06": 900 });
		fs.rmSync(path.join(root, "courses"), { recursive: true, force: true });
		store.saveReminderDevice({ subscription: sub(2), timeZone: "UTC", today: "2027-01-06" });
		const e = sub(2).endpoint;
		store.addScheduledReminder({ endpoint: e, at: "2027-01-06T10:02:00Z", note: "Test me", now });
		store.addScheduledReminder({ endpoint: e, at: "2027-01-06T10:03:00Z", now });
		const a = fake();
		await server.runReminderTick({ now: now + 60_000, send: a.send, flashcardsEnabled: false });
		assert.equal(a.sent.length, 0, "not yet");
		await server.runReminderTick({ now: now + 2 * 60_000 + 5_000, send: a.send, flashcardsEnabled: false });
		assert.deepEqual(a.sent.map((m) => m.title), ["Test me"]);
		await server.runReminderTick({ now: now + 2 * 60_000 + 30_000, send: a.send, flashcardsEnabled: false });
		assert.equal(a.sent.length, 1, "sent once");
		// The server was down for two hours: the second one is dropped, not sent late.
		const reports = await server.runReminderTick({ now: now + 2 * 60 * 60_000, send: a.send, flashcardsEnabled: false });
		assert.equal(a.sent.length, 1);
		assert.deepEqual(reports.filter((x) => x.kind === "scheduled").map((x) => x.reason), ["too-late"]);
		assert.equal(store.findReminderDevice(e)!.scheduled, undefined);
	});

	it("HTTP: schedule and cancel through the handlers; push must be set up", async () => {
		store.saveReminderDevice({ subscription: sub(3), timeZone: "UTC", today: "2027-01-06" });
		const e = sub(3).endpoint;
		const req = (method: string, body: object) => new Request("http://x/api/reminders/scheduled", { method, body: JSON.stringify(body) });
		const at = new Date(Date.now() + 10 * 60_000).toISOString();
		assert.equal((await server.handleScheduledReminderAdd(req("POST", { endpoint: e, at }))).status, 409);
		const keys = webpush.generateVAPIDKeys(); // throwaway
		process.env.LH_VAPID_PUBLIC_KEY = keys.publicKey;
		process.env.LH_VAPID_PRIVATE_KEY = keys.privateKey;
		process.env.LH_VAPID_SUBJECT = "mailto:test@example.com";
		try {
			const added = await server.handleScheduledReminderAdd(req("POST", { endpoint: e, at, note: "hi" }));
			assert.equal(added.status, 200);
			const { device } = await added.json() as { device: { scheduled: Array<{ id: string; note: string }> } };
			assert.equal(device.scheduled[0]!.note, "hi");
			assert.equal(JSON.stringify(device).includes("p256dh"), false, "no keys in the view");
			assert.equal((await server.handleScheduledReminderAdd(req("POST", { endpoint: e, at: "2020-01-01T00:00:00Z" }))).status, 400);
			const cancelled = await server.handleScheduledReminderDelete(req("DELETE", { endpoint: e, id: device.scheduled[0]!.id }));
			assert.deepEqual(((await cancelled.json()) as { device: { scheduled: unknown[] } }).device.scheduled, []);
		} finally {
			delete process.env.LH_VAPID_PUBLIC_KEY;
			delete process.env.LH_VAPID_PRIVATE_KEY;
			delete process.env.LH_VAPID_SUBJECT;
		}
	});
});
