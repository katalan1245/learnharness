"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Video notes (night plan D2): "Note" pauses the video and keeps its time
 * with your text; the notes list under the video, and a tap on one jumps
 * there. The player is driven through the YouTube IFrame API; the notes
 * live on the server with the lesson (/api/chats/<id>/video-notes).
 */

export interface VideoNote { id: string; messageId: string; seconds: number; text: string; createdAt: string }

/** m:ss or h:mm:ss (the same clock as the server's). */
export function noteClock(seconds: number): string {
	const t = Math.max(0, Math.floor(seconds));
	const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, "0");
	return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

// ─── the YouTube IFrame API ──────────────────────────────────────────────────

interface YTPlayer {
	getCurrentTime(): number;
	pauseVideo(): void;
	playVideo(): void;
	seekTo(seconds: number, allowSeekAhead: boolean): void;
	destroy(): void;
}
interface YTNamespace { Player: new (el: HTMLIFrameElement, options: { events?: { onReady?: () => void } }) => YTPlayer }
type YTWindow = Window & { YT?: YTNamespace & { loaded?: number }; onYouTubeIframeAPIReady?: () => void };

let apiPromise: Promise<YTNamespace> | null = null;
/** Load https://www.youtube.com/iframe_api once per page. */
export function loadYouTubeApi(): Promise<YTNamespace> {
	const w = window as YTWindow;
	if (w.YT?.Player) return Promise.resolve(w.YT);
	apiPromise ??= new Promise<YTNamespace>((resolve, reject) => {
		const previous = w.onYouTubeIframeAPIReady;
		w.onYouTubeIframeAPIReady = () => { previous?.(); if (w.YT) resolve(w.YT); };
		const script = document.createElement("script");
		script.src = "https://www.youtube.com/iframe_api";
		script.async = true;
		script.onerror = () => { apiPromise = null; reject(new Error("The YouTube player API did not load.")); };
		document.head.appendChild(script);
	});
	return apiPromise;
}

/** Control of an embedded player (its src must carry enablejsapi=1). */
export interface PlayerControl {
	ready: boolean;
	/** The current time in seconds, or null before the player is ready. */
	time: () => number | null;
	pause: () => void;
	jump: (seconds: number) => void;
}

export function useYouTubePlayer(iframeRef: RefObject<HTMLIFrameElement | null>, enabled = true): PlayerControl {
	const player = useRef<YTPlayer | null>(null);
	const [ready, setReady] = useState(false);
	useEffect(() => {
		const iframe = iframeRef.current;
		if (!enabled || !iframe) return;
		let cancelled = false;
		let created: YTPlayer | null = null;
		loadYouTubeApi().then((YT) => {
			if (cancelled) return;
			created = new YT.Player(iframe, { events: { onReady: () => { if (!cancelled) { player.current = created; setReady(true); } } } });
		}).catch(() => {});
		return () => {
			cancelled = true;
			player.current = null;
			setReady(false);
			// destroy() would remove our iframe; dropping the reference is enough.
		};
	}, [iframeRef, enabled]);
	return {
		ready,
		time: useCallback(() => {
			const t = player.current?.getCurrentTime();
			return typeof t === "number" && Number.isFinite(t) ? t : null;
		}, []),
		pause: useCallback(() => { try { player.current?.pauseVideo(); } catch { /* player gone */ } }, []),
		jump: useCallback((seconds: number) => {
			try { player.current?.seekTo(seconds, true); player.current?.playVideo(); } catch { /* player gone */ }
		}, []),
	};
}

// ─── the notes ───────────────────────────────────────────────────────────────

type Change = { action: "add"; messageId: string; seconds: number; text: string } | { action: "delete"; id: string };

