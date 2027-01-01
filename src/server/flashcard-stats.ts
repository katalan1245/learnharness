/**
 * Flashcards numbers for the Progress page and the reminders: cards due and
 * cards reviewed. A READ-ONLY look at the Flashcards plugin's own record
 * (<data>/core-plugin-data/flashcards/flashcards.json, written by
 * plugins/flashcards/src/store.cjs); nothing here writes it.
 *
 * "Due" mirrors the plugin's deck view exactly (plugins/flashcards/src/
 * backend.cjs view(): live, not new, has a card, isDue), including its day
 * rollover (settings.dayStart in the server's local time), so the number
 * matches what the Flashcards screen shows. tests/progress.test.ts pins the
 * mirror against the plugin's scheduler.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { dayKeyIn } from "../core/study-time.ts";

interface Schedule { state: number; due: number; dueDay?: string | null }
interface Proposition { id: string; origin?: string; cues: Array<{ deleted?: boolean }>; schedule: Schedule }
interface FlashcardsRecord {
	version: number;
	settings: { dayStart?: number };
	propositions: Record<string, Proposition>;
	reviews: Array<{ at: number }>;
}

export function flashcardsFile(dataRoot: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataRoot, "core-plugin-data", "flashcards", "flashcards.json");
}

export function readFlashcardsRecord(dataRoot?: string): FlashcardsRecord | null {
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ flashcardsFile(dataRoot), "utf8")) as FlashcardsRecord;
		if (parsed?.version !== 1 || !parsed.propositions || !Array.isArray(parsed.reviews)) return null;
		return parsed;
	} catch {
		return null;
	}
}

// ─── The plugin's day rules (scheduler.cjs dayBounds / studyDay / isDue) ──────

export function flashcardDayStart(now: number, startHour = 4): number {
	const start = new Date(now);
	start.setHours(startHour, 0, 0, 0);
	if (+start > now) {
		start.setDate(start.getDate() - 1);
		start.setHours(startHour, 0, 0, 0);
	}
	return +start;
}

export function flashcardStudyDay(now: number, startHour = 4): string {
	const d = new Date(flashcardDayStart(now, startHour));
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function flashcardIsDue(schedule: Schedule, now: number, startHour = 4): boolean {
	if (schedule.state === 2 && schedule.dueDay) return flashcardStudyDay(now, startHour) >= schedule.dueDay;
	return schedule.due <= now;
}

/** Cards due now. `liveIds` are the graph's proposition ids: a graph card
 *  whose proposition left the graph is archived, as in the plugin. */
export function flashcardsDue(record: FlashcardsRecord, liveIds: ReadonlySet<string>, now: number): number {
	const startHour = Number.isInteger(record.settings?.dayStart) ? record.settings.dayStart! : 4;
	let due = 0;
	for (const p of Object.values(record.propositions)) {
		const local = p.origin === "file" || p.origin === "manual";
		if (!local && !liveIds.has(p.id)) continue;
		if (!p.cues?.some((c) => !c.deleted) || !p.schedule || p.schedule.state === 0) continue;
		if (flashcardIsDue(p.schedule, now, startHour)) due++;
	}
	return due;
}

/** Reviews per learner calendar day (in `timeZone`), for days from `from` on. */
export function flashcardReviewsByDay(record: FlashcardsRecord, timeZone: string | null, from: string): Record<string, number> {
	const out: Record<string, number> = {};
	for (const r of record.reviews) {
		if (typeof r?.at !== "number" || !Number.isFinite(r.at)) continue;
		const day = dayKeyIn(r.at, timeZone);
		if (day >= from) out[day] = (out[day] ?? 0) + 1;
	}
	return out;
}
