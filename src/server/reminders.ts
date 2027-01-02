/**
 * Daily reminders on the server (docs/archive/night-plan.md, group B): web push to
 * the Home Screen app, the once-a-minute scheduler inside the always-on
 * server process, and the HTTP handlers behind /api/reminders.
 *
 * Push keys come from LH_VAPID_PUBLIC_KEY, LH_VAPID_PRIVATE_KEY and
 * LH_VAPID_SUBJECT (set on the server, never in the repo). Without them the
 * settings say push isn't set up and the scheduler stays idle.
 *
 * The rules (when, back-off, wording) are pure in src/core/reminders.ts; the
 * study data comes from the Progress reads (src/server/progress.ts).
 */
import webpush from "web-push";
import { listCourses } from "../store/courses.ts";
import { readStudyTime } from "../store/study-time.ts";
import {
	dailyMessage,
	decideDaily,
	isReminderTime,
	isSunday,
	reminderWindowOpen,
	SCHEDULED_GRACE_MINUTES,
	scheduledMessage,
	weeklyMessage,
	type NextLesson,
	type ReminderMessage,
} from "../core/reminders.ts";
import { dayKeyIn, minuteOfDayIn, validTimeZone } from "../core/study-time.ts";
import {
	findReminderDevice,
	listReminderDevices,
	markReminderDevice,
	addScheduledReminder,
	removeReminderDevice,
	removeScheduledReminder,
	saveReminderDevice,
	takeDueScheduled,
	type PushSubscriptionJSON,
	type ReminderDevice,
} from "../store/reminders.ts";
import { flashcardsPluginEnabled, progressPayload } from "./progress.ts";
import { studyPlanView } from "./study-plan.ts";
import { planLessonToday } from "../core/study-plan.ts";

const TICK_MS = 60_000;
/** A reminder nobody saw in 12 hours is stale: the push service drops it. */
const PUSH_TTL_SECONDS = 12 * 60 * 60;

