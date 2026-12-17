import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { serverExecute } from "../tool-execute.ts";

/**
 * YouTube for the video finder (videos-in-lessons plan, owner 2026-12-14).
 *
 *  - Search and video details come from the official YouTube Data API v3
 *    (key: YOUTUBE_API_KEY, injected — the agent layer never reads the key
 *    store). search.list costs 100 quota units, videos.list 1.
 *  - Captions come from an UNOFFICIAL route (owner decision: try it, fall
 *    back): the watch page's caption-track list → the timed-text track.
 *    YouTube often blocks this from cloud servers; every failure is a plain
 *    "unavailable" answer, never an exception into the loop.
 *
 * Pure parsers are exported for tests; network calls take an injectable
 * fetch so tests stay offline.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const API = "https://www.googleapis.com/youtube/v3";
const TIMEOUT_MS = 20_000;
const MAX_PAGE_BYTES = 6 * 1024 * 1024;
const MAX_CAPTION_BYTES = 4 * 1024 * 1024;
/** One captions answer stays small enough for a cheap model's context. */
export const CAPTION_WINDOW_CHARS = 24_000;
const SEARCH_RESULTS = 10;

/** One video as the finder (and the card) sees it. */
export interface YouTubeVideoInfo {
	videoId: string;
	title: string;
	channel: string;
	durationSeconds: number;
	views: number | null;
	/** The API's own flag: the uploader published caption tracks. */
	captions: boolean;
	embeddable: boolean;
	/** "none" for normal videos; "live"/"upcoming" are never shown. */
	live: string;
	description: string;
	publishedAt: string | null;
}

/** ISO-8601 duration (PT1H2M3S, P1DT2H) → seconds; null when unreadable. */
export function parseIsoDuration(value: string): number | null {
	const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
	if (!match || value.trim() === "P" || value.trim() === "PT") return null;
	const [, d, h, m, s] = match;
	return (Number(d ?? 0) * 24 + Number(h ?? 0)) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
}

/** Seconds → "m:ss" or "h:mm:ss". */
export function formatClock(seconds: number): string {
	const total = Math.max(0, Math.floor(seconds));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const ss = String(s).padStart(2, "0");
	return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** "1:02:03" / "12:34" / "0:05" → seconds; null when not a clock. */
export function parseClock(value: string): number | null {
	const match = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(value.trim());
	if (!match) return null;
	const [, h, m, s] = match;
	if (Number(s) > 59 || (h !== undefined && Number(m) > 59)) return null;
	return Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s);
}

/** Chapter lines in a description ("0:00 Intro", "12:30 - The proof"). */
export function chaptersFromDescription(description: string): { start: number; title: string }[] {
	const chapters: { start: number; title: string }[] = [];
	for (const line of description.split(/\r?\n/)) {
		const match = /^\s*[([]?((?:\d{1,2}:)?\d{1,2}:\d{2})[)\]]?\s*[-–—:|.]?\s*(.+?)\s*$/.exec(line);
		if (!match) continue;
		const start = parseClock(match[1]!);
		if (start === null || !match[2]) continue;
		chapters.push({ start, title: match[2] });
	}
	// A real chapter list starts at 0:00 and runs forward.
	if (chapters.length < 2 || chapters[0]!.start !== 0) return [];
	for (let i = 1; i < chapters.length; i++) if (chapters[i]!.start <= chapters[i - 1]!.start) return [];
	return chapters;
}

/** The API's error body → one plain sentence (quota and key problems named). */
export function describeApiError(status: number, body: unknown): string {
	const error = (body as { error?: { message?: unknown; errors?: { reason?: unknown }[] } } | null)?.error;
	const reasons = (error?.errors ?? []).map((e) => e?.reason).filter((r): r is string => typeof r === "string");
	if (reasons.some((r) => r === "quotaExceeded" || r === "dailyLimitExceeded")) return "YouTube's daily limit is used up. It resets at midnight Pacific time.";
	if (reasons.some((r) => r === "keyInvalid" || r === "keyExpired") || (status === 400 && /API key/i.test(String(error?.message ?? ""))))
		return "The YouTube key was rejected. Check it in Settings → Providers.";
	if (reasons.includes("accessNotConfigured") || reasons.includes("SERVICE_DISABLED"))
		return "The YouTube Data API v3 is not enabled for this key's Google Cloud project.";
	if (status === 403) return "YouTube refused the request (403). Check the key's restrictions in Google Cloud.";
	return `YouTube returned HTTP ${status}.`;
}

