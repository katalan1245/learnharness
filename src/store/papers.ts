/**
 * The paper reader's saved state (docs/archive/paper-reader-plan.md): per paper, the
 * last page you read and your highlights with optional notes. One JSON file
 * per paper under <data>/papers/, keyed by a hash of the PDF's path, so the
 * iPhone and the PC read and write the same record.
 *
 * Papers are the PDFs uploaded to the cloud server (cloud mode only, owner
 * 2026-12-18). The file itself never moves; this record only points at it.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { parseFilePaths } from "../core/file-paths.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

/** A highlight's position: rectangles in page fractions (0–1, from the
 *  top-left), so it lands in the same place at any zoom or screen size. */
export interface PaperRect { x: number; y: number; w: number; h: number }

export interface PaperHighlight {
	id: string;
	/** 1-based page number. */
	page: number;
	/** The highlighted text, as selected. */
	text: string;
	rects: PaperRect[];
	/** Optional note (owner: any highlight can carry one). */
	note?: string;
	createdAt: string;
	updatedAt: string;
}

export interface PaperState {
	version: 1;
	path: string;
	/** 1-based; absent until the paper was opened. */
	lastPage?: number;
	highlights: PaperHighlight[];
	/** The Flashcards deck this paper's cards go into ("Make card"). */
	flashcardDeckId?: string;
	updatedAt: string;
}

export const MAX_HIGHLIGHT_TEXT = 4000;
export const MAX_NOTE = 4000;
const MAX_RECTS = 64;

export function papersDir(dataRoot: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataRoot, "papers");
}

export function paperIdOf(pdfPath: string): string {
	return createHash("sha256").update(pdfPath).digest("hex").slice(0, 24);
}

/** True for a .pdf file path inside the uploads folder (no traversal, no
 *  symlink out). The path must exist and be a regular file. */
export function isServablePaper(pdfPath: unknown, uploadsRoot: string = PATHS.uploads): pdfPath is string {
	if (typeof pdfPath !== "string" || !pdfPath || !path.isAbsolute(pdfPath)) return false;
	if (!/\.pdf$/i.test(pdfPath)) return false;
	try {
		const root = fs.realpathSync(uploadsRoot);
		const real = fs.realpathSync(pdfPath);
		const relative = path.relative(root, real);
		if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return false;
		return fs.statSync(real).isFile();
	} catch {
		return false;
	}
}

function emptyState(pdfPath: string): PaperState {
	return { version: 1, path: pdfPath, highlights: [], updatedAt: new Date(0).toISOString() };
}

export function readPaperState(pdfPath: string, dataRoot?: string): PaperState {
	const file = path.join(/* turbopackIgnore: true */ papersDir(dataRoot), `${paperIdOf(pdfPath)}.json`);
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<PaperState>;
		if (parsed?.path !== pdfPath || !Array.isArray(parsed.highlights)) return emptyState(pdfPath);
		return {
			version: 1,
			path: pdfPath,
			lastPage: typeof parsed.lastPage === "number" ? parsed.lastPage : undefined,
			highlights: parsed.highlights.filter(isHighlight),
			...(typeof parsed.flashcardDeckId === "string" ? { flashcardDeckId: parsed.flashcardDeckId } : {}),
			updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date(0).toISOString(),
		};
	} catch {
		return emptyState(pdfPath);
	}
}

function writePaperState(state: PaperState, dataRoot?: string): PaperState {
	const dir = papersDir(dataRoot);
	fs.mkdirSync(dir, { recursive: true });
	const next = { ...state, updatedAt: new Date().toISOString() };
	writeFileAtomicSync(path.join(/* turbopackIgnore: true */ dir, `${paperIdOf(state.path)}.json`), JSON.stringify(next, null, "\t"));
	return next;
}

function isHighlight(h: unknown): h is PaperHighlight {
	const v = h as Partial<PaperHighlight> | null;
	return !!v && typeof v.id === "string" && typeof v.page === "number" && typeof v.text === "string" && Array.isArray(v.rects);
}

const fraction = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= -0.01 && n <= 1.01;

