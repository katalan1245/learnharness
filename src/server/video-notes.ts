/**
 * Video notes' API (night plan D2), silent like the artifact-ui route: no
 * wake, no agent, no tokens — only the notes file moves.
 *
 *   GET  /api/chats/<id>/video-notes            → { notes }
 *   POST /api/chats/<id>/video-notes { change } → { notes } (store/video-notes.ts)
 */
import { chatStore } from "../store/chats.ts";
import { applyVideoNoteChange, formatVideoNotes, readVideoNotes } from "../store/video-notes.ts";
import type { VideoNotesSource } from "../agent/tools/video-notes.ts";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** The lesson's found videos, in order: their steer message ids and titles. */
export function lessonVideos(messages: readonly unknown[]): { messageId: string; title: string }[] {
	const out: { messageId: string; title: string }[] = [];
	for (const m of messages as { id?: unknown; role?: unknown; customType?: unknown; details?: unknown }[]) {
		if (m?.role !== "custom" || m.customType !== "subagent-steer" || typeof m.id !== "string") continue;
		const details = m.details as { kind?: unknown; result?: { videoId?: unknown; title?: unknown } } | undefined;
		if (details?.kind !== "video" || typeof details.result?.videoId !== "string" || !details.result.videoId) continue;
		out.push({ messageId: m.id, title: typeof details.result.title === "string" ? details.result.title : "Video" });
	}
	return out;
}

export interface VideoNoteOptions { dataRoot?: string }

export async function handleVideoNotes(chatId: string, request: Request, options: VideoNoteOptions = {}): Promise<Response> {
	const chat = chatStore.getChat(chatId);
	if (!chat) return json({ error: "Unknown chat" }, 404);
	if (request.method === "GET") return json({ notes: readVideoNotes(chatId, options.dataRoot).notes });
	const body = (await request.json().catch(() => null)) as { change?: unknown } | null;
	const videos = new Set(lessonVideos(chat.messages).map((v) => v.messageId));
	const result = applyVideoNoteChange(chatId, body?.change, (id) => videos.has(id), options.dataRoot);
	return "error" in result ? json(result, 400) : json({ notes: result.notes });
}

/** The `video_notes` tool's source for one lesson. */
export function videoNotesFor(chatId: string, options: VideoNoteOptions = {}): VideoNotesSource {
	return {
		notes: () => formatVideoNotes(lessonVideos(chatStore.getChat(chatId)?.messages ?? []), readVideoNotes(chatId, options.dataRoot)),
	};
}

/** Whether the lesson has a video (the tool joins only then). */
export function lessonHasVideo(chatId: string): boolean {
	return lessonVideos(chatStore.getChat(chatId)?.messages ?? []).length > 0;
}
