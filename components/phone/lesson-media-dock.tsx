"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ImageIcon, FilmIcon, PlayIcon, SparklesIcon } from "lucide-react";
import type { JobResult, LhViewMessage, SubagentArtifactData } from "@/src/core";
import { isSubagentFailure } from "@/src/core";
import { isSubagentSteer } from "@/components/transcript-rows";
import { cn } from "@/lib/utils";

/**
 * The sideways lesson's media dock (docs/archive/landscape-iphone-plan.md): on a
 * phone turned sideways, the lesson's latest video / demo / picture sits on
 * the left and the chat scrolls on the right. In the chat each media result
 * becomes a one-line chip; tapping an older chip docks that one. A new
 * media result replaces the docked one, except an unwatched video: then a
 * "New: … — show" pill offers it instead.
 */

export type LessonMediaKind = "video" | "demo" | "visual" | "animation";

export interface LessonMediaItem {
	messageId: string;
	kind: LessonMediaKind;
	title: string;
	/** Video only: watched when the lesson was loaded. */
	watched: boolean;
}

const MEDIA_KINDS = new Set<string>(["video", "demo", "visual", "animation"]);

function artifactOf(message: LhViewMessage): SubagentArtifactData | undefined {
	return message.parts.find((p) => p.type === "data-subagent-artifact")?.data as SubagentArtifactData | undefined;
}

/** The media result a steer message carries, or null (failures are not media). */
export function lessonMediaOf(message: LhViewMessage): LessonMediaItem | null {
	if (!(message.role === "user" && isSubagentSteer(message))) return null;
	const data = artifactOf(message);
	if (!data || !MEDIA_KINDS.has(data.kind) || !message.id) return null;
	const kind = data.kind as LessonMediaKind;
	if (isSubagentFailure(kind, data.result as JobResult)) return null;
	const result = data.result as { title?: unknown; topic?: unknown } | undefined;
	const title = typeof result?.title === "string" && result.title.trim() ? result.title
		: typeof result?.topic === "string" && result.topic.trim() ? result.topic
		: KIND_LABEL[kind];
	return { messageId: message.id, kind, title, watched: kind === "video" ? Boolean(data.ui?.watched) : false };
}

export function lessonMediaItems(messages: readonly LhViewMessage[]): LessonMediaItem[] {
	const items: LessonMediaItem[] = [];
	for (const message of messages) {
		const item = lessonMediaOf(message);
		if (item) items.push(item);
	}
	return items;
}

export const KIND_LABEL: Record<LessonMediaKind, string> = { video: "Video", demo: "Demo", visual: "Picture", animation: "Animation" };

/** Which item to dock when the latest media changes (pure, for tests).
 *  `docked` is the current one; an unwatched docked video is not replaced. */
export function nextDocked(docked: LessonMediaItem | undefined, latest: LessonMediaItem, watched: ReadonlySet<string>):
	{ docked: string; pending: string | null } {
	if (docked && docked.messageId !== latest.messageId && docked.kind === "video" && !docked.watched && !watched.has(docked.messageId)) {
		return { docked: docked.messageId, pending: latest.messageId };
	}
	return { docked: latest.messageId, pending: null };
}

interface DockState {
	items: LessonMediaItem[];
	dockedId: string | null;
	pendingId: string | null;
	dock: (messageId: string) => void;
	markWatched: (messageId: string) => void;
	isWatched: (messageId: string) => boolean;
}

const LessonDockContext = createContext<DockState | null>(null);

/** The dock state, or null when the lesson is not docking media (upright,
 *  desktop, or a lesson without media). */
export function useLessonDock(): DockState | null {
	return useContext(LessonDockContext);
}