function cleanRects(rects: unknown): PaperRect[] | null {
	if (!Array.isArray(rects) || rects.length === 0 || rects.length > MAX_RECTS) return null;
	const out: PaperRect[] = [];
	for (const r of rects as Partial<PaperRect>[]) {
		if (!r || !fraction(r.x) || !fraction(r.y) || !fraction(r.w) || !fraction(r.h)) return null;
		out.push({ x: r.x, y: r.y, w: r.w, h: r.h });
	}
	return out;
}

const validPage = (page: unknown): page is number => typeof page === "number" && Number.isInteger(page) && page >= 1 && page <= 100_000;

/** The one write path: every change the reader makes. Returns the new
 *  state, or an error message for a malformed change. */
export type PaperChange =
	| { action: "page"; page: number }
	| { action: "add"; page: number; text: string; rects: PaperRect[]; note?: string }
	| { action: "note"; id: string; note: string }
	| { action: "delete"; id: string };

export function applyPaperChange(pdfPath: string, change: unknown, dataRoot?: string): PaperState | { error: string } {
	const c = change as Record<string, unknown> | null;
	if (!c || typeof c !== "object") return { error: "change must be an object" };
	const state = readPaperState(pdfPath, dataRoot);
	const now = new Date().toISOString();
	switch (c.action) {
		case "page": {
			if (!validPage(c.page)) return { error: "page must be a whole number from 1" };
			return writePaperState({ ...state, lastPage: c.page }, dataRoot);
		}
		case "add": {
			if (!validPage(c.page)) return { error: "page must be a whole number from 1" };
			if (typeof c.text !== "string" || !c.text.trim() || c.text.length > MAX_HIGHLIGHT_TEXT) return { error: `text must be 1–${MAX_HIGHLIGHT_TEXT} characters` };
			const rects = cleanRects(c.rects);
			if (!rects) return { error: "rects must be 1–64 rectangles in page fractions" };
			if (c.note !== undefined && (typeof c.note !== "string" || c.note.length > MAX_NOTE)) return { error: `note must be at most ${MAX_NOTE} characters` };
			const note = typeof c.note === "string" && c.note.trim() ? c.note.trim() : undefined;
			const highlight: PaperHighlight = {
				id: `hl_${randomBytes(6).toString("hex")}`,
				page: c.page, text: c.text.trim(), rects, ...(note ? { note } : {}), createdAt: now, updatedAt: now,
			};
			return writePaperState({ ...state, highlights: [...state.highlights, highlight] }, dataRoot);
		}
		case "note": {
			if (typeof c.note !== "string" || c.note.length > MAX_NOTE) return { error: `note must be at most ${MAX_NOTE} characters` };
			const target = state.highlights.find((h) => h.id === c.id);
			if (!target) return { error: "no highlight with that id" };
			const note = c.note.trim();
			const highlights = state.highlights.map((h) => {
				if (h.id !== target.id) return h;
				const { note: _old, ...rest } = h;
				return { ...rest, ...(note ? { note } : {}), updatedAt: now };
			});
			return writePaperState({ ...state, highlights }, dataRoot);
		}
		case "delete": {
			if (!state.highlights.some((h) => h.id === c.id)) return { error: "no highlight with that id" };
			return writePaperState({ ...state, highlights: state.highlights.filter((h) => h.id !== c.id) }, dataRoot);
		}
		default:
			return { error: "action must be page, add, note or delete" };
	}
}

/** Remember the Flashcards deck the paper's cards go into (server-side
 *  only; not one of the reader's changes). */
export function setPaperDeck(pdfPath: string, deckId: string, dataRoot?: string): PaperState {
	return writePaperState({ ...readPaperState(pdfPath, dataRoot), flashcardDeckId: deckId }, dataRoot);
}

/** The uploaded PDFs a set of message texts refers to, in order, deduplicated. */
export function pdfPathsIn(texts: readonly string[], uploadsRoot: string = PATHS.uploads): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const text of texts) {
		for (const part of parseFilePaths(text)) {
			if (part.kind !== "path" || seen.has(part.path)) continue;
			if (!/\.pdf$/i.test(part.path) || !part.path.startsWith(uploadsRoot + path.sep)) continue;
			seen.add(part.path);
			out.push(part.path);
		}
	}
	return out;
}

