/**
 * AI spending on the server (docs/spending.md): the request ledger, this
 * month's summary, the monthly limit and the HTTP handlers behind
 * /api/spending.
 *
 * THE LEDGER: <data>/spending/<UTC YYYY-MM>.jsonl, one line per model
 * request (time, model, token counts) — written by the spend meter that
 * every engine's stream passes through (src/agent/spend-meter.ts). It keeps
 * TOKENS only. Dollars are worked out when read, with the same Pi prices as
 * the session meters (pricing.ts), so the money law holds: no dollar amount
 * is stored. The ledger is append-only and lives apart from the lessons, so
 * deleting a lesson doesn't lower the month's total.
 *
 * Each account runs its own server on its own data folder, so everything
 * here is one person's: nobody sees another person's spending.
 */
import fs from "node:fs";
import path from "node:path";
import type { Usage } from "@earendil-works/pi-ai";
import { PATHS } from "../../config.ts";
import { installSpendMeter, type SpendMeter } from "../agent/spend-meter.ts";
import type { CallUsage } from "../core/contracts.ts";
import { isSubscriptionModel } from "../core/prices.ts";
import { CLAUDE_CODE_PROVIDER } from "../core/contracts/claude-code.ts";
import { ANTIGRAVITY_PROVIDER } from "../core/contracts/antigravity.ts";
import {
	limitReachedMessage, limitState, monthKeyIn, nextMonthStart, parseMonthlyLimit,
	type MonthKey, type SpendingLessonRow, type SpendingModelRow, type SpendingSummary,
} from "../core/spending.ts";
import { dayKeyIn, validTimeZone } from "../core/study-time.ts";
import { writeFileAtomicSync } from "../store/atomic-write.ts";
import { readStudyTime } from "../store/study-time.ts";
import { callCost } from "./pricing.ts";
import { stores } from "./stores.ts";

/** One ledger line. Short keys: a busy month has thousands. */
interface LedgerRow {
	at: string;
	model: string;
	in: number;
	out: number;
	cr: number;
	cw: number;
	cw1h: number;
	/** Added from a lesson's or job's own record when counting began. */
	from?: "record";
}

interface PricedRow { ms: number; model: string; dollars: number | null; subscription: boolean }

interface LimitFile { monthlyUsd: number | null; timeZone?: string }
interface StartedFile { at: string }

interface RootState {
	/** UTC month file → its rows, priced once when loaded. */
	months: Map<string, PricedRow[]>;
	limit?: LimitFile;
	started?: StartedFile;
}

const KEY = Symbol.for("learnharness.spending");
const shared = globalThis as typeof globalThis & { [KEY]?: Map<string, RootState> };
const states = shared[KEY] ??= new Map();

function dir(root: string): string { return path.join(/* turbopackIgnore: true */ root, "spending"); }
function stateOf(root: string): RootState {
	let s = states.get(root);
	if (!s) states.set(root, s = { months: new Map() });
	return s;
}
const utcMonth = (ms: number): string => new Date(ms).toISOString().slice(0, 7);
function previousMonth(month: MonthKey): MonthKey {
	const y = Number(month.slice(0, 4));
	const m = Number(month.slice(5, 7));
	return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Billed by its own plan or CLI sign-in (ChatGPT plan, Claude Code, …): no
 *  per-request charge here, and the limit never pauses it. Claude Code's
 *  token counts (with its one-hour cache writes) are kept, but not priced:
 *  with a subscription login nothing is charged per request. */
export function ownBilling(model: string): boolean {
	const provider = model.slice(0, Math.max(0, model.indexOf(":")));
	return isSubscriptionModel(model) || provider === CLAUDE_CODE_PROVIDER || provider === ANTIGRAVITY_PROVIDER;
}

function toCall(row: LedgerRow): CallUsage {
	return { inputTokens: row.in, outputTokens: row.out, cacheReadTokens: row.cr, cacheWriteTokens: row.cw, cacheWrite1hTokens: row.cw1h, reasoningTokens: 0 };
}
function price(row: LedgerRow): PricedRow {
	const subscription = ownBilling(row.model);
	return { ms: Date.parse(row.at), model: row.model, subscription, dollars: subscription ? null : callCost(toCall(row), row.model) };
}

function readMonth(root: string, month: string): PricedRow[] {
	const state = stateOf(root);
	const cached = state.months.get(month);
	if (cached) return cached;
	const rows: PricedRow[] = [];
	try {
		for (const line of fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir(root), `${month}.jsonl`), "utf8").split("\n")) {
			if (!line.trim()) continue;
			try {
				const r = JSON.parse(line) as LedgerRow;
				if (typeof r.at === "string" && typeof r.model === "string" && Number.isFinite(Date.parse(r.at))) rows.push(price(r));
			} catch { /* a torn last line */ }
		}
	} catch { /* no file: nothing spent that month */ }
	state.months.set(month, rows);
	return rows;
}

