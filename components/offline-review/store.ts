/**
 * Offline card review, the device side (docs/offline-review.md). Shared by the
 * app (components/offline-review-sync.tsx keeps the copy fresh while online)
 * and the offline page (page.ts, served by public/sw.js without a connection).
 *
 * One IndexedDB record holds this device's copy: whose cards they are (the
 * account), the cards due soon (the pack), and the ratings made offline that
 * haven't reached the server yet (pending). Each rating has its own requestId,
 * so sending it twice never counts it twice (plugins/flashcards/src/offline.cjs).
 */
import type { Schedule } from "../../plugins/flashcards/src/scheduler.cjs";

export const OFFLINE_PAGE = "/offline/review.html";
export const OFFLINE_CACHE = "lh-offline-v1";
const DB_NAME = "lh-offline-review";
const STORE = "state";
const KEY = "current";
const CALL = "/api/plugins/flashcards/call";
const BATCH = 200;

export interface PackCue { id: string; question: string; answer: string; latestRating: number | null }
export interface PackProposition { id: string; name: string; deckIds: string[]; learningCueId: string | null; schedule: Schedule; cues: PackCue[] }
export interface Pack {
	version: 1;
	account: string;
	generatedAt: number;
	settings: { retention: number; learningSteps: number[]; relearningSteps: number[]; dayStart: number };
	decks: Array<{ id: string; name: string }>;
	propositions: PackProposition[];
}
export interface PendingReview { requestId: string; propositionId: string; cueId: string; rating: 1 | 2 | 3 | 4; at: number; base: { reps: number; lastReview: number | null } }
export interface Saved {
	account: string;
	accountName?: string;
	/** Card text. Removed when the account signs out; pending ratings stay until they sync. */
	pack: Pack | null;
	pending: PendingReview[];
	syncedAt?: number;
}

// ─── Pure rules (tests/offline-review.test.ts) ────────────────────────────

/** What the device keeps after the server answered a sync or sent a new pack. */
export function merge(current: Saved | null, fresh: Pack, acknowledged: ReadonlySet<string>, accountName: string | undefined, now: number): Saved {
	// Another account's copy is never mixed with this one's.
	const mine = current && current.account === fresh.account ? current : null;
	const pending = (mine?.pending ?? []).filter((r) => !acknowledged.has(r.requestId));
	return {
		account: fresh.account,
		accountName: accountName ?? mine?.accountName,
		// Ratings still waiting were made against the device's copy: keep it
		// until they are in, so the queue doesn't offer those cards again.
		pack: pending.length && mine?.pack ? mine.pack : fresh,
		pending,
		syncedAt: now,
	};
}

/** A copy that hasn't reached the server for this long loses its card text,
 *  so a lost phone or a removed account doesn't keep the cards readable. */
export const MAX_COPY_AGE_MS = 14 * 86_400_000;

export function expireOld(current: Saved | null, now: number): Saved | null {
	if (!current?.pack) return current;
	const since = current.syncedAt ?? current.pack.generatedAt;
	return now - since > MAX_COPY_AGE_MS ? forgetCards(current) : current;
}

/** Signed out: the cards go; ratings not yet sent stay for the same account. */
export function forgetCards(current: Saved | null): Saved | null {
	if (!current || !current.pending.length) return null;
	return { account: current.account, pending: current.pending, pack: null };
}

// ─── IndexedDB ─────────────────────────────────────────────────────────────

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

export async function readSaved(): Promise<Saved | null> {
	const db = await openDb();
	try {
		return await new Promise((resolve, reject) => {
			const request = db.transaction(STORE).objectStore(STORE).get(KEY);
			request.onsuccess = () => resolve((request.result as Saved | undefined) ?? null);
			request.onerror = () => reject(request.error);
		});
	} finally { db.close(); }
}

/** Read, change and write in one transaction, so two tabs can't lose a rating. */
export async function updateSaved(change: (current: Saved | null) => Saved | null): Promise<Saved | null> {
	const db = await openDb();
	try {
		return await new Promise((resolve, reject) => {
			const tx = db.transaction(STORE, "readwrite");
			const store = tx.objectStore(STORE);
			let next: Saved | null = null;
			const request = store.get(KEY);
			request.onsuccess = () => {
				try {
					next = change((request.result as Saved | undefined) ?? null);
					if (next) store.put(next, KEY); else store.delete(KEY);
				} catch (error) { tx.abort(); reject(error); }
			};
			tx.oncomplete = () => resolve(next);
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error ?? new Error("Couldn't save on this device."));
		});
	} finally { db.close(); }
}