function json(body: object, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

// ─── Push ────────────────────────────────────────────────────────────────────

export interface VapidConfig { publicKey: string; privateKey: string; subject: string }

/** The push keys, or null when the server has none. */
export function vapidConfig(env: Partial<Record<string, string>> = process.env): VapidConfig | null {
	const publicKey = env.LH_VAPID_PUBLIC_KEY?.trim(), privateKey = env.LH_VAPID_PRIVATE_KEY?.trim(), subject = env.LH_VAPID_SUBJECT?.trim();
	if (!publicKey || !privateKey || !subject) return null;
	if (!/^(mailto:|https:\/\/)/.test(subject)) return null;
	return { publicKey, privateKey, subject };
}

export type PushOutcome = "sent" | "gone" | "failed";
export type PushSender = (subscription: PushSubscriptionJSON, message: ReminderMessage) => Promise<PushOutcome>;

/** Sends through web-push with the server's keys. A 404/410 means the
 *  device unsubscribed (or the app was removed): the caller forgets it. */
export function webPushSender(config: VapidConfig): PushSender {
	return async (subscription, message) => {
		try {
			await webpush.sendNotification(subscription, JSON.stringify(message), {
				vapidDetails: config,
				TTL: PUSH_TTL_SECONDS,
				urgency: "normal",
			});
			return "sent";
		} catch (error) {
			const status = (error as { statusCode?: number }).statusCode;
			if (status === 404 || status === 410) return "gone";
			console.warn(`[reminders] push failed (${status ?? "no status"})`);
			return "failed";
		}
	};
}

// ─── What a reminder says ────────────────────────────────────────────────────

/**
 * The lesson a daily reminder names. With a study plan (docs/study-plan.md):
 * today's first plan lesson still to do, and none on a day off or once
 * today's lessons are done (the reminder then only mentions cards). Without
 * one: the next lesson of the most recently active course.
 */
export function nextLessonForReminder(dataRoot?: string, now = Date.now(), timeZone?: string | null): NextLesson | null {
	const plan = studyPlanView({ now, timeZone, dataRoot, cardsDue: null });
	if (plan && plan.state !== "done") {
		const lesson = planLessonToday(plan);
		return lesson ? { courseId: lesson.courseId, courseTitle: lesson.courseTitle, lessonId: lesson.lessonId, title: lesson.title } : null;
	}
	const course = listCourses(dataRoot).find((c) => c.status === "active" && c.next);
	return course?.next ? { courseId: course.id, courseTitle: course.title, lessonId: course.next.lessonId, title: course.next.title } : null;
}

/** What the daily reminder would say right now (null when nothing is due). */
function dailyContent(now: number, timeZone: string, flashcardsEnabled: boolean, dataRoot?: string): ReminderMessage | null {
	const progress = progressPayload({ now, timeZone, flashcardsEnabled, dataRoot });
	const cards = progress.flashcards ? { due: progress.flashcards.due, minutes: progress.flashcards.dueMinutes } : null;
	return dailyMessage(cards, nextLessonForReminder(dataRoot, now, timeZone));
}

// ─── The scheduler ───────────────────────────────────────────────────────────

export interface TickDeps {
	now: number;
	send: PushSender;
	flashcardsEnabled: boolean;
	dataRoot?: string;
}

export interface TickReport { deviceId: string; kind: "daily" | "weekly" | "scheduled"; outcome: PushOutcome | "skipped"; reason?: string }

/**
 * One scheduler pass: for each device whose reminder time has come today
 * (in its own zone), decide the daily reminder once, and on Sundays send the
 * weekly summary once. State is written before sending, so a crash never
 * sends twice; a failed send is not retried until the next day.
 */
export async function runReminderTick({ now, send, flashcardsEnabled, dataRoot }: TickDeps): Promise<TickReport[]> {
	const reports: TickReport[] = [];
	const study = readStudyTime(dataRoot);
	for (const device of listReminderDevices(dataRoot)) {
		const today = dayKeyIn(now, device.timeZone);
		let gone = false;
		const deliver = async (kind: TickReport["kind"], message: ReminderMessage) => {
			const outcome = await send(device.subscription, message);
			if (outcome === "gone") { gone = true; removeReminderDevice(device.subscription.endpoint, dataRoot); }
			reports.push({ deviceId: device.id, kind, outcome });
		};

		// One-off reminders the learner scheduled: at their own time, any day.
		for (const due of takeDueScheduled(device.id, now, dataRoot)) {
			if (gone) break;
			if (now - Date.parse(due.at) > SCHEDULED_GRACE_MINUTES * 60_000) {
				reports.push({ deviceId: device.id, kind: "scheduled", outcome: "skipped", reason: "too-late" });
				continue;
			}
			await deliver("scheduled", scheduledMessage(due.id, due.note, dailyContent(now, device.timeZone, flashcardsEnabled, dataRoot)));
		}
		if (gone) continue;

		if (!reminderWindowOpen(minuteOfDayIn(now, device.timeZone), device.time)) continue;

		if (device.lastCheckedDay !== today) {
			markReminderDevice(device.id, { lastCheckedDay: today }, dataRoot);
			const decision = decideDaily({ days: study.days, today, since: device.since, lastSentDay: device.lastSentDay });
			if (!decision.send) {
				reports.push({ deviceId: device.id, kind: "daily", outcome: "skipped", reason: decision.reason });
			} else {
				const message = dailyContent(now, device.timeZone, flashcardsEnabled, dataRoot);
				if (!message) reports.push({ deviceId: device.id, kind: "daily", outcome: "skipped", reason: "nothing-due" });
				else {
					markReminderDevice(device.id, { lastSentDay: today }, dataRoot);
					await deliver("daily", message);
				}
			}
		}

		if (isSunday(today) && device.lastWeeklyDay !== today && findReminderDevice(device.subscription.endpoint, dataRoot)) {
			markReminderDevice(device.id, { lastWeeklyDay: today }, dataRoot);
			const message = weeklyMessage(progressPayload({ now, timeZone: device.timeZone, flashcardsEnabled, dataRoot }).week);
			if (!message) reports.push({ deviceId: device.id, kind: "weekly", outcome: "skipped", reason: "empty-week" });
			else await deliver("weekly", message);
		}
	}
	return reports;
}

interface SchedulerGlobal { __lhReminderScheduler?: ReturnType<typeof setInterval> }

/** Start the once-a-minute scheduler (idempotent; idle without push keys). */
export function startReminderScheduler(): void {
	const g = globalThis as SchedulerGlobal;
	if (g.__lhReminderScheduler) return;
	let running = false;
	g.__lhReminderScheduler = setInterval(() => {
		const config = vapidConfig();
		if (!config || running) return;
		if (listReminderDevices().length === 0) return;
		running = true;
		void (async () => {
			try {
				await runReminderTick({ now: Date.now(), send: webPushSender(config), flashcardsEnabled: await flashcardsPluginEnabled() });
			} catch (error) {
				console.warn("[reminders] scheduler pass failed:", error instanceof Error ? error.message : error);
			} finally {
				running = false;
			}
		})();
	}, TICK_MS);
	g.__lhReminderScheduler.unref?.();
}

// ─── HTTP ────────────────────────────────────────────────────────────────────

/** What a device sees of its own record (never the keys). */
function deviceView(d: ReminderDevice) {
	return { id: d.id, time: d.time, timeZone: d.timeZone, label: d.label, scheduled: (d.scheduled ?? []).map(({ id, at, note }) => ({ id, at, note })) };
}

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
	const body = await request.json().catch(() => null) as unknown;
	return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
}

