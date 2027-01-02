/**
 * Study time (docs/archive/night-plan.md, group C): the pure rules behind the
 * Progress page and the reminders.
 *
 *  - ACTIVE TIME: time in a lesson, practice, flashcard review, paper or
 *    video, while the window is in front and the learner touched it in the
 *    last 2 minutes. The client credits it (activeCredit) and sends small
 *    heartbeats; the server adds them per day, so phone and PC add up.
 *  - A STREAK DAY is 10 minutes or more.
 *  - Days are the learner's calendar days ("YYYY-MM-DD" in their time zone,
 *    the one the device reports). Weeks run Monday to Sunday, so the
 *    Sunday summary covers the whole week.
 *
 * Browser-safe: no node builtins.
 */

import type { StudyPlanView } from "./study-plan.ts";

/** Seconds a day needs to count toward the streak (10 minutes). */
export const STREAK_DAY_SECONDS = 10 * 60;
/** Input within this window keeps the clock running. */
export const ACTIVE_IDLE_MS = 2 * 60 * 1000;
/** Weeks in the Progress calendar. */
export const CALENDAR_WEEKS = 12;
/** The most one heartbeat entry may add (the client sends about once a minute;
 *  this leaves room for a retry after a dropped connection). */
export const MAX_HEARTBEAT_SECONDS = 15 * 60;

export type DayKey = string;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDayKey(value: unknown): value is DayKey {
	if (typeof value !== "string" || !DAY_RE.test(value)) return false;
	const d = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** A valid IANA zone name, or null. */
export function validTimeZone(value: unknown): string | null {
	if (typeof value !== "string" || !value || value.length > 64) return null;
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: value });
		return value;
	} catch {
		return null;
	}
}

/** The calendar day of `ms` in `timeZone` (the runtime's zone when absent). */
const dayFormats = new Map<string, Intl.DateTimeFormat>();
export function dayKeyIn(ms: number, timeZone?: string | null): DayKey {
	const key = timeZone ?? "";
	let format = dayFormats.get(key);
	if (!format) dayFormats.set(key, format = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone ?? undefined, year: "numeric", month: "2-digit", day: "2-digit" }));
	const parts = format.formatToParts(new Date(ms));
	const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
	return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Minutes since midnight of `ms` in `timeZone`. */
export function minuteOfDayIn(ms: number, timeZone?: string | null): number {
	const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timeZone ?? undefined, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
	const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
	return (get("hour") % 24) * 60 + get("minute");
}

