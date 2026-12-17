import { Type } from "typebox";
import type { Usage } from "@earendil-works/pi-ai";
import type { VideoResult, VideoToolInput } from "../../core/contracts.ts";
import type { PiEngine } from "../models.ts";
import { createYouTubeTools, formatClock, type FetchLike, type YouTubeVideoInfo } from "../tools/youtube.ts";
import { runSubmitAgent } from "./submit-agent.ts";

/**
 * The video finder (videos-in-lessons plan, owner 2026-12-14): a background
 * helper that searches YouTube, reads captions where YouTube allows it,
 * and submits ONE video plus the part of it that matters. It runs on the
 * researcher's model slot (no new model setting).
 *
 * The submit seam is the server-side check the plan calls for: the chosen
 * video must be one a search returned in this run (official data: it
 * exists, is embeddable, its length is known) and the cue must lie inside
 * it. A bad submission is returned to the finder to correct; a finder that
 * never submits becomes the "No good video found" result.
 */

const INSTRUCTIONS = `You find existing YouTube videos for a teacher inside a learning app. Given a topic
and a brief, find the ONE best English video and the part of it that matters, then submit it.

You see nothing of the lesson except the brief.

Process:
1. Search with youtube_search 2-4 times with different wording (the plain topic; the topic plus
   "explained" or "intuition"; a lecture-style query when depth is wanted).
2. Prefer clear explanations from established educational channels and university lectures,
   with good view counts for their age. Avoid clickbait, reaction videos, shorts and ads.
   Any length is fine, including full lectures: what matters is the part you mark.
3. For your top one or two candidates, read the captions with youtube_captions to confirm the
   video really covers the brief and to find exact times. Long videos come in parts: call again
   with "from" to read further. If captions are unavailable, use the chapters and description.
4. Choose where the relevant part starts (start, in seconds) and, when it ends before the video
   does, where it ends (end). Omit end when the relevant part runs to the end. Start a few
   seconds before the explanation begins. With no captions and no chapters, start at 0.
5. Submit with submit_video. Only submit a videoId from your youtube_search results; never
   invent one. If nothing fits the brief, submit not_found with a one-line reason instead.

Fields:
- why: one plain line for the learner's card, at most 120 characters, saying what the clip
  shows (e.g. "Animated walk-through of the chain rule with three worked examples").
- summary: 3-6 short lines for the teacher saying what the clip actually says or shows, in
  order, with times where you know them. Base it on the captions when you read them; otherwise
  on the title, chapters and description, and say so.`;

const submitInput = Type.Object({
	videoId: Type.Optional(Type.String({ description: "The chosen video's 11-character id, from youtube_search." })),
	start: Type.Optional(Type.Integer({ minimum: 0, description: "Where the relevant part starts, in seconds." })),
	end: Type.Optional(Type.Integer({ minimum: 1, description: "Where it ends, in seconds; omit when it runs to the end." })),
	why: Type.Optional(Type.String({ description: "One line for the learner's card (max 120 characters)." })),
	summary: Type.Optional(Type.String({ description: "3-6 lines for the teacher: what the clip says or shows." })),
	not_found: Type.Optional(Type.String({ description: "Instead of a video: why nothing suitable was found (one line)." })),
});

interface Submission {
	videoId?: string;
	start?: number;
	end?: number;
	why?: string;
	summary?: string;
	not_found?: string;
}

/** The submit seam's check (pure, exported for tests): null = accept. */
export function checkSubmission(value: Submission, seen: ReadonlyMap<string, YouTubeVideoInfo>): string | null {
	const notFound = value.not_found?.trim();
	if (notFound) return null;
	if (!value.videoId) return "Give videoId (from youtube_search), or not_found with a reason.";
	const video = seen.get(value.videoId);
	if (!video) return `videoId ${value.videoId} did not come from your youtube_search results. Submit one that did.`;
	if (!video.embeddable) return "That video cannot be embedded. Choose another.";
	const start = value.start ?? 0;
	if (start >= video.durationSeconds) return `start ${start}s is past the end of the video (${formatClock(video.durationSeconds)}).`;
	if (value.end !== undefined) {
		if (value.end <= start) return "end must be after start.";
		if (value.end > video.durationSeconds + 1) return `end ${value.end}s is past the end of the video (${formatClock(video.durationSeconds)}).`;
	}
	if (!value.why?.trim()) return "Give why: one line for the learner's card.";
	if (!value.summary?.trim()) return "Give summary: 3-6 lines for the teacher.";
	return null;
}