function appendRows(root: string, rows: LedgerRow[]): void {
	if (rows.length === 0) return;
	fs.mkdirSync(/* turbopackIgnore: true */ dir(root), { recursive: true });
	const byMonth = new Map<string, LedgerRow[]>();
	for (const r of rows) {
		const m = utcMonth(Date.parse(r.at));
		byMonth.set(m, [...(byMonth.get(m) ?? []), r]);
	}
	for (const [month, list] of byMonth) {
		const loaded = readMonth(root, month); // load before writing, so the cache isn't read twice
		fs.appendFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir(root), `${month}.jsonl`), list.map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });
		loaded.push(...list.map(price));
	}
}

function usageRow(model: string, usage: Usage, at = new Date().toISOString()): LedgerRow {
	const n = (v: number | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
	return { at, model, in: n(usage.input), out: n(usage.output), cr: n(usage.cacheRead), cw: n(usage.cacheWrite), cw1h: n(usage.cacheWrite1h) };
}

/** Count one request. */
export function recordSpend(model: string, usage: Usage, root: string = PATHS.data): void {
	appendRows(root, [usageRow(model, usage)]);
}

// ─── The limit ───────────────────────────────────────────────────────────────

export function readLimit(root: string = PATHS.data): LimitFile {
	const state = stateOf(root);
	if (state.limit) return state.limit;
	let limit: LimitFile = { monthlyUsd: null };
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir(root), "limit.json"), "utf8")) as Partial<LimitFile>;
		const monthlyUsd = parseMonthlyLimit(parsed.monthlyUsd ?? null);
		const timeZone = validTimeZone(parsed.timeZone);
		limit = { monthlyUsd: monthlyUsd ?? null, ...(timeZone ? { timeZone } : {}) };
	} catch { /* no limit set */ }
	return state.limit = limit;
}

export function saveLimit(monthlyUsd: number | null, timeZone: string | null, root: string = PATHS.data): LimitFile {
	fs.mkdirSync(/* turbopackIgnore: true */ dir(root), { recursive: true });
	const previous = readLimit(root);
	const zone = timeZone ?? previous.timeZone;
	const next: LimitFile = { monthlyUsd, ...(zone ? { timeZone: zone } : {}) };
	writeFileAtomicSync(path.join(/* turbopackIgnore: true */ dir(root), "limit.json"), JSON.stringify(next, null, "\t") + "\n", { mode: 0o600 });
	return stateOf(root).limit = next;
}

/** The zone months are counted in: the one saved with the limit, then the study clock's, then UTC. */
export function spendingTimeZone(root: string = PATHS.data, fallback?: string | null): string {
	return readLimit(root).timeZone ?? readStudyTime(root).timeZone ?? validTimeZone(fallback) ?? "UTC";
}

function monthWindow(now: number, timeZone: string): { month: MonthKey; start: number; end: number } {
	const month = monthKeyIn(now, timeZone);
	return { month, start: nextMonthStart(previousMonth(month), timeZone), end: nextMonthStart(month, timeZone) };
}

/** This month's rows: they sit in this UTC month's file and the one before. */
function monthRows(root: string, now: number, start: number, end: number): PricedRow[] {
	const here = utcMonth(now);
	const before = utcMonth(Date.UTC(Number(here.slice(0, 4)), Number(here.slice(5, 7)) - 2, 15));
	return [...readMonth(root, before), ...readMonth(root, here)].filter((r) => r.ms >= start && r.ms < end);
}

/** Estimated dollars this month (priced requests only). */
export function monthDollars(root: string = PATHS.data, now = Date.now()): number {
	const zone = spendingTimeZone(root);
	const { start, end } = monthWindow(now, zone);
	return monthRows(root, now, start, end).reduce((sum, r) => sum + (r.dollars ?? 0), 0);
}

