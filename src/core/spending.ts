/**
 * AI spending (docs/spending.md): the pure rules behind Settings → AI
 * spending and the monthly limit. Browser-safe: types, month math, the
 * limit's states and the wording the server pauses requests with.
 *
 * Dollars are ESTIMATES: token counts the provider reported, priced at
 * read time with Pi's list prices. A model with no known price counts as
 * unknown (never as $0), and a subscription model (ChatGPT plan, Claude
 * Code and the like) has no per-request charge to show.
 */
import { dayKeyIn } from "./study-time.ts";

/** "2027-01": a calendar month in the person's time zone. */
export type MonthKey = string;

export interface SpendingLimitSettings {
	/** Monthly limit in US dollars; null means no limit. */
	monthlyUsd: number | null;
}

export interface SpendingModelRow {
	model: string;
	/** Estimated dollars; null when the model has no known price. */
	dollars: number | null;
	calls: number;
	subscription: boolean;
}

export interface SpendingLessonRow {
	id: string;
	title: string;
	dollars: number;
	/** Turns whose model has no known price (not in dollars). */
	unpriced: number;
}

export type LimitState = "off" | "ok" | "near" | "reached";

export interface SpendingSummary {
	month: MonthKey;
	timeZone: string;
	/** When the month (and the count) starts over, ISO. */
	resetsAt: string;
	/** Estimated dollars of every priced request this month. */
	dollars: number;
	pricedCalls: number;
	/** Requests to a model with no known price: not in `dollars`. */
	unpricedCalls: number;
	/** Requests through a subscription: no per-request charge. */
	subscriptionCalls: number;
	byModel: SpendingModelRow[];
	/** Estimated dollars per day of this month, oldest first, days with spending only. */
	byDay: { day: string; dollars: number }[];
	/** This month's most expensive lessons, from the lessons' own records. */
	lessons: SpendingLessonRow[];
	limit: number | null;
	state: LimitState;
	/** When counting began, if that was during this month (older use isn't known). */
	countingSince?: string;
}

/** The share of the limit where the page starts to warn. */
export const NEAR_LIMIT_SHARE = 0.8;
export const MAX_MONTHLY_LIMIT = 100_000;

export function monthKeyIn(ms: number, timeZone?: string | null): MonthKey {
	return dayKeyIn(ms, timeZone).slice(0, 7);
}

/** The zone's offset from UTC at `ms`, in milliseconds (Jerusalem in winter: +2h). */
export function zoneOffsetMs(ms: number, timeZone: string): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
	}).formatToParts(new Date(ms));
	const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
	const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
	return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The instant the month after `month` begins in `timeZone`. */
export function nextMonthStart(month: MonthKey, timeZone: string): number {
	const y = Number(month.slice(0, 4));
	const m = Number(month.slice(5, 7));
	const midnightUtc = Date.UTC(y, m, 1); // JS months count from 0, so `m` is next month
	let guess = midnightUtc - zoneOffsetMs(midnightUtc, timeZone);
	// A zone whose offset changes near midnight: settle on the real one.
	guess = midnightUtc - zoneOffsetMs(guess, timeZone);
	return guess;
}

export function limitState(dollars: number, limit: number | null): LimitState {
	if (limit === null) return "off";
	if (dollars >= limit) return "reached";
	return dollars >= limit * NEAR_LIMIT_SHARE ? "near" : "ok";
}

/** A limit from a form: a positive number of dollars (cents kept), null to turn it off, undefined when invalid. */
export function parseMonthlyLimit(value: unknown): number | null | undefined {
	if (value === null || value === "") return null;
	const n = typeof value === "string" ? Number(value.trim().replace(/^\$/, "")) : value;
	if (typeof n !== "number" || !Number.isFinite(n) || n <= 0 || n > MAX_MONTHLY_LIMIT) return undefined;
	return Math.round(n * 100) / 100;
}

export function formatUsd(dollars: number): string {
	if (dollars > 0 && dollars < 0.01) return "under $0.01";
	return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "February 1", in the person's zone. */
export function formatResetDay(ms: number, timeZone: string): string {
	return new Intl.DateTimeFormat("en-US", { timeZone, month: "long", day: "numeric" }).format(new Date(ms));
}

/** What a paused request says, in the chat and in failed background work. */
export function limitReachedMessage(dollars: number, limit: number, resetsAt: number, timeZone: string): string {
	return `You've reached your monthly AI spending limit of ${formatUsd(limit)} (about ${formatUsd(dollars)} so far this month). ` +
		`Lessons and other AI work are paused until ${formatResetDay(resetsAt, timeZone)}. ` +
		`To keep going now, raise or turn off the limit in Settings → AI spending.`;
}

export const SPENDING_LIMIT_CODE = "spending_limit" as const;

/** The chat's refusal body, when a turn is paused by the limit. */
export function parseSpendingRefusal(message: string | undefined): string | null {
	if (!message) return null;
	try {
		const body = JSON.parse(message) as { code?: unknown; error?: unknown };
		return body.code === SPENDING_LIMIT_CODE && typeof body.error === "string" ? body.error : null;
	} catch {
		return null;
	}
}