/** "Highlights and notes" as the teacher reads them (the paper_notes tool). */
export function formatPaperNotes(state: PaperState): string {
	const name = path.basename(state.path);
	if (state.highlights.length === 0) return `${name}: no highlights yet.`;
	const lines = [...state.highlights]
		.sort((a, b) => a.page - b.page || a.createdAt.localeCompare(b.createdAt))
		.map((h) => `- p. ${h.page}: "${h.text}"${h.note ? `\n  Note: ${h.note}` : ""}`);
	return `${name} (${state.highlights.length} highlight${state.highlights.length === 1 ? "" : "s"}):\n${lines.join("\n")}`;
}

/** The learner's own text in a stored transcript (where attached files
 *  appear as quoted paths): user messages, string or text-part content. */
export function learnerTextsOf(messages: readonly unknown[]): string[] {
	const out: string[] = [];
	for (const m of messages as { role?: unknown; content?: unknown }[]) {
		if (m?.role !== "user") continue;
		if (typeof m.content === "string") out.push(m.content);
		else if (Array.isArray(m.content)) {
			for (const part of m.content as { type?: unknown; text?: unknown }[]) {
				if (part?.type === "text" && typeof part.text === "string") out.push(part.text);
			}
		}
	}
	return out;
}

// ─── full text, for search across papers ─────────────────────────────────────

/** A paper's text, pulled out of the PDF once and kept next to its state
 *  (<data>/papers/<id>.text.json). Tied to the file's size and mtime, so a
 *  replaced file is read again. */
export interface PaperText {
	version: 1;
	path: string;
	size: number;
	mtimeMs: number;
	/** One entry per page (1-based page = index + 1); "" for a page with no text. */
	pages: string[];
	extractedAt: string;
}

const paperTextFile = (pdfPath: string, dataRoot?: string) =>
	path.join(/* turbopackIgnore: true */ papersDir(dataRoot), `${paperIdOf(pdfPath)}.text.json`);

function fileStamp(pdfPath: string): { size: number; mtimeMs: number } | null {
	try {
		const stat = fs.statSync(pdfPath);
		return { size: stat.size, mtimeMs: Math.floor(stat.mtimeMs) };
	} catch {
		return null;
	}
}

/** The kept text, or null when it was never pulled out (or the file changed). */
export function readPaperText(pdfPath: string, dataRoot?: string): PaperText | null {
	const stamp = fileStamp(pdfPath);
	if (!stamp) return null;
	try {
		const parsed = JSON.parse(fs.readFileSync(paperTextFile(pdfPath, dataRoot), "utf8")) as Partial<PaperText>;
		if (parsed?.version !== 1 || parsed.path !== pdfPath || !Array.isArray(parsed.pages)) return null;
		if (parsed.size !== stamp.size || parsed.mtimeMs !== stamp.mtimeMs) return null;
		return { ...parsed, pages: parsed.pages.map((p) => (typeof p === "string" ? p : "")) } as PaperText;
	} catch {
		return null;
	}
}

export function writePaperText(pdfPath: string, pages: readonly string[], dataRoot?: string): PaperText | null {
	const stamp = fileStamp(pdfPath);
	if (!stamp) return null;
	const dir = papersDir(dataRoot);
	fs.mkdirSync(dir, { recursive: true });
	const text: PaperText = { version: 1, path: pdfPath, ...stamp, pages: [...pages], extractedAt: new Date().toISOString() };
	writeFileAtomicSync(paperTextFile(pdfPath, dataRoot), JSON.stringify(text));
	return text;
}

/** Where a search hit was found: the paper's text, a highlight, or a note. */
export type PaperHitKind = "text" | "highlight" | "note";

export interface PaperSearchHit {
	path: string;
	name: string;
	page: number;
	kind: PaperHitKind;
	/** The matching line, trimmed around the match. */
	line: string;
	/** Where the match sits inside `line` (for bold-facing it). */
	match: { start: number; length: number };
}

export interface PaperSearchResult {
	path: string;
	name: string;
	hits: PaperSearchHit[];
	/** Every hit in this paper, including those past the per-paper cap. */
	total: number;
}

export const MIN_SEARCH_QUERY = 2;
const SNIPPET_BEFORE = 60;
const SNIPPET_LENGTH = 180;