/** Why a request to `model` must wait, or null. Subscriptions have no per-request charge, so they keep working. */
export function spendingRefusal(model: string, root: string = PATHS.data, now = Date.now()): string | null {
	if (ownBilling(model)) return null;
	const limit = readLimit(root).monthlyUsd;
	if (limit === null) return null;
	const zone = spendingTimeZone(root);
	const { start, end } = monthWindow(now, zone);
	const dollars = monthRows(root, now, start, end).reduce((sum, r) => sum + (r.dollars ?? 0), 0);
	return dollars >= limit ? limitReachedMessage(dollars, limit, end, zone) : null;
}

// ─── Counting began: add this month's earlier use from the records ──────────

function readStarted(root: string): StartedFile | undefined {
	const state = stateOf(root);
	if (state.started) return state.started;
	try {
		const parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir(root), "started.json"), "utf8")) as Partial<StartedFile>;
		if (typeof parsed.at === "string") return state.started = { at: parsed.at };
	} catch { /* not yet */ }
	return undefined;
}

/**
 * The first time counting runs on a data folder, add the current and
 * previous UTC month's lesson turns, helper jobs and graph runs from their
 * own records, so the month doesn't start at zero. Exams and plugin calls
 * from before then aren't in any record with token counts, so they aren't
 * added. Runs once; later requests come from the meter.
 */
export function startCounting(root: string = PATHS.data, now = Date.now()): void {
	if (readStarted(root)) return;
	const started: StartedFile = { at: new Date(now).toISOString() };
	const here = utcMonth(now);
	const since = Date.UTC(Number(here.slice(0, 4)), Number(here.slice(5, 7)) - 2, 1);
	const rows: LedgerRow[] = [];
	const add = (at: string | number | undefined, model: string | undefined, c: Partial<CallUsage>) => {
		const ms = typeof at === "number" ? at : Date.parse(at ?? "");
		if (!model || !Number.isFinite(ms) || ms < since || ms > now) return;
		const usage = { input: c.inputTokens, output: c.outputTokens, cacheRead: c.cacheReadTokens, cacheWrite: c.cacheWriteTokens, cacheWrite1h: c.cacheWrite1hTokens } as Usage;
		const row = usageRow(model, usage, new Date(ms).toISOString());
		if (row.in || row.out || row.cr || row.cw) rows.push({ ...row, from: "record" });
	};
	if (root === PATHS.data) {
		try {
			for (const summary of stores.chatStore.listChats()) {
				const chat = stores.chatStore.getChat(summary.id);
				if (!chat) continue;
				for (const turn of chat.turns ?? []) for (const step of turn.steps) add(turn.at, turn.model, step);
				for (const run of chat.extractions ?? []) {
					for (const stage of [run.stages?.extractor, run.stages?.auditor]) for (const step of stage?.steps ?? []) add(run.startedAt, stage?.model, step);
				}
				for (const job of stores.jobStore.listJobs(chat.id)) {
					const u = job.usage;
					if (!u) continue;
					if (u.calls?.length) for (const call of u.calls) add(job.createdAt, u.model, call);
					else add(job.createdAt, u.model, u);
				}
			}
			for (const source of stores.graphStore.readSources()) {
				for (const run of source.extractions ?? []) {
					for (const stage of [run.stages?.extractor, run.stages?.auditor]) for (const step of stage?.steps ?? []) add(run.startedAt, stage?.model, step);
				}
			}
		} catch (error) {
			console.error("[spending] could not read earlier use; counting from now:", error);
			rows.length = 0;
		}
	}
	appendRows(root, rows);
	fs.mkdirSync(/* turbopackIgnore: true */ dir(root), { recursive: true });
	writeFileAtomicSync(path.join(/* turbopackIgnore: true */ dir(root), "started.json"), JSON.stringify(started) + "\n", { mode: 0o600 });
	stateOf(root).started = started;
}

// ─── The page ────────────────────────────────────────────────────────────────

