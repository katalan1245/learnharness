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

export function listReminderDevices(dataRoot?: string): ReminderDevice[] {
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ remindersFile(dataRoot), "utf8")) as Partial<RemindersRecord>;
		return parsed?.version === 1 && Array.isArray(parsed.devices) ? parsed.devices.filter(validDevice) : [];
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