/** One line around a match: whole when short, else cut at word edges with "…". */
export function snippetAround(line: string, start: number, length: number): { line: string; match: { start: number; length: number } } {
	// Collapsing whitespace shifts offsets: find the match again in the flat line.
	const flat = line.replace(/\s+/g, " ").trim();
	const needle = line.slice(start, start + length).replace(/\s+/g, " ");
	const at = Math.max(0, flat.toLowerCase().indexOf(needle.toLowerCase()));
	if (flat.length <= SNIPPET_LENGTH) return { line: flat, match: { start: at, length: needle.length } };
	let from = Math.max(0, at - SNIPPET_BEFORE);
	if (from > 0) { const space = flat.indexOf(" ", from); if (space >= 0 && space < at) from = space + 1; }
	let to = Math.max(Math.min(flat.length, from + SNIPPET_LENGTH), Math.min(flat.length, at + needle.length));
	if (to < flat.length) { const space = flat.lastIndexOf(" ", to); if (space >= at + needle.length) to = space; }
	const head = from > 0 ? "…" : "", tail = to < flat.length ? "…" : "";
	return { line: `${head}${flat.slice(from, to)}${tail}`, match: { start: head.length + at - from, length: needle.length } };
}

function hitsInText(text: string, needle: string): { line: string; index: number }[] {
	const out: { line: string; index: number }[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.replace(/\s+/g, " ").trim();
		const index = line.toLowerCase().indexOf(needle);
		if (index >= 0) out.push({ line, index });
	}
	return out;
}

/**
 * Search the text of every given paper, plus its highlights and notes
 * (case-insensitive, the query taken literally). Papers whose text was not
 * pulled out yet are searched by their highlights and notes only. Results
 * keep the order of `papers`; a paper lists its highlights and notes first,
 * then its text hits in page order.
 */
export function searchPapers(
	query: string,
	papers: readonly { path: string; name: string }[],
	options: { dataRoot?: string; perPaper?: number; maxPapers?: number } = {},
): PaperSearchResult[] {
	const needle = query.trim().replace(/\s+/g, " ").toLowerCase();
	if (needle.length < MIN_SEARCH_QUERY) return [];
	const perPaper = options.perPaper ?? 5;
	const maxPapers = options.maxPapers ?? 30;
	const results: PaperSearchResult[] = [];
	for (const paper of papers) {
		const hits: PaperSearchHit[] = [];
		const add = (page: number, kind: PaperHitKind, line: string, index: number) => {
			const snippet = snippetAround(line, index, needle.length);
			hits.push({ path: paper.path, name: paper.name, page, kind, ...snippet });
		};
		const state = readPaperState(paper.path, options.dataRoot);
		for (const h of [...state.highlights].sort((a, b) => a.page - b.page || a.createdAt.localeCompare(b.createdAt))) {
			for (const m of hitsInText(h.text, needle)) add(h.page, "highlight", m.line, m.index);
			if (h.note) for (const m of hitsInText(h.note, needle)) add(h.page, "note", m.line, m.index);
		}
		const text = readPaperText(paper.path, options.dataRoot);
		text?.pages.forEach((pageText, i) => {
			for (const m of hitsInText(pageText, needle)) add(i + 1, "text", m.line, m.index);
		});
		if (hits.length === 0) continue;
		results.push({ path: paper.path, name: paper.name, hits: hits.slice(0, perPaper), total: hits.length });
		if (results.length >= maxPapers) break;
	}
	return results;
}

/** The search as the teacher reads it (the paper_search tool). */
export function formatPaperSearch(query: string, results: readonly PaperSearchResult[], pending = 0): string {
	const waiting = pending > 0 ? `\n(${pending} paper${pending === 1 ? " is" : "s are"} still being read and not searched yet.)` : "";
	if (results.length === 0) return `No paper mentions "${query.trim()}".${waiting}`;
	const label: Record<PaperHitKind, string> = { text: "", highlight: " (highlight)", note: " (learner's note)" };
	const blocks = results.map((r) => {
		const more = r.total > r.hits.length ? `\n  …and ${r.total - r.hits.length} more` : "";
		return `${r.path}\n${r.hits.map((h) => `  - p. ${h.page}${label[h.kind]}: ${h.line}`).join("\n")}${more}`;
	});
	return `${blocks.join("\n\n")}${waiting}`;
}
