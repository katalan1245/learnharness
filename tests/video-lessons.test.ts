import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	chaptersFromDescription,
	createYouTubeTools,
	describeApiError,
	extractCaptionTracks,
	fetchCaptions,
	formatClock,
	formatTranscript,
	isTimedTextUrl,
	parseIsoDuration,
	parseTimedText,
	parseVideoItems,
	pickCaptionTrack,
	youtubeSearch,
	type FetchLike,
	type YouTubeVideoInfo,
} from "../src/agent/tools/youtube.ts";
import { checkSubmission, failedVideo, toVideoResult } from "../src/agent/subagents/video-finder.ts";
import { jobTools } from "../src/agent/tools/jobs.ts";
import {
	buildAbortSteer,
	buildSubagentSteer,
	isSubagentFailure,
	setSteerUiWatched,
	videoClipLabel,
	videoWatchedMessage,
	type VideoResult,
} from "../src/core/contracts.ts";
import { TOGGLEABLE_TOOLS } from "../src/core/pending.ts";
import { AUTH_KEYS, validateKeyShape } from "../src/core/auth-keys.ts";
import { videoEmbedUrl, videoWatchUrl } from "../components/artifacts/video-card.tsx";

const video = (over: Partial<YouTubeVideoInfo> = {}): YouTubeVideoInfo => ({
	videoId: "r6sGWTCMz2k",
	title: "But what is a Fourier series?",
	channel: "3Blue1Brown",
	durationSeconds: 1471,
	views: 1000,
	captions: true,
	embeddable: true,
	live: "none",
	description: "",
	publishedAt: null,
	...over,
});

const result: VideoResult = {
	topic: "Fourier series",
	videoId: "r6sGWTCMz2k",
	title: "But what is a Fourier series?",
	channel: "3Blue1Brown",
	durationSeconds: 1471,
	start: 263,
	end: 562,
	why: "Rotating vectors drawing shapes",
	summary: "Arrows spin and add up.",
	captions: "used",
};

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("YouTube parsing", () => {
	it("reads ISO durations and clocks", () => {
		assert.equal(parseIsoDuration("PT24M31S"), 1471);
		assert.equal(parseIsoDuration("PT1H2M3S"), 3723);
		assert.equal(parseIsoDuration("P1DT1S"), 86401);
		assert.equal(parseIsoDuration("PT"), null);
		assert.equal(parseIsoDuration("nonsense"), null);
		assert.equal(formatClock(263), "4:23");
		assert.equal(formatClock(3723), "1:02:03");
	});
	it("finds a real chapter list and ignores stray timestamps", () => {
		const chapters = chaptersFromDescription("Intro text\n0:00 Intro\n4:23 - Drawing with circles\n12:05 The heat equation");
		assert.deepEqual(chapters.map((c) => c.start), [0, 263, 725]);
		assert.equal(chapters[1]!.title, "Drawing with circles");
		assert.deepEqual(chaptersFromDescription("See 4:23 for the good part"), []);
		assert.deepEqual(chaptersFromDescription("1:00 a\n2:00 b"), [], "a chapter list starts at 0:00");
	});
	it("names quota and key errors plainly", () => {
		assert.match(describeApiError(403, { error: { errors: [{ reason: "quotaExceeded" }] } }), /daily limit/);
		assert.match(describeApiError(400, { error: { message: "API key not valid. Please pass a valid API key." } }), /key was rejected/);
		assert.match(describeApiError(500, null), /HTTP 500/);
	});
	it("parses video details", () => {
		const [v] = parseVideoItems({
			items: [{
				id: "r6sGWTCMz2k",
				snippet: { title: "T", channelTitle: "C", description: "D", liveBroadcastContent: "none" },
				contentDetails: { duration: "PT24M31S", caption: "true" },
				statistics: { viewCount: "123" },
				status: { embeddable: true },
			}],
		});
		assert.deepEqual([v!.durationSeconds, v!.captions, v!.embeddable, v!.views], [1471, true, true, 123]);
	});
	it("searches English embeddable videos and drops live and unembeddable ones", async () => {
		const calls: string[] = [];
		const fetchImpl: FetchLike = async (url) => {
			calls.push(url);
			if (url.includes("/search?")) return json({ items: [{ id: { videoId: "aaaaaaaaaaa" } }, { id: { videoId: "bbbbbbbbbbb" } }, { id: { videoId: "ccccccccccc" } }] });
			const item = (id: string, embeddable: boolean, live = "none") => ({ id, snippet: { title: id, channelTitle: "x", liveBroadcastContent: live }, contentDetails: { duration: "PT5M" }, status: { embeddable } });
			return json({ items: [item("aaaaaaaaaaa", true), item("bbbbbbbbbbb", false), item("ccccccccccc", true, "live")] });
		};
		const found = await youtubeSearch("KEY", "fourier", fetchImpl);
		assert.deepEqual(found.map((v) => v.videoId), ["aaaaaaaaaaa"]);
		const search = new URL(calls[0]!);
		assert.equal(search.searchParams.get("relevanceLanguage"), "en");
		assert.equal(search.searchParams.get("videoEmbeddable"), "true");
		assert.equal(search.searchParams.get("type"), "video");
	});
});