/** This month's lessons by estimated cost, from the lessons' own usage logs. */
function lessonRows(start: number, end: number): SpendingLessonRow[] {
	const rows: SpendingLessonRow[] = [];
	for (const summary of stores.chatStore.listChats()) {
		const chat = stores.chatStore.getChat(summary.id);
		if (!chat?.turns?.length) continue;
		let dollars = 0;
		let unpriced = 0;
		let any = false;
		for (const turn of chat.turns) {
			const ms = Date.parse(turn.at);
			if (!(ms >= start && ms < end) || ownBilling(turn.model)) continue;
			any = true;
			let turnDollars = 0;
			let known = turn.steps.length > 0;
			for (const step of turn.steps) {
				const c = callCost(step, turn.model);
				if (c === null) { known = false; break; }
				turnDollars += c;
			}
			if (known) dollars += turnDollars;
			else unpriced++;
		}
		if (any) rows.push({ id: chat.id, title: chat.title ?? "Untitled session", dollars, unpriced });
	}
	return rows.sort((a, b) => b.dollars - a.dollars || b.unpriced - a.unpriced).slice(0, 8);
}

export function spendingSummary(options: { root?: string; now?: number; timeZone?: string | null; lessons?: boolean } = {}): SpendingSummary {
	const root = options.root ?? PATHS.data;
	const now = options.now ?? Date.now();
	const zone = spendingTimeZone(root, options.timeZone);
	const { month, start, end } = monthWindow(now, zone);
	const rows = monthRows(root, now, start, end);
	let dollars = 0, pricedCalls = 0, unpricedCalls = 0, subscriptionCalls = 0;
	const models = new Map<string, SpendingModelRow>();
	const days = new Map<string, number>();
	for (const r of rows) {
		const m = models.get(r.model) ?? { model: r.model, dollars: null, calls: 0, subscription: r.subscription };
		m.calls++;
		if (r.subscription) subscriptionCalls++;
		else if (r.dollars === null) unpricedCalls++;
		else {
			pricedCalls++;
			dollars += r.dollars;
			m.dollars = (m.dollars ?? 0) + r.dollars;
			const day = dayKeyIn(r.ms, zone);
			days.set(day, (days.get(day) ?? 0) + r.dollars);
		}
		models.set(r.model, m);
	}
	const limit = readLimit(root).monthlyUsd;
	const started = readStarted(root);
	const startedMs = started ? Date.parse(started.at) : NaN;
	return {
		month,
		timeZone: zone,
		resetsAt: new Date(end).toISOString(),
		dollars,
		pricedCalls,
		unpricedCalls,
		subscriptionCalls,
		byModel: [...models.values()].sort((a, b) => (b.dollars ?? -1) - (a.dollars ?? -1) || b.calls - a.calls),
		byDay: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => ({ day, dollars: d })),
		lessons: options.lessons === false || root !== PATHS.data ? [] : lessonRows(start, end),
		limit,
		state: limitState(dollars, limit),
		...(startedMs >= start ? { countingSince: started!.at } : {}),
	};
}

// ─── Install + HTTP ──────────────────────────────────────────────────────────

const meter: SpendMeter = {
	refusal: (model) => spendingRefusal(model),
	record: (model, usage) => recordSpend(model, usage),
};

let installed = false;
/** Start counting requests and checking the limit. Safe to call more than once. */
export function installSpending(): void {
	if (installed || process.env.NODE_ENV === "test") return;
	installed = true;
	installSpendMeter(meter);
	try { startCounting(); }
	catch (error) { console.error("[spending] could not start counting:", error); }
}

function json(body: object, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** GET /api/spending?tz=Asia/Jerusalem */
export function handleSpendingGet(request: Request): Response {
	installSpending();
	const tz = new URL(request.url).searchParams.get("tz");
	return json({ summary: spendingSummary({ timeZone: tz }) });
}

/** PUT /api/spending — { monthlyUsd: number | null, timeZone } */
export async function handleSpendingPut(request: Request): Promise<Response> {
	installSpending();
	let body: Record<string, unknown>;
	try { body = await request.json() as Record<string, unknown>; }
	catch { return json({ error: "Send the limit as JSON." }, 400); }
	const monthlyUsd = parseMonthlyLimit(body.monthlyUsd);
	if (monthlyUsd === undefined) return json({ error: "Enter an amount in dollars, like 5 or 12.50." }, 400);
	saveLimit(monthlyUsd, validTimeZone(body.timeZone));
	return json({ summary: spendingSummary() });
}

/** For tests: forget cached files. */
export function resetSpendingCache(root?: string): void {
	if (root) states.delete(root);
	else states.clear();
}