/** GET /api/reminders — whether push is set up, the public key, and how
 *  many devices have reminders on. */
export function handleRemindersGet(): Response {
	const config = vapidConfig();
	return json({ configured: !!config, publicKey: config?.publicKey ?? null, devices: listReminderDevices().length });
}

/** POST /api/reminders/device — { endpoint } → this device's record or null. */
export async function handleReminderDeviceLookup(request: Request): Promise<Response> {
	const body = await bodyOf(request);
	if (typeof body?.endpoint !== "string") return json({ error: "endpoint is required." }, 400);
	const device = findReminderDevice(body.endpoint);
	return json({ device: device ? deviceView(device) : null });
}

/** PUT /api/reminders/device — { subscription, time?, timeZone, label? }: turn on, or change the time. */
export async function handleReminderDeviceSave(request: Request): Promise<Response> {
	if (!vapidConfig()) return json({ error: "Push isn't set up on this server." }, 409);
	const body = await bodyOf(request);
	if (!body) return json({ error: "Invalid body." }, 400);
	const timeZone = validTimeZone(body.timeZone);
	if (body.time !== undefined && !isReminderTime(body.time)) return json({ error: "The time must look like 19:00." }, 400);
	const result = saveReminderDevice({ subscription: body.subscription, time: body.time, timeZone, label: body.label, today: dayKeyIn(Date.now(), timeZone) });
	if (!result.ok) return json({ error: result.error }, 400);
	return json({ device: deviceView(result.device) });
}

/** DELETE /api/reminders/device — { endpoint }: turn reminders off for this device. */
export async function handleReminderDeviceDelete(request: Request): Promise<Response> {
	const body = await bodyOf(request);
	if (typeof body?.endpoint !== "string") return json({ error: "endpoint is required." }, 400);
	removeReminderDevice(body.endpoint);
	return json({ ok: true });
}

/** POST /api/reminders/test — { endpoint }: a test notification to this device now. */
export async function handleReminderTest(request: Request, sender?: PushSender): Promise<Response> {
	const config = vapidConfig();
	if (!config && !sender) return json({ error: "Push isn't set up on this server." }, 409);
	const body = await bodyOf(request);
	const device = typeof body?.endpoint === "string" ? findReminderDevice(body.endpoint) : null;
	if (!device) return json({ error: "Reminders aren't on for this device." }, 404);
	const outcome = await (sender ?? webPushSender(config!))(device.subscription, {
		title: "Reminders are on",
		body: `You'll get one a day at ${device.time} when there's something to study.`,
		url: "/progress",
		tag: "lh-test",
	});
	if (outcome === "gone") {
		removeReminderDevice(device.subscription.endpoint);
		return json({ error: "This device no longer accepts notifications. Turn reminders on again." }, 410);
	}
	if (outcome === "failed") return json({ error: "The push service didn't accept the notification. Try again later." }, 502);
	return json({ ok: true });
}

/** POST /api/reminders/scheduled — { endpoint, at, note? }: a one-off reminder
 *  to this device at `at` (an ISO time). */
export async function handleScheduledReminderAdd(request: Request): Promise<Response> {
	if (!vapidConfig()) return json({ error: "Push isn't set up on this server." }, 409);
	const body = await bodyOf(request);
	if (typeof body?.endpoint !== "string") return json({ error: "endpoint is required." }, 400);
	const result = addScheduledReminder({ endpoint: body.endpoint, at: body.at, note: body.note, now: Date.now() });
	if (!result.ok) return json({ error: result.error }, result.status);
	return json({ device: deviceView(result.device) });
}

/** DELETE /api/reminders/scheduled — { endpoint, id }: cancel one. */
export async function handleScheduledReminderDelete(request: Request): Promise<Response> {
	const body = await bodyOf(request);
	if (typeof body?.endpoint !== "string" || typeof body.id !== "string") return json({ error: "endpoint and id are required." }, 400);
	removeScheduledReminder(body.endpoint, body.id);
	const device = findReminderDevice(body.endpoint);
	return json({ device: device ? deviceView(device) : null });
}