describe("captions (unofficial route)", () => {
	const page = (tracks: unknown) => `<script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":${JSON.stringify(tracks)}}}};</script>`;
	it("reads the track list and prefers uploaded English over automatic", () => {
		const tracks = extractCaptionTracks(page([
			{ baseUrl: "https://www.youtube.com/api/timedtext?v=x&lang=en&kind=asr", languageCode: "en", kind: "asr" },
			{ baseUrl: "https://www.youtube.com/api/timedtext?v=x&lang=en", languageCode: "en" },
			{ baseUrl: "https://www.youtube.com/api/timedtext?v=x&lang=de", languageCode: "de" },
		]));
		assert.equal(tracks.length, 3);
		assert.equal(pickCaptionTrack(tracks)?.kind, undefined);
		assert.equal(pickCaptionTrack([tracks[2]!]), null);
	});
	it("only ever fetches YouTube's timed-text endpoint", () => {
		assert.equal(isTimedTextUrl("https://www.youtube.com/api/timedtext?v=x"), true);
		assert.equal(isTimedTextUrl("https://evil.example/api/timedtext"), false);
		assert.equal(isTimedTextUrl("http://www.youtube.com/api/timedtext"), false);
	});
	it("parses json3, srv3 and srv1 timed text", () => {
		assert.deepEqual(parseTimedText(JSON.stringify({ events: [{ tStartMs: 1500, segs: [{ utf8: "hello " }, { utf8: "world" }] }] })), [{ start: 1.5, text: "hello world" }]);
		assert.deepEqual(parseTimedText('<timedtext><body><p t="2000" d="1000">it&#39;s <s>here</s></p></body></timedtext>'), [{ start: 2, text: "it's here" }]);
		assert.deepEqual(parseTimedText('<transcript><text start="3.2" dur="1">a &amp;amp; b</text></transcript>'), [{ start: 3.2, text: "a & b" }]);
	});
	it("groups lines into ~30 s paragraphs and cuts long transcripts with a way to read on", () => {
		const lines = Array.from({ length: 200 }, (_, i) => ({ start: i * 10, text: `line ${i} `.repeat(5) }));
		const text = formatTranscript(lines, 0, 2000);
		assert.match(text, /^\[0:00\] line 0/);
		assert.match(text, /Call youtube_captions again with from=\d+/);
		assert.match(formatTranscript(lines, 600, 2000), /^\[10:00\]/);
	});
	it("reports a blocked page as unavailable instead of throwing", async () => {
		const blocked: FetchLike = async () => new Response("<html>Sign in to confirm you're not a bot</html>", { status: 200 });
		const outcome = await fetchCaptions("r6sGWTCMz2k", blocked);
		assert.deepEqual(outcome, { ok: false, reason: "YouTube is blocking caption requests from this server" });
		const down: FetchLike = async () => { throw new Error("socket hang up"); };
		assert.equal((await fetchCaptions("r6sGWTCMz2k", down)).ok, false);
	});
	it("reads captions end to end through the track list", async () => {
		const fetchImpl: FetchLike = async (url) => {
			if (url.includes("/watch?")) return new Response(page([{ baseUrl: "https://www.youtube.com/api/timedtext?v=r6sGWTCMz2k&lang=en", languageCode: "en" }]));
			assert.match(url, /fmt=json3/);
			return json({ events: [{ tStartMs: 0, segs: [{ utf8: "Hi" }] }] });
		};
		assert.deepEqual(await fetchCaptions("r6sGWTCMz2k", fetchImpl), { ok: true, lines: [{ start: 0, text: "Hi" }], automatic: false });
	});
	it("the captions tool refuses videos no search returned", async () => {
		const tools = createYouTubeTools({ key: "K", fetch: async () => { throw new Error("no network"); }, seen: new Map(), captionsRead: new Set() });
		const out = await tools.youtube_captions!.execute("t", { videoId: "r6sGWTCMz2k" });
		assert.match(JSON.stringify(out.content), /Unknown videoId/);
	});
});

