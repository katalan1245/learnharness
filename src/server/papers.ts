/**
 * The paper reader's API (docs/archive/paper-reader-plan.md), cloud mode only:
 *
 *   GET  /api/papers                → every uploaded PDF across sessions
 *   GET  /api/papers/file?path=…    → the PDF's bytes
 *   GET  /api/papers/state?path=…   → last page, highlights, notes
 *   POST /api/papers/state          → { path, change } (store/papers.ts)
 *   GET  /api/papers/search?q=…     → full text, highlights and notes of every paper
 *
 * Proxy already requires the signed-in session for every /api route in
 * cloud mode; these handlers add: only .pdf files inside the uploads folder.
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { PATHS } from "../../config.ts";
import { chatStore } from "../store/chats.ts";
import type { PaperNotesSource } from "../agent/tools/paper-notes.ts";
import type { PaperSearchSource } from "../agent/tools/paper-search.ts";
import {
	applyPaperChange, formatPaperNotes, formatPaperSearch, isServablePaper, learnerTextsOf, MIN_SEARCH_QUERY, pdfPathsIn, readPaperState,
	searchPapers, type PaperSearchResult,
} from "../store/papers.ts";
import { cloudMode } from "./cloud-auth.ts";
import { awaitPaperTexts, queuePaperText, type PaperTextExtractor } from "./paper-text.ts";

export interface PaperListEntry {
	path: string;
	name: string;
	/** The lesson the paper was first attached in: "Ask about this" goes there. */
	chatId: string;
	chatTitle: string;
	/** When it was attached (ISO). */
	addedAt: string;
	lastPage?: number;
	highlightCount: number;
}

const noStore = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });

export interface PaperOptions {
	env?: NodeJS.ProcessEnv;
	uploadsRoot?: string;
	dataRoot?: string;
	/** Tests: how a PDF's text is pulled out. */
	extract?: PaperTextExtractor;
	/** How long a search waits for papers still being read (ms). */
	searchBudgetMs?: number;
}

/** Every uploaded PDF the learner attached, newest first; each with the
 *  first lesson it appeared in. */
export function listPapers(options: PaperOptions = {}): PaperListEntry[] {
	const uploadsRoot = options.uploadsRoot ?? PATHS.uploads;
	const found = new Map<string, PaperListEntry>();
	for (const summary of chatStore.listChats()) {
		const record = chatStore.getChat(summary.id);
		if (!record) continue;
		for (const message of record.messages as { role?: unknown; timestamp?: unknown }[]) {
			for (const pdfPath of pdfPathsIn(learnerTextsOf([message]), uploadsRoot)) {
				const at = typeof message.timestamp === "number" ? new Date(message.timestamp).toISOString() : record.createdAt;
				const known = found.get(pdfPath);
				if (known && known.addedAt <= at) continue;
				found.set(pdfPath, { path: pdfPath, name: path.basename(pdfPath), chatId: record.id, chatTitle: record.title, addedAt: at, highlightCount: 0 });
			}
		}
	}
	const out: PaperListEntry[] = [];
	for (const entry of found.values()) {
		if (!isServablePaper(entry.path, uploadsRoot)) continue;
		const state = readPaperState(entry.path, options.dataRoot);
		out.push({ ...entry, ...(state.lastPage ? { lastPage: state.lastPage } : {}), highlightCount: state.highlights.length });
	}
	return out.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}

function refused(options: PaperOptions): Response | null {
	return cloudMode(options.env ?? process.env) ? null : json({ error: "The paper reader works on a cloud server." }, 404);
}

export function handlePaperList(_request: Request, options: PaperOptions = {}): Response {
	const refusal = refused(options);
	if (refusal) return refusal;
	const papers = listPapers(options);
	// Papers from before search existed: read them now, so a search soon after finds them.
	queuePaperText(papers.map((p) => p.path), { dataRoot: options.dataRoot, extract: options.extract });
	return json({ papers });
}

export interface PaperSearchResponse {
	query: string;
	results: (PaperSearchResult & { chatId: string })[];
	/** Papers still being read, not searched yet. */
	pending: number;
}

/** Search every paper (text, highlights, notes), waiting a little for
 *  papers whose text isn't kept yet. */
export async function searchAllPapers(query: string, options: PaperOptions = {}): Promise<PaperSearchResponse> {
	const papers = listPapers(options);
	if (query.trim().length < MIN_SEARCH_QUERY) return { query, results: [], pending: 0 };
	const pending = await awaitPaperTexts(papers.map((p) => p.path), options.searchBudgetMs ?? 8000, { dataRoot: options.dataRoot, extract: options.extract });
	const chatOf = new Map(papers.map((p) => [p.path, p.chatId]));
	const results = searchPapers(query, papers, { dataRoot: options.dataRoot }).map((r) => ({ ...r, chatId: chatOf.get(r.path) ?? "" }));
	return { query, results, pending };
}

export async function handlePaperSearch(request: Request, options: PaperOptions = {}): Promise<Response> {
	const refusal = refused(options);
	if (refusal) return refusal;
	const query = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 200);
	return json(await searchAllPapers(query, options));
}

export function handlePaperFile(request: Request, options: PaperOptions = {}): Response {
	const refusal = refused(options);
	if (refusal) return refusal;
	const pdfPath = new URL(request.url).searchParams.get("path");
	if (!isServablePaper(pdfPath, options.uploadsRoot ?? PATHS.uploads)) return json({ error: "No such paper." }, 404);
	const size = fs.statSync(pdfPath).size;
	const body = Readable.toWeb(fs.createReadStream(pdfPath)) as ReadableStream<Uint8Array>;
	return new Response(body, {
		headers: {
			"Content-Type": "application/pdf",
			"Content-Length": String(size),
			"Cache-Control": "private, max-age=3600",
			"X-Content-Type-Options": "nosniff",
			"Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(path.basename(pdfPath))}`,
		},
	});
}

export async function handlePaperState(request: Request, options: PaperOptions = {}): Promise<Response> {
	const refusal = refused(options);
	if (refusal) return refusal;
	const uploadsRoot = options.uploadsRoot ?? PATHS.uploads;
	if (request.method === "GET") {
		const pdfPath = new URL(request.url).searchParams.get("path");
		if (!isServablePaper(pdfPath, uploadsRoot)) return json({ error: "No such paper." }, 404);
		return json(readPaperState(pdfPath, options.dataRoot));
	}
	const body = (await request.json().catch(() => null)) as { path?: unknown; change?: unknown } | null;
	if (!isServablePaper(body?.path, uploadsRoot)) return json({ error: "No such paper." }, 404);
	const result = applyPaperChange(body.path, body.change, options.dataRoot);
	return "error" in result ? json(result, 400) : json(result);
}

/** The `paper_notes` tool's source for one lesson (the agent layer gets
 *  it injected; it never reads the store itself). */
export function paperNotesFor(chatId: string, options: PaperOptions = {}): PaperNotesSource {
	return {
		attached: () => pdfPathsIn(learnerTextsOf(chatStore.getChat(chatId)?.messages ?? []), options.uploadsRoot ?? PATHS.uploads),
		notes: (pdfPath) => formatPaperNotes(readPaperState(pdfPath, options.dataRoot)),
	};
}

/** The `paper_search` tool's source: every paper the learner has. */
export function paperSearchSource(options: PaperOptions = {}): PaperSearchSource {
	return {
		search: async (query) => {
			const { results, pending } = await searchAllPapers(query, options);
			return formatPaperSearch(query, results, pending);
		},
	};
}
