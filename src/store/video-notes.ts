/**
 * Video notes (night plan D2): the learner's notes on a lesson's videos,
 * each at a moment of the video. One JSON file per lesson under
 * <data>/video-notes/, kept apart from the transcript so a note saved while
 * the teacher is answering never races the turn's own save. Deleted with
 * the lesson.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

export interface VideoNote {
	id: string;
	/** The video's steer message in the lesson. */
	messageId: string;
	/** Seconds into the video (whole or fractional). */
	seconds: number;
	text: string;
	createdAt: string;
}

export interface VideoNotesRecord {
	version: 1;
	chatId: string;
	notes: VideoNote[];
}

export const MAX_VIDEO_NOTE = 2000;
const MAX_NOTES_PER_LESSON = 500;
const MAX_SECONDS = 24 * 3600;

export function videoNotesDir(dataRoot: string = PATHS.data): string {
	return path.join(/* turbopackIgnore: true */ dataRoot, "video-notes");
}

/** Chat ids are generated, but the file name is still checked. */
const safeId = (chatId: string) => /^[A-Za-z0-9_-]{1,100}$/.test(chatId);
const fileOf = (chatId: string, dataRoot?: string) => path.join(/* turbopackIgnore: true */ videoNotesDir(dataRoot), `${chatId}.json`);

function isNote(n: unknown): n is VideoNote {
	const v = n as Partial<VideoNote> | null;
	return !!v && typeof v.id === "string" && typeof v.messageId === "string" && typeof v.seconds === "number" && typeof v.text === "string";
}

const sorted = (notes: VideoNote[]) => [...notes].sort((a, b) => a.seconds - b.seconds || a.createdAt.localeCompare(b.createdAt));

export function readVideoNotes(chatId: string, dataRoot?: string): VideoNotesRecord {
	const empty: VideoNotesRecord = { version: 1, chatId, notes: [] };
	if (!safeId(chatId)) return empty;
	try {
		const parsed = JSON.parse(fs.readFileSync(fileOf(chatId, dataRoot), "utf8")) as Partial<VideoNotesRecord>;
		if (parsed?.chatId !== chatId || !Array.isArray(parsed.notes)) return empty;
		return { version: 1, chatId, notes: sorted(parsed.notes.filter(isNote)) };
	} catch {
		return empty;
	}
}

function write(record: VideoNotesRecord, dataRoot?: string): VideoNotesRecord {
	const dir = videoNotesDir(dataRoot);
	fs.mkdirSync(dir, { recursive: true });
	const next = { ...record, notes: sorted(record.notes) };
	writeFileAtomicSync(fileOf(record.chatId, dataRoot), JSON.stringify(next, null, "\t"));
	return next;
}

export type VideoNoteChange =
	| { action: "add"; messageId: string; seconds: number; text: string }
	| { action: "delete"; id: string };

/** The one write path. `isVideo` says whether a message id is one of this
 *  lesson's videos (the route checks the transcript). */
export function applyVideoNoteChange(
	chatId: string,
	change: unknown,
	isVideo: (messageId: string) => boolean,
	dataRoot?: string,
): VideoNotesRecord | { error: string } {
	if (!safeId(chatId)) return { error: "no such lesson" };
	const c = change as Record<string, unknown> | null;
	if (!c || typeof c !== "object") return { error: "change must be an object" };
	const record = readVideoNotes(chatId, dataRoot);
	switch (c.action) {
		case "add": {
			if (typeof c.messageId !== "string" || !isVideo(c.messageId)) return { error: "no video with that message id" };
			if (typeof c.seconds !== "number" || !Number.isFinite(c.seconds) || c.seconds < 0 || c.seconds > MAX_SECONDS) return { error: "seconds must be a time in the video" };
			if (typeof c.text !== "string" || !c.text.trim() || c.text.length > MAX_VIDEO_NOTE) return { error: `text must be 1–${MAX_VIDEO_NOTE} characters` };
			if (record.notes.length >= MAX_NOTES_PER_LESSON) return { error: "this lesson has too many video notes" };
			const note: VideoNote = {
				id: `vn_${randomBytes(6).toString("hex")}`,
				messageId: c.messageId,
				seconds: Math.round(c.seconds * 10) / 10,
				text: c.text.trim(),
				createdAt: new Date().toISOString(),
			};
			return write({ ...record, notes: [...record.notes, note] }, dataRoot);
		}
		case "delete": {
			if (!record.notes.some((n) => n.id === c.id)) return { error: "no note with that id" };
			return write({ ...record, notes: record.notes.filter((n) => n.id !== c.id) }, dataRoot);
		}
		default:
			return { error: "action must be add or delete" };
	}
}

export function deleteVideoNotes(chatId: string, dataRoot?: string): void {
	if (!safeId(chatId)) return;
	try { fs.rmSync(fileOf(chatId, dataRoot), { force: true }); } catch { /* best effort */ }
}

/** m:ss or h:mm:ss. */
export function videoClock(seconds: number): string {
	const t = Math.max(0, Math.floor(seconds));
	const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, "0");
	return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** The notes as the teacher reads them (the video_notes tool). */
export function formatVideoNotes(videos: readonly { messageId: string; title: string }[], record: VideoNotesRecord): string {
	if (videos.length === 0) return "No videos in this lesson yet.";
	const blocks = videos.map((v) => {
		const notes = record.notes.filter((n) => n.messageId === v.messageId);
		if (notes.length === 0) return `"${v.title}": no notes.`;
		return `"${v.title}" (${notes.length} note${notes.length === 1 ? "" : "s"}):\n${notes.map((n) => `- at ${videoClock(n.seconds)}: ${n.text}`).join("\n")}`;
	});
	return blocks.join("\n\n");
}