async function notesRequest(chatId: string, change?: Change): Promise<VideoNote[]> {
	const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/video-notes`, change
		? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ change }) }
		: { cache: "no-store" });
	if (!res.ok) throw new Error(`video notes ${res.status}`);
	return ((await res.json()) as { notes: VideoNote[] }).notes;
}

export interface VideoNotesState {
	notes: VideoNote[];
	/** The moment being noted (the editor is open), or null. */
	draftAt: number | null;
	error: string | null;
	available: boolean;
	start: () => void;
	cancel: () => void;
	save: (text: string) => Promise<void>;
	remove: (id: string) => Promise<void>;
}

/** This video's notes, and the "Note" flow: pause, keep the time, write. */
export function useVideoNotes(chatId: string | undefined, messageId: string | undefined, player: PlayerControl): VideoNotesState {
	const [notes, setNotes] = useState<VideoNote[]>([]);
	const [draftAt, setDraftAt] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		if (!chatId || !messageId) return;
		let cancelled = false;
		notesRequest(chatId).then((all) => { if (!cancelled) setNotes(all.filter((n) => n.messageId === messageId)); }).catch(() => {});
		return () => { cancelled = true; };
	}, [chatId, messageId]);
	const apply = async (change: Change) => {
		if (!chatId || !messageId) return;
		try {
			const all = await notesRequest(chatId, change);
			setNotes(all.filter((n) => n.messageId === messageId));
			setError(null);
		} catch {
			setError("Couldn't save that. Check the connection and try again.");
			throw new Error("not saved");
		}
	};
	return {
		notes, draftAt, error,
		available: Boolean(chatId && messageId),
		start: () => {
			const t = player.time();
			if (t === null) { setError("The video isn't ready yet. Try again in a moment."); return; }
			player.pause();
			setError(null);
			setDraftAt(t);
		},
		cancel: () => setDraftAt(null),
		save: async (text: string) => {
			if (draftAt === null || !messageId) return;
			await apply({ action: "add", messageId, seconds: draftAt, text });
			setDraftAt(null);
		},
		remove: (id: string) => apply({ action: "delete", id }).catch(() => {}),
	};
}

/** The editor (while noting) and the list under the video. */
export function VideoNotesPanel({ state, onJump, compact = false }: { state: VideoNotesState; onJump: (seconds: number) => void; compact?: boolean }) {
	if (!state.available) return null;
	const { notes, draftAt, error } = state;
	if (notes.length === 0 && draftAt === null && !error) return null;
	return (
		<div data-testid="video-notes" className={cn("space-y-2 border-t border-border", compact ? "px-3 py-2" : "px-4 py-3 max-md:px-3.5")}>
			{draftAt !== null && <NoteEditor at={draftAt} onCancel={state.cancel} onSave={state.save} />}
			{error && <p role="alert" data-testid="video-note-error" className="text-xs text-destructive">{error}</p>}
			{notes.length > 0 && (
				<ul data-testid="video-notes-list" aria-label="Your notes on this video" className="-mx-1.5 flex flex-col">
					{notes.map((note) => (
						<li key={note.id} className="group flex items-start gap-1">
							<button type="button" data-testid="video-note" onClick={() => onJump(note.seconds)}
								aria-label={`Jump to ${noteClock(note.seconds)}: ${note.text}`}
								className="flex min-w-0 flex-1 items-baseline gap-2.5 rounded-md px-1.5 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent max-md:py-2">
								<span data-testid="video-note-time" className="shrink-0 rounded-md bg-[var(--lh-accent-soft)] px-1.5 py-0.5 font-mono text-xs tabular-nums text-[var(--lh-accent-ink)]">{noteClock(note.seconds)}</span>
								<span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{note.text}</span>
							</button>
							<button type="button" data-testid="video-note-delete" aria-label={`Delete the note at ${noteClock(note.seconds)}`} onClick={() => void state.remove(note.id)}
								className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-accent md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100">
								<XIcon className="size-3.5" />
							</button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

function NoteEditor({ at, onSave, onCancel }: { at: number; onSave: (text: string) => Promise<void>; onCancel: () => void }) {
	const inputRef = useRef<HTMLTextAreaElement | null>(null);
	const [saving, setSaving] = useState(false);
	return (
		<form data-testid="video-note-editor" className="space-y-2" onSubmit={(e) => {
			e.preventDefault();
			const text = inputRef.current?.value ?? "";
			if (!text.trim() || saving) { inputRef.current?.focus(); return; }
			setSaving(true);
			onSave(text).catch(() => {}).finally(() => setSaving(false));
		}}>
			<div className="text-xs text-muted-foreground">Note at <span className="font-mono tabular-nums text-foreground">{noteClock(at)}</span></div>
			<textarea ref={inputRef} autoFocus rows={2} maxLength={2000} placeholder="Your note"
				aria-label="Note" data-testid="video-note-input"
				onKeyDown={(e) => {
					if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
					if (e.key === "Escape") { e.preventDefault(); onCancel(); }
				}}
				className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-base outline-none focus-visible:border-[var(--lh-accent-line)] md:text-sm" />
			<div className="flex justify-end gap-1.5">
				<button type="button" onClick={onCancel} className="h-9 rounded-full px-3.5 text-sm text-muted-foreground hover:bg-accent">Cancel</button>
				<button type="submit" data-testid="video-note-save" disabled={saving}
					className="h-9 rounded-full bg-primary px-3.5 text-sm text-primary-foreground disabled:opacity-50">Save note</button>
			</div>
		</form>
	);
}