export function addDays(day: DayKey, n: number): DayKey {
	const d = new Date(`${day}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

/** Whole days from a to b (b − a). */
export function daysBetween(a: DayKey, b: DayKey): number {
	return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(day: DayKey): number {
	return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** The Monday that starts `day`'s week. */
export function weekStartOf(day: DayKey): DayKey {
	return addDays(day, -weekdayIndex(day));
}

/** Per-day totals in seconds. */
export type StudyDays = Readonly<Record<DayKey, number>>;

export function isStreakDay(days: StudyDays, day: DayKey): boolean {
	return (days[day] ?? 0) >= STREAK_DAY_SECONDS;
}

export interface Streaks {
	/** Days in a row up to today. Today still counts as open: a run through
	 *  yesterday stays current until today ends without 10 minutes. */
	current: number;
	best: number;
	/** True once today has 10 minutes. */
	todayCounts: boolean;
}

export function streaks(days: StudyDays, today: DayKey): Streaks {
	const todayCounts = isStreakDay(days, today);
	let current = 0;
	for (let d = todayCounts ? today : addDays(today, -1); isStreakDay(days, d); d = addDays(d, -1)) current++;
	let best = 0, run = 0, prev: DayKey | null = null;
	for (const d of Object.keys(days).filter((k) => isDayKey(k) && k <= today && isStreakDay(days, k)).sort()) {
		run = prev !== null && daysBetween(prev, d) === 1 ? run + 1 : 1;
		best = Math.max(best, run);
		prev = d;
	}
	return { current, best: Math.max(best, current), todayCounts };
}

/** Seconds studied from `from` through `to`, both included. */
export function secondsBetween(days: StudyDays, from: DayKey, to: DayKey): number {
	let total = 0;
	for (const [d, s] of Object.entries(days)) if (d >= from && d <= to) total += s;
	return total;
}

export interface CalendarDay { day: DayKey; seconds: number; future: boolean }

/** The calendar: CALENDAR_WEEKS columns of Monday..Sunday, the last one
 *  holding today (its later days are marked future). */
export function calendarWeeks(days: StudyDays, today: DayKey, weeks = CALENDAR_WEEKS): CalendarDay[][] {
	const first = addDays(weekStartOf(today), -7 * (weeks - 1));
	return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, i) => {
		const day = addDays(first, w * 7 + i);
		return { day, seconds: day > today ? 0 : days[day] ?? 0, future: day > today };
	}));
}

/** The calendar's shade: 0 none, 1 under 10 min, 2 a streak day, 3 30+ min, 4 an hour+. */
export function calendarLevel(seconds: number): 0 | 1 | 2 | 3 | 4 {
	if (seconds <= 0) return 0;
	if (seconds < STREAK_DAY_SECONDS) return 1;
	if (seconds < 30 * 60) return 2;
	if (seconds < 60 * 60) return 3;
	return 4;
}

/** "45 min", "1 h 20 min", "0 min". */
export function formatStudyTime(seconds: number): string {
	const minutes = Math.floor(Math.max(0, seconds) / 60);
	if (minutes < 60) return `${minutes} min`;
	const h = Math.floor(minutes / 60), m = minutes % 60;
	return m ? `${h} h ${m} min` : `${h} h`;
}

// ─── The client's active clock ───────────────────────────────────────────────

export interface ActiveClockState {
	/** Last time credit was settled up to. */
	settledAt: number;
	/** Last input (pointer, key, wheel, touch, scroll). */
	lastInputAt: number;
}

/**
 * Milliseconds of active time between the last settle and `now`: only while
 * `active` (a study place, window in front), and only up to 2 minutes after
 * the last input. The caller calls it on a short tick and whenever the
 * place, visibility or focus changes (with the state that held until now).
 */
export function activeCredit(state: ActiveClockState, now: number, active: boolean): number {
	if (!active || now <= state.settledAt) return 0;
	const until = Math.min(now, state.lastInputAt + ACTIVE_IDLE_MS);
	return Math.max(0, until - Math.max(state.settledAt, state.lastInputAt));
}

/** Where study time counts: a session (lessons, practice, papers and videos
 *  open inside one), the Flashcards plugin (its review) or an exam. */
export function isStudyPath(pathname: string | null | undefined): boolean {
	if (!pathname) return false;
	if (/^\/chat\/[^/]+\/?$/.test(pathname)) return !/^\/chat\/new\/?$/.test(pathname);
	if (/^\/exams\/exam_[a-z0-9_]+\/?$/.test(pathname)) return true;
	return /^\/plugins\/flashcards(\/|$)/.test(pathname);
}

// ─── Progress payload (GET /api/progress) ────────────────────────────────────

export interface ProgressTopic { id: string; label: string; added: number }

export interface ProgressCourse {
	id: string;
	title: string;
	status: string;
	lessonsDone: number;
	lessonsTotal: number;
	/** Lessons finished this week. */
	doneThisWeek: number;
	next?: { lessonId: string; title: string };
}

export interface ProgressFlashcards {
	/** Cards due now (the Flashcards view's due count). */
	due: number;
	/** About this many minutes to review them. */
	dueMinutes: number;
	reviewedToday: number;
	reviewedThisWeek: number;
}

export interface WeeklySummary {
	/** The Monday the week starts on, and the last day counted (today, or Sunday). */
	weekStart: DayKey;
	weekEnd: DayKey;
	seconds: number;
	streak: number;
	lessonsFinished: number;
	cardsReviewed: number;
	topics: ProgressTopic[];
}

export interface ProgressPayload {
	today: DayKey;
	timeZone: string | null;
	todaySeconds: number;
	weekSeconds: number;
	streak: Streaks;
	calendar: CalendarDay[][];
	/** null when the Flashcards plugin is off. */
	flashcards: ProgressFlashcards | null;
	courses: ProgressCourse[];
	lessonsFinishedThisWeek: number;
	topics: ProgressTopic[];
	week: WeeklySummary;
	/** The study plan (docs/study-plan.md), null when none is set. */
	studyPlan?: StudyPlanView | null;
}

/** Seconds a due card takes, for "about N min" (12 cards → about 6 min). */
export const SECONDS_PER_CARD = 30;
export function reviewMinutes(cards: number): number {
	return cards > 0 ? Math.max(1, Math.ceil((cards * SECONDS_PER_CARD) / 60)) : 0;
}
