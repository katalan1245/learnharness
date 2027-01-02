/**
 * The reminders store (docs/archive/night-plan.md, group B): one record per device
 * that turned reminders on — its push subscription, its time and time zone,
 * and its back-off state — in <data>/reminders/devices.json, written
 * atomically so subscriptions and back-off survive restarts.
 *
 * The push endpoint and keys are what a push service needs to reach the
 * device; they are not shown back to any client except the one that owns
 * the endpoint.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { isReminderTime } from "../core/reminders.ts";
import { isDayKey, validTimeZone, type DayKey } from "../core/study-time.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

export interface PushSubscriptionJSON { endpoint: string; keys: { p256dh: string; auth: string } }

export interface ReminderDevice {
	id: string;
	subscription: PushSubscriptionJSON;
	/** "HH:MM" in the device's time zone. */
	time: string;
	timeZone: string;
	/** A short name for the device ("iPhone", "Mac"). */
	label: string;
	/** The learner day reminders were turned on (back-off counts from here). */
	since: DayKey;
	createdAt: string;
	updatedAt: string;
	/** The last day a daily reminder went out. */
	lastSentDay?: DayKey;
	/** The last day the daily decision ran (once a day, whatever it decided). */
	lastCheckedDay?: DayKey;
	/** The last Sunday the weekly summary was handled. */
	lastWeeklyDay?: DayKey;
	/** One-off reminders at a date and time the learner picked (Settings →
	 *  Reminders → Schedule). Removed once sent or cancelled. */
	scheduled?: ScheduledReminder[];
}

export interface ScheduledReminder {
	id: string;
	/** When it goes, as an ISO time (UTC). */
	at: string;
	/** The learner's own words for it; empty means the usual reminder text. */
	note: string;
	createdAt: string;
}

interface RemindersRecord { version: 1; devices: ReminderDevice[] }

export function remindersFile(dataRoot: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataRoot, "reminders", "devices.json");
}

export function deviceIdOf(endpoint: string): string {
	return createHash("sha256").update(endpoint).digest("hex").slice(0, 24);
}

const MAX_DEVICES = 20;

/** A push subscription as the browser serializes it, or null. Only https endpoints. */
export function cleanSubscription(value: unknown): PushSubscriptionJSON | null {
	const s = value as Partial<PushSubscriptionJSON> | null;
	if (!s || typeof s.endpoint !== "string" || s.endpoint.length > 2048) return null;
	try { if (new URL(s.endpoint).protocol !== "https:") return null; } catch { return null; }
	const p256dh = s.keys?.p256dh, auth = s.keys?.auth;
	if (typeof p256dh !== "string" || typeof auth !== "string" || !p256dh || !auth || p256dh.length > 256 || auth.length > 256) return null;
	return { endpoint: s.endpoint, keys: { p256dh, auth } };
}

function validDevice(d: Partial<ReminderDevice>): d is ReminderDevice {
	return !!d && typeof d.id === "string" && !!cleanSubscription(d.subscription) && isReminderTime(d.time) && !!validTimeZone(d.timeZone) && isDayKey(d.since);
}

function validScheduled(s: Partial<ScheduledReminder> | null): s is ScheduledReminder {
	return !!s && typeof s.id === "string" && typeof s.at === "string" && Number.isFinite(Date.parse(s.at)) && typeof s.note === "string";
}

export function listReminderDevices(dataRoot?: string): ReminderDevice[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ remindersFile(dataRoot), "utf8")) as Partial<RemindersRecord>;
		if (parsed?.version !== 1 || !Array.isArray(parsed.devices)) return [];
		return parsed.devices.filter(validDevice).map((d) => {
			if (d.scheduled === undefined) return d;
			const { scheduled, ...rest } = d;
			const kept = Array.isArray(scheduled) ? scheduled.filter(validScheduled) : [];
			return kept.length ? { ...rest, scheduled: kept } : rest;
		});
	} catch {
		return [];
	}
}

function writeDevices(devices: ReminderDevice[], dataRoot?: string): void {
	const file = remindersFile(dataRoot);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomicSync(file, JSON.stringify({ version: 1, devices } satisfies RemindersRecord, null, "\t"), { mode: 0o600 });
}

export function findReminderDevice(endpoint: string, dataRoot?: string): ReminderDevice | null {
	return listReminderDevices(dataRoot).find((d) => d.subscription.endpoint === endpoint) ?? null;
}

export type SaveDeviceResult = { ok: true; device: ReminderDevice } | { ok: false; error: string };

/** Turn reminders on for a device, or change its time (a new subscription
 *  for the same endpoint keeps the back-off state). */
