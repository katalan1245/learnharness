"use client";

import { useContext, useState } from "react";
import { CheckIcon, ExternalLinkIcon } from "lucide-react";
import type { ArtifactPartProps, VideoResult } from "@/src/core";
import { videoClipLabel, videoWatchedMessage } from "@/src/core";
import { ChatActionsContext } from "@/components/chat";
import { DispatchCard } from "@/components/artifacts/dispatch-card";

/**
 * Videos in lessons (owner plan, 2026-12-14). The `video` tool part is the
 * dispatch ack → the live "Video finder" card; the finished video arrives in
 * the steer message and renders as VideoOutputCard: a privacy-enhanced
 * YouTube player cued to the clip, its title/channel/length, the clip
 * label, one line on why, "Open on YouTube" and "Watched it" (which sends
 * a message as the learner and is remembered on the record).
 */
export function VideoCard({ part }: ArtifactPartProps) {
	return <DispatchCard toolCallId={part.toolCallId} kind="video" />;
}

/** The player URL (exported for tests): youtube-nocookie, cued, inline on iPhone. */
export function videoEmbedUrl(result: Pick<VideoResult, "videoId" | "start" | "end">): string {
	const params = new URLSearchParams({ start: String(Math.floor(result.start)), playsinline: "1", rel: "0", modestbranding: "1" });
	if (result.end !== undefined) params.set("end", String(Math.floor(result.end)));
	return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(result.videoId)}?${params.toString()}`;
}

/** "Open on YouTube" at the same moment. */
export function videoWatchUrl(result: Pick<VideoResult, "videoId" | "start">): string {
	const start = Math.floor(result.start);
	return `https://www.youtube.com/watch?v=${encodeURIComponent(result.videoId)}${start > 0 ? `&t=${start}s` : ""}`;
}

function clock(seconds: number): string {
	const t = Math.max(0, Math.floor(seconds));
	const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, "0");
	return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function VideoOutputCard({ output, messageId, initialWatched = false }: { output: unknown; messageId?: string; initialWatched?: boolean }) {
	const result = output as VideoResult | undefined;
	const actions = useContext(ChatActionsContext);
	const [watched, setWatched] = useState(initialWatched);
	if (!result || typeof result.videoId !== "string") {
		return <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">The video could not be displayed.</div>;
	}
	if (!result.videoId) {
		return (
			<div data-testid="video-not-found" className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
				No good video found for “{result.topic}”{result.notes ? `: ${result.notes}` : "."}
			</div>
		);
	}
	const markWatched = () => {
		if (watched) return;
		setWatched(true);
		actions?.sendText(videoWatchedMessage(result));
		if (!actions?.chatId || !messageId) return;
		void fetch(`/api/chats/${actions.chatId}/artifact-ui`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ input: { messageId, watched: true } }),
		}).catch(() => {});
	};
	return (
		<div data-testid="video-card" className="w-full max-w-2xl overflow-hidden rounded-xl border bg-card text-card-foreground">
			<div className="relative aspect-video w-full bg-black">
				<iframe
					data-testid="video-player"
					src={videoEmbedUrl(result)}
					title={result.title}
					className="absolute inset-0 size-full"
					allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
					allowFullScreen
					referrerPolicy="strict-origin-when-cross-origin"
				/>
			</div>
			<div className="space-y-2 p-4 max-md:p-3.5">
				<div>
					<div className="font-medium leading-snug" data-testid="video-title">{result.title}</div>
					<div className="mt-0.5 text-xs text-muted-foreground">
						{result.channel}
						{result.channel ? " · " : ""}
						{clock(result.durationSeconds)}
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
					<span data-testid="video-clip" className="rounded-md bg-accent px-2 py-0.5 text-xs font-medium tabular-nums">
						{videoClipLabel(result)}
					</span>
					{result.why && <span className="text-muted-foreground">{result.why}</span>}
				</div>
				<div className="flex flex-wrap items-center gap-2 pt-1">
					<a
						href={videoWatchUrl(result)}
						target="_blank"
						rel="noreferrer noopener"
						data-testid="video-open-youtube"
						className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm transition-colors hover:bg-accent max-md:h-10 max-md:px-3.5"
					>
						<ExternalLinkIcon className="size-3.5" />
						Open on YouTube
					</a>
					<button
						type="button"
						data-testid="video-watched"
						disabled={watched}
						onClick={markWatched}
						className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground transition-opacity hover:opacity-90 disabled:bg-accent disabled:text-muted-foreground max-md:h-10 max-md:px-3.5"
					>
						<CheckIcon className="size-3.5" />
						{watched ? "Watched" : "Watched it"}
					</button>
				</div>
			</div>
		</div>
	);
}