async function readCapped(res: Response, max: number): Promise<string> {
	const reader = res.body?.getReader();
	if (!reader) return "";
	const decoder = new TextDecoder();
	let size = 0;
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel().catch(() => {});
			throw new Error("response too large");
		}
		text += decoder.decode(value, { stream: true });
	}
	return text + decoder.decode();
}

function withTimeout(signal: AbortSignal | undefined): AbortSignal {
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function apiGet(fetchImpl: FetchLike, path: string, params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
	const url = `${API}/${path}?${new URLSearchParams(params).toString()}`;
	const res = await fetchImpl(url, { headers: { Accept: "application/json" }, signal: withTimeout(signal) });
	const text = await readCapped(res, MAX_PAGE_BYTES);
	let body: unknown = null;
	try {
		body = JSON.parse(text);
	} catch {
		// non-JSON answers are reported by status only
	}
	if (!res.ok) throw new Error(describeApiError(res.status, body));
	if (body === null || typeof body !== "object") throw new Error("YouTube returned an unreadable answer.");
	return body;
}

/** videos.list items → YouTubeVideoInfo (unreadable items are skipped). */
export function parseVideoItems(body: unknown): YouTubeVideoInfo[] {
	const items = (body as { items?: unknown[] } | null)?.items;
	if (!Array.isArray(items)) return [];
	const out: YouTubeVideoInfo[] = [];
	for (const raw of items) {
		const item = raw as {
			id?: unknown;
			snippet?: { title?: unknown; channelTitle?: unknown; description?: unknown; publishedAt?: unknown; liveBroadcastContent?: unknown };
			contentDetails?: { duration?: unknown; caption?: unknown };
			statistics?: { viewCount?: unknown };
			status?: { embeddable?: unknown };
		};
		if (typeof item.id !== "string" || typeof item.snippet?.title !== "string") continue;
		const duration = typeof item.contentDetails?.duration === "string" ? parseIsoDuration(item.contentDetails.duration) : null;
		const views = Number(item.statistics?.viewCount);
		out.push({
			videoId: item.id,
			title: item.snippet.title,
			channel: typeof item.snippet.channelTitle === "string" ? item.snippet.channelTitle : "",
			durationSeconds: duration ?? 0,
			views: Number.isFinite(views) ? views : null,
			captions: item.contentDetails?.caption === "true",
			embeddable: item.status?.embeddable === true,
			live: typeof item.snippet.liveBroadcastContent === "string" ? item.snippet.liveBroadcastContent : "none",
			description: typeof item.snippet.description === "string" ? item.snippet.description : "",
			publishedAt: typeof item.snippet.publishedAt === "string" ? item.snippet.publishedAt : null,
		});
	}
	return out;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export function isVideoId(value: string): boolean {
	return VIDEO_ID.test(value);
}

/** Details for up to 50 ids, in the order given (unknown ids are dropped). */
export async function youtubeVideos(key: string, ids: string[], fetchImpl: FetchLike = fetch, signal?: AbortSignal): Promise<YouTubeVideoInfo[]> {
	const wanted = ids.filter(isVideoId).slice(0, 50);
	if (wanted.length === 0) return [];
	const body = await apiGet(fetchImpl, "videos", { part: "snippet,contentDetails,statistics,status", id: wanted.join(","), key }, signal);
	const byId = new Map(parseVideoItems(body).map((v) => [v.videoId, v]));
	return wanted.map((id) => byId.get(id)).filter((v): v is YouTubeVideoInfo => v !== undefined);
}

/** English, embeddable video search, then details for the hits. */
export async function youtubeSearch(key: string, query: string, fetchImpl: FetchLike = fetch, signal?: AbortSignal): Promise<YouTubeVideoInfo[]> {
	const body = await apiGet(
		fetchImpl,
		"search",
		{
			part: "snippet",
			type: "video",
			q: query,
			maxResults: String(SEARCH_RESULTS),
			relevanceLanguage: "en",
			videoEmbeddable: "true",
			safeSearch: "moderate",
			key,
		},
		signal,
	);
	const items = (body as { items?: { id?: { videoId?: unknown } }[] }).items ?? [];
	const ids = items.map((i) => i?.id?.videoId).filter((id): id is string => typeof id === "string");
	const videos = await youtubeVideos(key, ids, fetchImpl, signal);
	return videos.filter((v) => v.embeddable && v.live === "none" && v.durationSeconds > 0);
}

/** The finder's view of search hits: one compact block per video. */
export function formatSearchResults(videos: YouTubeVideoInfo[]): string {
	if (videos.length === 0) return "No embeddable videos found for this query. Try other wording.";
	return videos
		.map((v, i) => {
			const chapters = chaptersFromDescription(v.description);
			const lines = [
				`${i + 1}. videoId ${v.videoId} — "${v.title}"`,
				`   channel: ${v.channel || "?"} · length ${formatClock(v.durationSeconds)} · ${v.views === null ? "views unknown" : `${v.views.toLocaleString("en-US")} views`}` +
					` · captions: ${v.captions ? "yes" : "auto only or none"}${v.publishedAt ? ` · published ${v.publishedAt.slice(0, 10)}` : ""}`,
			];
			if (chapters.length > 0)
				lines.push(`   chapters: ${chapters.slice(0, 25).map((c) => `${formatClock(c.start)} ${c.title}`).join(" | ")}${chapters.length > 25 ? " | …" : ""}`);
			const about = v.description.replace(/\s+/g, " ").trim().slice(0, 300);
			if (about) lines.push(`   about: ${about}${v.description.length > 300 ? "…" : ""}`);
			return lines.join("\n");
		})
		.join("\n");
}

// ─── captions (unofficial route) ─────────────────────────────────────────────

export interface CaptionTrack {
	baseUrl: string;
	languageCode: string;
	/** "asr" = automatic captions. */
	kind?: string;
}

/** Return the JSON value (object or array) that starts at `start` (a `{` or `[`). */
function scanJson(text: string, start: number): string | null {
	const open = text[start];
	if (open !== "{" && open !== "[") return null;
	let depth = 0;
	let inString = false;
	for (let i = start; i < text.length; i++) {
		const c = text[i];
		if (inString) {
			if (c === "\\") i++;
			else if (c === '"') inString = false;
			continue;
		}
		if (c === '"') inString = true;
		else if (c === "{" || c === "[") depth++;
		else if (c === "}" || c === "]") {
			depth--;
			if (depth === 0) return text.slice(start, i + 1);
		}
	}
	return null;
}

/** The caption-track list embedded in a watch page (empty when none). */
export function extractCaptionTracks(html: string): CaptionTrack[] {
	const marker = html.indexOf('"captionTracks":');
	if (marker < 0) return [];
	const json = scanJson(html, marker + '"captionTracks":'.length);
	if (!json) return [];
	try {
		const tracks = JSON.parse(json) as { baseUrl?: unknown; languageCode?: unknown; kind?: unknown }[];
		return tracks
			.filter((t) => typeof t?.baseUrl === "string" && typeof t.languageCode === "string")
			.map((t) => ({ baseUrl: t.baseUrl as string, languageCode: t.languageCode as string, ...(typeof t.kind === "string" ? { kind: t.kind } : {}) }));
	} catch {
		return [];
	}
}

/** English, uploader captions before automatic ones; null when no English. */
export function pickCaptionTrack(tracks: CaptionTrack[]): CaptionTrack | null {
	const english = tracks.filter((t) => t.languageCode === "en" || t.languageCode.startsWith("en-"));
	return english.find((t) => t.kind !== "asr") ?? english[0] ?? null;
}

/** Only YouTube's own timed-text endpoint is ever fetched. */
export function isTimedTextUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" && (parsed.hostname === "www.youtube.com" || parsed.hostname === "youtube.com") && parsed.pathname === "/api/timedtext";
	} catch {
		return false;
	}
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
		if (name[0] === "#") {
			const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
		}
		return ENTITIES[name.toLowerCase()] ?? whole;
	});
}