export function saveReminderDevice(input: { subscription: unknown; time?: unknown; timeZone?: unknown; label?: unknown; today: DayKey }, dataRoot?: string): SaveDeviceResult {
	const subscription = cleanSubscription(input.subscription);
	if (!subscription) return { ok: false, error: "The browser's push subscription is missing or invalid." };
	const timeZone = validTimeZone(input.timeZone);
	if (!timeZone) return { ok: false, error: "The device's time zone is missing." };
	if (input.time !== undefined && !isReminderTime(input.time)) return { ok: false, error: "The time must look like 19:00." };
	const devices = listReminderDevices(dataRoot);
	const now = new Date().toISOString();
	const existing = devices.find((d) => d.subscription.endpoint === subscription.endpoint);
	const label = typeof input.label === "string" && input.label.trim() ? input.label.trim().slice(0, 40) : existing?.label ?? "This device";
	const device: ReminderDevice = existing
		? { ...existing, subscription, timeZone, label, time: (input.time as string | undefined) ?? existing.time, updatedAt: now }
		: { id: deviceIdOf(subscription.endpoint), subscription, timeZone, label, time: (input.time as string | undefined) ?? "19:00", since: input.today, createdAt: now, updatedAt: now };
	const others = devices.filter((d) => d.subscription.endpoint !== subscription.endpoint);
	if (!existing && others.length >= MAX_DEVICES) return { ok: false, error: "Too many devices have reminders on. Turn one off first." };
	writeDevices([...others, device], dataRoot);
	return { ok: true, device };
}

/** Turn reminders off for a device (by endpoint). True when one was removed. */
export function removeReminderDevice(endpoint: string, dataRoot?: string): boolean {
	const devices = listReminderDevices(dataRoot);
	const rest = devices.filter((d) => d.subscription.endpoint !== endpoint);
	if (rest.length === devices.length) return false;
	writeDevices(rest, dataRoot);
	return true;
}

/** Update a device's scheduler fields (by id); no-op when it is gone. */
export function markReminderDevice(id: string, patch: Partial<Pick<ReminderDevice, "lastSentDay" | "lastCheckedDay" | "lastWeeklyDay">>, dataRoot?: string): void {
	const devices = listReminderDevices(dataRoot);
	const index = devices.findIndex((d) => d.id === id);
	if (index < 0) return;
	devices[index] = { ...devices[index]!, ...patch };
	writeDevices(devices, dataRoot);
}

// ─── Scheduled (one-off) reminders ───────────────────────────────────────────

export const MAX_SCHEDULED = 20;
export const MAX_NOTE_LENGTH = 120;
/** How far ahead a reminder can be scheduled. */
export const MAX_SCHEDULE_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;

export type ScheduleResult = { ok: true; reminder: ScheduledReminder; device: ReminderDevice } | { ok: false; error: string; status: number };

/** Schedule a one-off reminder for the device with this endpoint. `now` is
 *  passed in so the checks can be tested. */
export function addScheduledReminder(input: { endpoint: string; at: unknown; note?: unknown; now: number }, dataRoot?: string): ScheduleResult {
	const devices = listReminderDevices(dataRoot);
	const index = devices.findIndex((d) => d.subscription.endpoint === input.endpoint);
	if (index < 0) return { ok: false, error: "Reminders aren't on for this device.", status: 404 };
	const atMs = typeof input.at === "string" ? Date.parse(input.at) : NaN;
	if (!Number.isFinite(atMs)) return { ok: false, error: "Choose a date and time.", status: 400 };
	// A minute of slack, so "now" from a slow phone still counts.
	if (atMs < input.now - 60_000) return { ok: false, error: "That time has already passed.", status: 400 };
	if (atMs > input.now + MAX_SCHEDULE_AHEAD_MS) return { ok: false, error: "Choose a time within a year.", status: 400 };
	if (input.note !== undefined && typeof input.note !== "string") return { ok: false, error: "The note must be text.", status: 400 };
	const device = devices[index]!;
	const scheduled = device.scheduled ?? [];
	if (scheduled.length >= MAX_SCHEDULED) return { ok: false, error: `You can have up to ${MAX_SCHEDULED} scheduled reminders. Cancel one first.`, status: 400 };
	const now = new Date(input.now).toISOString();
	const reminder: ScheduledReminder = {
		id: createHash("sha256").update(`${device.id}:${atMs}:${now}:${Math.random()}`).digest("hex").slice(0, 12),
		at: new Date(atMs).toISOString(),
		note: ((input.note as string | undefined) ?? "").trim().slice(0, MAX_NOTE_LENGTH),
		createdAt: now,
	};
	const updated: ReminderDevice = { ...device, scheduled: [...scheduled, reminder].sort((a, b) => a.at.localeCompare(b.at)) };
	devices[index] = updated;
	writeDevices(devices, dataRoot);
	return { ok: true, reminder, device: updated };
}

/** Cancel one scheduled reminder. True when it was there. */
export function removeScheduledReminder(endpoint: string, id: string, dataRoot?: string): boolean {
	const devices = listReminderDevices(dataRoot);
	const index = devices.findIndex((d) => d.subscription.endpoint === endpoint);
	const device = devices[index];
	if (!device?.scheduled?.some((s) => s.id === id)) return false;
	devices[index] = { ...device, scheduled: device.scheduled.filter((s) => s.id !== id) };
	writeDevices(devices, dataRoot);
	return true;
}

/** Take a device's scheduled reminders whose time has come off its list
 *  (written before the caller sends, so a crash never sends twice). */
export function takeDueScheduled(id: string, now: number, dataRoot?: string): ScheduledReminder[] {
	const devices = listReminderDevices(dataRoot);
	const index = devices.findIndex((d) => d.id === id);
	const device = devices[index];
	if (!device?.scheduled?.length) return [];
	const due = device.scheduled.filter((s) => Date.parse(s.at) <= now);
	if (!due.length) return [];
	devices[index] = { ...device, scheduled: device.scheduled.filter((s) => Date.parse(s.at) > now) };
	writeDevices(devices, dataRoot);
	return due;
}