export function useLessonDockState(messages: readonly LhViewMessage[], enabled: boolean): DockState | null {
	const items = useMemo(() => lessonMediaItems(messages), [messages]);
	const latest = items.at(-1);
	const [dockedId, setDockedId] = useState<string | null>(null);
	const [pendingId, setPendingId] = useState<string | null>(null);
	const [watched, setWatched] = useState<ReadonlySet<string>>(() => new Set());
	const seenLatest = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!latest) return;
		const previous = seenLatest.current;
		seenLatest.current = latest.messageId;
		if (previous === undefined || dockedId === null) { setDockedId(latest.messageId); return; }
		if (previous === latest.messageId) return;
		const next = nextDocked(items.find((item) => item.messageId === dockedId), latest, watched);
		setDockedId(next.docked);
		setPendingId(next.pending);
	}, [latest, items, dockedId, watched]);
	const state = useMemo<DockState>(() => ({
		items,
		dockedId: dockedId && items.some((item) => item.messageId === dockedId) ? dockedId : latest?.messageId ?? null,
		pendingId,
		dock: (messageId) => { setDockedId(messageId); setPendingId((pending) => (pending === messageId ? null : pending)); },
		markWatched: (messageId) => setWatched((set) => (set.has(messageId) ? set : new Set([...set, messageId]))),
		isWatched: (messageId) => watched.has(messageId),
	}), [items, dockedId, pendingId, latest, watched]);
	return enabled && items.length > 0 ? state : null;
}

export function LessonDockProvider({ value, children }: { value: DockState | null; children: ReactNode }) {
	return <LessonDockContext.Provider value={value}>{children}</LessonDockContext.Provider>;
}

const KIND_ICON: Record<LessonMediaKind, ReactNode> = {
	video: <PlayIcon className="size-3.5" />,
	demo: <SparklesIcon className="size-3.5" />,
	visual: <ImageIcon className="size-3.5" />,
	animation: <FilmIcon className="size-3.5" />,
};

/** The one-line stand-in for a docked-mode media card in the chat. */
export function LessonMediaChip({ item }: { item: LessonMediaItem }) {
	const dock = useLessonDock();
	const docked = dock?.dockedId === item.messageId;
	return (
		<button
			type="button"
			data-testid="lesson-media-chip"
			data-docked={docked ? "" : undefined}
			onClick={() => dock?.dock(item.messageId)}
			className={cn(
				"flex w-full min-w-0 items-center gap-2 rounded-xl border px-3 py-2.5 text-left font-sans text-[15px] transition-colors active:bg-accent",
				docked ? "border-primary/50 bg-accent/60" : "border-border bg-card",
			)}
		>
			<span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent text-foreground">{KIND_ICON[item.kind]}</span>
			<span className="min-w-0 flex-1 truncate">{item.title}</span>
			<span className="shrink-0 text-[13px] text-muted-foreground">{docked ? "on the left" : "show"}</span>
		</button>
	);
}

/** The left column: the docked card itself (rendered by the caller), with
 *  the new-media pill over it. */
export function LessonMediaDock({ render }: { render: (messageId: string) => ReactNode }) {
	const dock = useLessonDock();
	if (!dock?.dockedId) return null;
	const pending = dock.pendingId ? dock.items.find((item) => item.messageId === dock.pendingId) : undefined;
	return (
		<aside data-testid="lesson-media-dock" aria-label="Lesson media"
			className="relative flex h-full w-[55%] shrink-0 flex-col border-r border-border bg-background">
			{pending && (
				<button type="button" data-testid="dock-new-pill" onClick={() => dock.dock(pending.messageId)}
					className="absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-card/95 px-3 py-1.5 font-sans text-[13px] shadow-md backdrop-blur active:bg-accent">
					{KIND_ICON[pending.kind]}
					<span>New: {KIND_LABEL[pending.kind].toLowerCase()} — show</span>
				</button>
			)}
			<div key={dock.dockedId} data-testid="lesson-media-dock-body" className="lh-dock-body flex min-h-0 flex-1 flex-col items-center overflow-y-auto overscroll-contain p-3">
				{render(dock.dockedId)}
			</div>
		</aside>
	);
}