describe("the finder's submission check", () => {
	const seen = new Map([["r6sGWTCMz2k", video()]]);
	it("accepts a good clip and a not-found answer", () => {
		assert.equal(checkSubmission({ videoId: "r6sGWTCMz2k", start: 263, end: 562, why: "w", summary: "s" }, seen), null);
		assert.equal(checkSubmission({ not_found: "nothing in English" }, seen), null);
	});
	it("rejects invented ids, cues outside the video and missing fields", () => {
		assert.match(checkSubmission({ videoId: "zzzzzzzzzzz", why: "w", summary: "s" }, seen)!, /did not come from/);
		assert.match(checkSubmission({ videoId: "r6sGWTCMz2k", start: 5000, why: "w", summary: "s" }, seen)!, /past the end/);
		assert.match(checkSubmission({ videoId: "r6sGWTCMz2k", start: 300, end: 200, why: "w", summary: "s" }, seen)!, /after start/);
		assert.match(checkSubmission({ videoId: "r6sGWTCMz2k", summary: "s" }, seen)!, /why/);
		assert.match(checkSubmission({}, seen)!, /videoId/);
	});
	it("builds the stored result: official title, captions flag, an end at the video's end means to the end", () => {
		const r = toVideoResult("Fourier", { videoId: "r6sGWTCMz2k", start: 263, end: 1471, why: " w ", summary: "s" }, seen, new Set(["r6sGWTCMz2k"]));
		assert.equal(r.title, "But what is a Fourier series?");
		assert.equal(r.end, undefined);
		assert.equal(r.captions, "used");
		assert.equal(r.why, "w");
		assert.equal(toVideoResult("Fourier", { not_found: "none" }, seen, new Set()).videoId, "");
	});
});

describe("video contracts", () => {
	it("labels the clip and writes the Watched it message", () => {
		assert.equal(videoClipLabel(result), "Clip 4:23–9:22");
		assert.equal(videoClipLabel({ start: 263 }), "From 4:23");
		assert.equal(videoClipLabel({ start: 0 }), "Whole video");
		assert.equal(videoWatchedMessage(result), 'I watched the clip "But what is a Fourier series?" (4:23–9:22).');
		assert.equal(videoWatchedMessage({ ...result, end: undefined }), 'I watched the clip "But what is a Fourier series?" (from 4:23).');
		assert.equal(videoWatchedMessage({ ...result, start: 0, end: undefined }), 'I watched the video "But what is a Fourier series?".');
	});
	it("tells the teacher what the clip covers and how to continue; failures and aborts say so", () => {
		const job = { id: "job_1", kind: "video" as const, toolCallId: "call_1" };
		const steer = buildSubagentSteer(job, result);
		assert.match(String(steer.content), /cued to: Clip 4:23–9:22/);
		assert.match(String(steer.content), /from its captions:\nArrows spin and add up\./);
		assert.match(String(steer.content), /Watched it/);
		assert.match(String(buildSubagentSteer(job, { ...result, captions: "unavailable" }).content), /captions were unavailable/);
		const failed = failedVideo("Fourier", "YouTube's daily limit is used up.");
		assert.equal(isSubagentFailure("video", failed), true);
		assert.match(String(buildSubagentSteer(job, failed).content), /No video was found for "Fourier": YouTube's daily limit/);
		assert.match(String(buildAbortSteer(job).content), /video search was aborted/);
	});
	it("remembers Watched on video steers only", () => {
		const msgs = [{ id: "s1", role: "custom", customType: "subagent-steer", content: "", display: true, details: { kind: "video", jobId: "j", toolCallId: "c", result }, timestamp: 0 }] as never[];
		const next = setSteerUiWatched(msgs, "s1") as unknown as { details: { ui: { watched: boolean } } }[];
		assert.equal(next[0]!.details.ui.watched, true);
		const demo = [{ ...(msgs[0] as unknown as object), details: { kind: "demo" } }] as never[];
		assert.deepEqual(setSteerUiWatched(demo, "s1"), demo);
	});
	it("embeds the privacy-enhanced player cued to the clip and links YouTube at the same moment", () => {
		const url = new URL(videoEmbedUrl(result));
		assert.equal(url.origin, "https://www.youtube-nocookie.com");
		assert.equal(url.pathname, "/embed/r6sGWTCMz2k");
		assert.deepEqual([url.searchParams.get("start"), url.searchParams.get("end"), url.searchParams.get("playsinline")], ["263", "562", "1"]);
		assert.equal(new URL(videoEmbedUrl({ ...result, end: undefined })).searchParams.has("end"), false);
		assert.equal(videoWatchUrl(result), "https://www.youtube.com/watch?v=r6sGWTCMz2k&t=263s");
	});
});

describe("video tool availability and settings", () => {
	const ctx = (videoAvailable?: () => boolean) => ({
		chatId: "c",
		jobStore: { findJobByToolCallId: () => undefined, createJob: () => { throw new Error("unused"); } } as never,
		spawn: () => {},
		videoAvailable,
	});
	it("is offered only while a YouTube key is set", () => {
		assert.equal("video" in jobTools(ctx()), false);
		assert.equal("video" in jobTools(ctx(() => false)), false);
		assert.equal("video" in jobTools(ctx(() => true)), true);
	});
	it("is a user toggle and the key is in the catalog with a shape check", () => {
		assert.ok((TOGGLEABLE_TOOLS as readonly string[]).includes("video"));
		assert.ok(AUTH_KEYS.some((k) => k.id === "YOUTUBE_API_KEY"));
		assert.deepEqual(validateKeyShape("YOUTUBE_API_KEY", "AIzaSyA1234567890abcdefghijklmnopqrstu"), { ok: true });
		assert.equal(validateKeyShape("YOUTUBE_API_KEY", "sk-not-google-1234567890").ok, false);
	});
});
