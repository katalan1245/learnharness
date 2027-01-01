"use client";

import { quoteFilePath } from "@/src/core";

/** The paper reader's client side of /api/papers (src/server/papers.ts). */

export interface PaperRect { x: number; y: number; w: number; h: number }
export interface PaperHighlight {
	id: string;
	page: number;
	text: string;
	rects: PaperRect[];
	note?: string;
	createdAt: string;
	updatedAt: string;
}
export interface PaperState { path: string; lastPage?: number; highlights: PaperHighlight[] }
export interface PaperListEntry {
	path: string;
	name: string;
	chatId: string;
	chatTitle: string;
	addedAt: string;
	lastPage?: number;
	highlightCount: number;
}

export const paperFileUrl = (path: string) => `/api/papers/file?path=${encodeURIComponent(path)}`;
export const paperName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

/** A PDF uploaded to the cloud server: what the reader can open. The
 *  server checks again; this only decides whether a chip is tappable. */
export function isUploadedPdf(path: string): boolean {
	return /\.pdf$/i.test(path) && /[\\/]uploads[\\/]/.test(path);
}

export async function fetchPaperState(path: string): Promise<PaperState> {
	const res = await fetch(`/api/papers/state?path=${encodeURIComponent(path)}`, { cache: "no-store" });
	if (!res.ok) throw new Error(`paper state ${res.status}`);
	return (await res.json()) as PaperState;
}

export type PaperChange =
	| { action: "page"; page: number }
	| { action: "add"; page: number; text: string; rects: PaperRect[]; note?: string }
	| { action: "note"; id: string; note: string }
	| { action: "delete"; id: string };

export async function changePaper(path: string, change: PaperChange): Promise<PaperState> {
	const res = await fetch("/api/papers/state", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ path, change }),
	});
	if (!res.ok) throw new Error(`paper change ${res.status}`);
	return (await res.json()) as PaperState;
}

export async function fetchPapers(): Promise<PaperListEntry[]> {
	const res = await fetch("/api/papers", { cache: "no-store" });
	if (!res.ok) throw new Error(`papers ${res.status}`);
	return ((await res.json()) as { papers: PaperListEntry[] }).papers;
}

/** The text "Ask" and "Explain simpler" put in the lesson's composer:
 *  the paper (as a file chip), the page, and the passage quoted. */
export function paperAskText(path: string, page: number, passage: string, kind: "ask" | "simpler"): string {
	const quoted = `> ${passage.trim().replace(/\s+/g, " ")}`;
	const head = `${quoteFilePath(path)} (p. ${page}):\n${quoted}\n\n`;
	return kind === "simpler" ? `${head}Explain this more simply.` : head;
}

// "Ask" from outside the paper's lesson: the lesson opens with the text
// waiting in its composer (read once, then cleared).
const ASK_KEY = (chatId: string) => `lh-paper-ask:${chatId}`;
export function stashPaperAsk(chatId: string, text: string): void {
	try { sessionStorage.setItem(ASK_KEY(chatId), text); } catch { /* storage unavailable */ }
}
export function takePaperAsk(chatId: string): string | null {
	try {
		const text = sessionStorage.getItem(ASK_KEY(chatId));
		if (text !== null) sessionStorage.removeItem(ASK_KEY(chatId));
		return text;
	} catch {
		return null;
	}
}

/** "/chat/<id>?paper=<path>&page=<n>": a lesson that opens with its paper. */
export function paperLessonHref(chatId: string, path: string, page?: number): string {
	const params = new URLSearchParams({ paper: path });
	if (page) params.set("page", String(page));
	return `/chat/${encodeURIComponent(chatId)}?${params.toString()}`;
}

/** Selection rectangles (client coordinates) → page fractions, merged per
 *  line so a highlight is a few bars, not one box per glyph run. */
export function rectsToPageFractions(rects: readonly DOMRectReadOnly[], page: DOMRectReadOnly): PaperRect[] {
	const out: PaperRect[] = [];
	for (const r of rects) {
		if (r.width < 1 || r.height < 1) continue;
		const x = (r.left - page.left) / page.width, y = (r.top - page.top) / page.height;
		const w = r.width / page.width, h = r.height / page.height;
		if (x > 1 || y > 1 || x + w < 0 || y + h < 0) continue;
		const line = out.find((o) => Math.abs(o.y - y) < h * 0.5 && Math.abs(o.h - h) < h * 0.5 && x <= o.x + o.w + 0.02 && x + w >= o.x - 0.02);
		if (line) {
			const left = Math.min(line.x, x), right = Math.max(line.x + line.w, x + w);
			line.x = left; line.w = right - left;
			line.y = Math.min(line.y, y); line.h = Math.max(line.h, h);
		} else {
			out.push({ x, y, w, h });
		}
	}
	return out.slice(0, 64).map((r) => ({
		x: clamp01(r.x), y: clamp01(r.y),
		w: Math.min(r.w, 1 - clamp01(r.x)), h: Math.min(r.h, 1 - clamp01(r.y)),
	}));
}
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

// ─── search across papers (GET /api/papers/search) ───────────────────────────

export type PaperHitKind = "text" | "highlight" | "note";
export interface PaperSearchHit {
	path: string;
	name: string;
	page: number;
	kind: PaperHitKind;
	line: string;
	match: { start: number; length: number };
}
export interface PaperSearchResult { path: string; name: string; chatId: string; hits: PaperSearchHit[]; total: number }
export interface PaperSearchResponse { query: string; results: PaperSearchResult[]; pending: number }

export const MIN_PAPER_QUERY = 2;

export async function searchPapersText(query: string, signal?: AbortSignal): Promise<PaperSearchResponse> {
	const res = await fetch(`/api/papers/search?q=${encodeURIComponent(query)}`, { cache: "no-store", signal });
	if (!res.ok) throw new Error(`paper search ${res.status}`);
	return (await res.json()) as PaperSearchResponse;
}

/** A hit's line in three pieces, the match in the middle (clamped, so a
 *  bad offset never throws or drops text). */
export function splitHitLine(hit: Pick<PaperSearchHit, "line" | "match">): [string, string, string] {
	const start = Math.min(hit.line.length, Math.max(0, hit.match.start));
	const end = Math.min(hit.line.length, start + Math.max(0, hit.match.length));
	return [hit.line.slice(0, start), hit.line.slice(start, end), hit.line.slice(end)];
}

// ─── highlight → flashcard (POST /api/papers/card) ───────────────────────────

export interface CardDraft { question: string; answer: string }

async function cardRequest<T>(body: Record<string, unknown>): Promise<T> {
	const res = await fetch("/api/papers/card", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
	const data = (await res.json().catch(() => ({}))) as T & { error?: string };
	if (!res.ok) throw new Error(data.error || `card ${res.status}`);
	return data;
}

/** The tutor writes a card from the passage (nothing is saved yet). */
export function draftPaperCard(path: string, page: number, text: string): Promise<CardDraft> {
	return cardRequest<CardDraft>({ action: "draft", path, page, text });
}

/** Save the (edited) card into the paper's Flashcards deck. */
export function savePaperCard(path: string, page: number, card: CardDraft, requestId: string): Promise<{ deckId: string; deckName: string }> {
	return cardRequest({ action: "save", path, page, question: card.question, answer: card.answer, requestId });
}
