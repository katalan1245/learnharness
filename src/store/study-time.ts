/**
 * The study-time store (docs/archive/night-plan.md, group C): active study seconds
 * per calendar day, added up from every device's heartbeats. One JSON file,
 * <data>/progress/study-time.json, written atomically. The learner's time
 * zone rides along (the last one a device reported) so the server knows
 * which day is "today" for the reminders.
 *
 * The rules (what counts, what a streak day is) are pure in
 * src/core/study-time.ts; this file only validates, adds and writes.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { addDays, dayKeyIn, isDayKey, MAX_HEARTBEAT_SECONDS, validTimeZone, type DayKey } from "../core/study-time.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

export interface StudyTimeRecord {
	version: 1;
	/** Day → active seconds. */
	days: Record<DayKey, number>;
	/** The last time zone a device reported. */
	timeZone?: string;
	updatedAt: string;
}

export function studyTimeFile(dataRoot: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataRoot, "progress", "study-time.json");
}

function empty(): StudyTimeRecord {
	return { version: 1, days: {}, updatedAt: new Date(0).toISOString() };
}

export function readStudyTime(dataRoot?: string): StudyTimeRecord {
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ studyTimeFile(dataRoot), "utf8")) as Partial<StudyTimeRecord>;
		if (parsed?.version !== 1 || !parsed.days || typeof parsed.days !== "object") return empty();
		const days: Record<DayKey, number> = {};
		for (const [d, s] of Object.entries(parsed.days)) if (isDayKey(d) && typeof s === "number" && Number.isFinite(s) && s > 0) days[d] = Math.round(s);
		const timeZone = validTimeZone(parsed.timeZone);
		return { version: 1, days, ...(timeZone ? { timeZone } : {}), updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : empty().updatedAt };
	} catch {
		return empty();
	}
}

export interface HeartbeatEntry { day: DayKey; seconds: number }
export type HeartbeatResult = { ok: true; record: StudyTimeRecord } | { ok: false; error: string };

/**
 * Add one heartbeat: a few (day, seconds) entries and the device's time
 * zone. A day must be within two days of the server's clock (any zone's
 * today is within a day of UTC's), and an entry adds at most
 * MAX_HEARTBEAT_SECONDS — a bad client can't write years of study.
 */
export function addStudyTime(entries: unknown, timeZone: unknown, now = Date.now(), dataRoot?: string): HeartbeatResult {
	if (!Array.isArray(entries) || entries.length === 0 || entries.length > 4) return { ok: false, error: "entries must be a list of 1 to 4 days." };
	const utcToday = dayKeyIn(now, "UTC");
	const earliest = addDays(utcToday, -2), latest = addDays(utcToday, 1);
	const clean: HeartbeatEntry[] = [];
	for (const e of entries as Array<Partial<HeartbeatEntry>>) {
		if (!e || !isDayKey(e.day) || e.day < earliest || e.day > latest) return { ok: false, error: "A day is missing or too far from today." };
		if (typeof e.seconds !== "number" || !Number.isFinite(e.seconds) || e.seconds <= 0) return { ok: false, error: "seconds must be a positive number." };
		clean.push({ day: e.day, seconds: Math.min(Math.round(e.seconds), MAX_HEARTBEAT_SECONDS) });
	}
	const record = readStudyTime(dataRoot);
	for (const { day, seconds } of clean) record.days[day] = (record.days[day] ?? 0) + seconds;
	const zone = validTimeZone(timeZone);
	if (zone) record.timeZone = zone;
	record.updatedAt = new Date(now).toISOString();
	const file = studyTimeFile(dataRoot);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomicSync(file, JSON.stringify(record, null, "\t"));
	return { ok: true, record };
}