export interface CaptionLine {
	start: number;
	text: string;
}

/** Timed text in any of YouTube's formats (json3, srv3 <p t>, srv1 <text start>). */
export function parseTimedText(body: string): CaptionLine[] {
	const trimmed = body.trim();
	const lines: CaptionLine[] = [];
	if (trimmed.startsWith("{")) {
		try {
			const events = (JSON.parse(trimmed) as { events?: { tStartMs?: unknown; segs?: { utf8?: unknown }[] }[] }).events ?? [];
			for (const e of events) {
				const text = (e.segs ?? []).map((s) => (typeof s?.utf8 === "string" ? s.utf8 : "")).join("").replace(/\s+/g, " ").trim();
				if (text && typeof e.tStartMs === "number") lines.push({ start: e.tStartMs / 1000, text });
			}
		} catch {
			return [];
		}
		return lines;
	}
	const clean = (raw: string) => decodeEntities(decodeEntities(raw.replace(/<[^>]+>/g, ""))).replace(/\s+/g, " ").trim();
	for (const m of trimmed.matchAll(/<text\b[^>]*\bstart="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g)) {
		const text = clean(m[2]!);
		if (text) lines.push({ start: Number(m[1]), text });
	}
	if (lines.length > 0) return lines;
	for (const m of trimmed.matchAll(/<p\b[^>]*\bt="(\d+)"[^>]*>([\s\S]*?)<\/p>/g)) {
		const text = clean(m[2]!);
		if (text) lines.push({ start: Number(m[1]) / 1000, text });
	}
	return lines;
}

/** Captions → "[m:ss] text" paragraphs of ~30 s, from `from` seconds, capped. */
export function formatTranscript(lines: CaptionLine[], from = 0, maxChars = CAPTION_WINDOW_CHARS): string {
	const out: string[] = [];
	let used = 0;
	let block: { start: number; parts: string[] } | null = null;
	const flush = (): boolean => {
		if (!block) return true;
		const line = `[${formatClock(block.start)}] ${block.parts.join(" ")}`;
		block = null;
		if (used + line.length > maxChars) return false;
		out.push(line);
		used += line.length + 1;
		return true;
	};
	for (const line of lines) {
		if (line.start < from) continue;
		if (block && line.start - block.start >= 30 && !flush()) {
			const next = formatClock(line.start);
			return `${out.join("\n")}\n[Transcript cut here at about ${next}. Call youtube_captions again with from=${Math.floor(line.start)} to read on.]`;
		}
		if (!block) block = { start: line.start, parts: [] };
		block.parts.push(line.text);
	}
	if (!flush()) return `${out.join("\n")}\n[Transcript cut here near the end of the video.]`;
	return out.join("\n");
}

export type CaptionsOutcome = { ok: true; lines: CaptionLine[]; automatic: boolean } | { ok: false; reason: string };

const BROWSER_HEADERS = {
	"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
	"Accept-Language": "en-US,en;q=0.9",
	// EU consent interstitial: without it the page carries no player data.
	Cookie: "CONSENT=YES+1",
};

/** Try the unofficial captions route. Never throws. */
export async function fetchCaptions(videoId: string, fetchImpl: FetchLike = fetch, signal?: AbortSignal): Promise<CaptionsOutcome> {
	if (!isVideoId(videoId)) return { ok: false, reason: "not a YouTube video id" };
	try {
		const page = await fetchImpl(`https://www.youtube.com/watch?v=${videoId}&hl=en`, { headers: BROWSER_HEADERS, signal: withTimeout(signal) });
		if (!page.ok) return { ok: false, reason: `YouTube answered HTTP ${page.status} for the watch page` };
		const html = await readCapped(page, MAX_PAGE_BYTES);
		const tracks = extractCaptionTracks(html);
		if (tracks.length === 0)
			return { ok: false, reason: /captcha|unusual traffic|confirm you.re not a bot/i.test(html) ? "YouTube is blocking caption requests from this server" : "the video has no caption tracks this route can see" };
		const track = pickCaptionTrack(tracks);
		if (!track) return { ok: false, reason: "the video has no English captions" };
		if (!isTimedTextUrl(track.baseUrl)) return { ok: false, reason: "unexpected caption address" };
		const json3 = new URL(track.baseUrl);
		json3.searchParams.set("fmt", "json3");
		for (const url of [json3.toString(), track.baseUrl]) {
			const res = await fetchImpl(url, { headers: BROWSER_HEADERS, signal: withTimeout(signal) });
			if (!res.ok) continue;
			const lines = parseTimedText(await readCapped(res, MAX_CAPTION_BYTES));
			if (lines.length > 0) return { ok: true, lines, automatic: track.kind === "asr" };
		}
		return { ok: false, reason: "YouTube returned no caption text (it often blocks servers)" };
	} catch (error) {
		if (signal?.aborted) throw error;
		return { ok: false, reason: error instanceof Error ? error.message : String(error) };
	}
}

// ─── the finder's tools ─────────────────────────────────────────────────────

const searchInput = Type.Object({
	query: Type.String({ minLength: 1, description: "What to search YouTube for, in English, as a viewer would type it." }),
});
const captionsInput = Type.Object({
	videoId: Type.String({ description: "The 11-character videoId from a youtube_search result." }),
	from: Type.Optional(Type.Integer({ minimum: 0, description: "Start reading at this second (for long videos; default 0)." })),
});

export interface YouTubeToolContext {
	key: string;
	fetch?: FetchLike;
	signal?: AbortSignal;
	/** Every video a search returned, by id: the only videos the finder may submit. */
	seen: Map<string, YouTubeVideoInfo>;
	/** Ids whose captions were read successfully. */
	captionsRead: Set<string>;
}

export function createYouTubeTools(ctx: YouTubeToolContext): Record<string, AgentTool<any>> {
	const fetchImpl = ctx.fetch ?? fetch;
	return {
		youtube_search: {
			name: "youtube_search",
			label: "youtube_search",
			description:
				"Search YouTube (English, embeddable videos only). Returns up to 10 videos with videoId, title, channel, length, views, " +
				"whether captions exist, chapters from the description, and the start of the description. One query per call.",
			parameters: searchInput,
			execute: serverExecute("youtube_search", searchInput, async ({ query }): Promise<string> => {
				try {
					const videos = await youtubeSearch(ctx.key, query, fetchImpl, ctx.signal);
					for (const v of videos) ctx.seen.set(v.videoId, v);
					return formatSearchResults(videos);
				} catch (error) {
					if (ctx.signal?.aborted) throw error;
					return `youtube_search failed: ${error instanceof Error ? error.message : String(error)}`;
				}
			}),
		},
		youtube_captions: {
			name: "youtube_captions",
			label: "youtube_captions",
			description:
				"Read a video's English captions as timestamped lines ([m:ss] text), about 30 seconds per line. Long videos are cut; " +
				"call again with `from` (seconds) to read further. Often unavailable from servers: then use the chapters and description.",
			parameters: captionsInput,
			execute: serverExecute("youtube_captions", captionsInput, async ({ videoId, from }): Promise<string> => {
				if (!ctx.seen.has(videoId)) return "Unknown videoId: only read captions of videos from youtube_search results.";
				const outcome = await fetchCaptions(videoId, fetchImpl, ctx.signal);
				if (!outcome.ok) return `Captions unavailable: ${outcome.reason}. Use the chapters and description instead.`;
				ctx.captionsRead.add(videoId);
				const header = outcome.automatic ? "(automatic captions — expect transcription errors)\n" : "";
				return header + formatTranscript(outcome.lines, from ?? 0);
			}),
		},
	};
}
