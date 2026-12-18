/**
 * The paper reader's saved state (docs/paper-reader-plan.md): per paper, the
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