// ─── The server ───────────────────────────────────────────────────────────

export class ServerAnswer extends Error {
	constructor(readonly status: number, message: string) { super(message); }
}

async function call<T>(operation: string, input: object = {}): Promise<T> {
	const response = await fetch(CALL, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ operation, input }),
		credentials: "same-origin",
		cache: "no-store",
		redirect: "error",
	});
	const type = response.headers.get("content-type") ?? "";
	const body = type.includes("application/json") ? await response.json().catch(() => null) as { result?: T; error?: string } | null : null;
	if (!response.ok || !body || !("result" in body)) throw new ServerAnswer(response.status, body?.error ?? `The server answered ${response.status}.`);
	return body.result as T;
}

/** Sends waiting ratings, then saves a fresh copy of the due cards.
 *  Throws when offline or signed out; nothing on the device is lost then. */
export async function syncNow(accountName?: string): Promise<Saved | null> {
	let fresh = await call<Pack>("offline-pack");
	for (;;) {
		const saved = await readSaved();
		// Ratings made under another account can't go to this one.
		const mine = saved?.account === fresh.account ? saved.pending : [];
		const batch = mine.slice(0, BATCH);
		let acknowledged = new Set<string>();
		if (batch.length) {
			const answer = await call<{ results: Array<{ requestId: string }>; pack: Pack }>("offline-sync", { account: fresh.account, reviews: batch });
			acknowledged = new Set(answer.results.map((r) => r.requestId));
			fresh = answer.pack;
		}
		const next = await updateSaved((current) => merge(current, fresh, acknowledged, accountName, Date.now()));
		if (!batch.length || !next?.pending.length) return next;
	}
}

// ─── The offline page's files ─────────────────────────────────────────────

const EXPECTED: Array<[RegExp, RegExp]> = [[/\.html$/, /text\/html/], [/\.js$/, /javascript/], [/\.css$/, /text\/css/], [/\.woff2$/, /font\/woff2|octet-stream/], [/\.json$/, /json/]];

/** Puts the offline page in the cache the service worker reads. Only real
 *  files go in: signed out, the server answers every path with its sign-in page. */
export async function cacheOfflinePage(): Promise<void> {
	if (typeof caches === "undefined") return;
	const listing = await fetch("/offline/files.json", { cache: "no-store", credentials: "same-origin" });
	if (!listing.ok || !(listing.headers.get("content-type") ?? "").includes("json")) return;
	const { version, files } = await listing.json() as { version: string; files: string[] };
	const cache = await caches.open(OFFLINE_CACHE);
	const had = await cache.match("/offline/files.json");
	if (had && (await had.json() as { version?: string }).version === version) return;
	for (const file of files) {
		const response = await fetch(file, { cache: "no-store", credentials: "same-origin" });
		const type = response.headers.get("content-type") ?? "";
		const rule = EXPECTED.find(([path]) => path.test(file));
		if (!response.ok || response.redirected || !rule || !rule[1].test(type)) return;
		if (file === OFFLINE_PAGE && !(await response.clone().text()).includes("data-lh-offline-review")) return;
		await cache.put(file, response);
	}
	for (const request of await cache.keys()) if (!files.includes(new URL(request.url).pathname)) await cache.delete(request);
	await cache.put("/offline/files.json", new Response(JSON.stringify({ version, files }), { headers: { "Content-Type": "application/json" } }));
}

/** Everything offline review keeps on this device, gone. */
export async function clearDevice(): Promise<void> {
	await updateSaved(() => null).catch(() => null);
	if (typeof caches !== "undefined") await caches.delete(OFFLINE_CACHE).catch(() => false);
}

/** Before signing out: send what's waiting, then clear this device. Returns
 *  false when ratings couldn't be sent and the person chose to stay. */
export async function beforeSignOut(confirmLoss: (waiting: number) => boolean): Promise<boolean> {
	try { await syncNow(); } catch { /* offline or the server is away: ask below */ }
	const waiting = (await readSaved().catch(() => null))?.pending.length ?? 0;
	if (waiting && !confirmLoss(waiting)) return false;
	await clearDevice();
	return true;
}