/** A checked submission → the stored result (pure, exported for tests). */
export function toVideoResult(topic: string, value: Submission, seen: ReadonlyMap<string, YouTubeVideoInfo>, captionsRead: ReadonlySet<string>): VideoResult {
	const notFound = value.not_found?.trim();
	const video = value.videoId ? seen.get(value.videoId) : undefined;
	if (notFound || !video) return failedVideo(topic, notFound || "no video was chosen");
	const start = value.start ?? 0;
	// An end at (or a second past) the video's end means "to the end".
	const end = value.end !== undefined && value.end < video.durationSeconds - 1 ? value.end : undefined;
	const why = value.why!.trim().replace(/\s+/g, " ");
	return {
		topic,
		videoId: video.videoId,
		title: video.title,
		channel: video.channel,
		durationSeconds: video.durationSeconds,
		start,
		...(end !== undefined ? { end } : {}),
		why: why.length > 140 ? `${why.slice(0, 139)}…` : why,
		summary: value.summary!.trim(),
		captions: captionsRead.has(video.videoId) ? "used" : "unavailable",
	};
}

export function failedVideo(topic: string, reason: string): VideoResult {
	return { topic, videoId: "", title: "", channel: "", durationSeconds: 0, start: 0, why: "", summary: "", captions: "unavailable", notes: reason };
}

export interface VideoFinderOptions {
	engine?: PiEngine;
	key: string;
	fetch?: FetchLike;
	abortSignal?: AbortSignal;
	chatId?: string;
	onUsage?: (usage: Usage) => void;
	onActivity?: (line: string) => void;
}

export async function runVideoFinder(input: VideoToolInput, opts: VideoFinderOptions): Promise<VideoResult> {
	const seen = new Map<string, YouTubeVideoInfo>();
	const captionsRead = new Set<string>();
	const tools = createYouTubeTools({ key: opts.key, fetch: opts.fetch, signal: opts.abortSignal, seen, captionsRead });
	const activity = (name: string, args: unknown) => {
		const a = args as { query?: unknown; videoId?: unknown } | undefined;
		if (name === "youtube_search" && typeof a?.query === "string") opts.onActivity?.(`searching YouTube: "${a.query.slice(0, 80)}"`);
		else if (name === "youtube_captions") {
			const title = typeof a?.videoId === "string" ? seen.get(a.videoId)?.title : undefined;
			opts.onActivity?.(title ? `reading captions: ${title.slice(0, 80)}` : "reading captions");
		}
	};
	const wrapped = Object.fromEntries(
		Object.entries(tools).map(([name, tool]) => [
			name,
			{ ...tool, execute: ((...args: Parameters<typeof tool.execute>) => { activity(name, args[1]); return tool.execute(...args); }) as typeof tool.execute },
		]),
	);
	const value = await runSubmitAgent<Submission>({
		role: "researcher",
		toolName: "submit_video",
		toolDescription: "Submit the chosen video and the part to watch (or not_found). Ends your work.",
		parameters: submitInput,
		fill: (raw) => raw as Submission,
		validate: (v) => checkSubmission(v, seen),
		systemPrompt: INSTRUCTIONS,
		prompt: `Topic: ${input.topic}\n\nBrief: ${input.brief}\n\nFind the video and submit it.`,
		engine: opts.engine,
		signal: opts.abortSignal,
		chatId: opts.chatId,
		extraTools: wrapped,
		maxTurns: 24,
		onStep: (usage) => opts.onUsage?.(usage),
		neverSubmitted: "the video finder stopped without choosing a video",
	});
	return toVideoResult(input.topic, value, seen, captionsRead);
}
