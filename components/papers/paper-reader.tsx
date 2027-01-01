"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { HighlighterIcon, LayersIcon, LoaderCircleIcon, MessageCircleQuestionIcon, MinusIcon, PlusIcon, StickyNoteIcon, Trash2Icon, WandSparklesIcon, XIcon } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { cn } from "@/lib/utils";
import {
	changePaper, draftPaperCard, fetchPaperState, paperAskText, paperFileUrl, paperName, rectsToPageFractions, savePaperCard,
	type CardDraft, type PaperChange, type PaperHighlight, type PaperRect, type PaperState,
} from "@/components/papers/paper-client";

/**
 * THE PAPER READER (docs/archive/paper-reader-plan.md, owner 2026-12-18): a PDF
 * rendered with pdf.js — canvas pages plus a text layer, so text can be
 * selected — with zoom (buttons, pinch), a page jump, highlights with
 * optional notes, "Ask" / "Explain simpler" into the lesson, "Make card"
 * (the tutor drafts a flashcard from the passage; you edit or drop it, then
 * save it into the paper's Flashcards deck), and the last page saved on
 * the server for the other device.
 */

const MIN_ZOOM = 0.75;
const MAX_ZOOM = 4;
const PAGE_GAP = 12;
/** iOS refuses canvases much past ~16M pixels; stay well under per page. */
const MAX_CANVAS_PIXELS = 8_000_000;

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfJs(): Promise<PdfJs> {
	pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
		if (!pdfjs.GlobalWorkerOptions.workerPort) {
			pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
		}
		return pdfjs;
	});
	return pdfjsPromise;
}

interface Selected { page: number; text: string; rects: PaperRect[] }

/** "Make card": drafting → editing → saving → saved. */
export interface CardFlow {
	page: number;
	text: string;
	requestId: string;
	phase: "drafting" | "editing" | "saving" | "saved";
	draft: CardDraft;
	error?: string;
	deckName?: string;
}

const newRequestId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `card-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export interface PaperReaderProps {
	path: string;
	/** Open at this page (a citation); otherwise the saved last page. */
	initialPage?: number;
	/** Put a prepared message in the paper's lesson composer. */
	onAsk: (text: string) => void;
	onClose?: () => void;
	className?: string;
}

export function PaperReader({ path, initialPage, onAsk, onClose, className }: PaperReaderProps) {
	const scrollerRef = useRef<HTMLDivElement | null>(null);
	const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
	const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [state, setState] = useState<PaperState | null>(null);
	const [width, setWidth] = useState(0);
	const [zoom, setZoom] = useState(1);
	const [renderZoom, setRenderZoom] = useState(1);
	const [current, setCurrent] = useState(1);
	const [selected, setSelected] = useState<Selected | null>(null);
	const [openHighlight, setOpenHighlight] = useState<PaperHighlight | null>(null);
	const [noteDraft, setNoteDraft] = useState<{ text: string; target: Selected | PaperHighlight } | null>(null);
	const [jumping, setJumping] = useState(false);
	const [card, setCard] = useState<CardFlow | null>(null);
	const cardToken = useRef(0);
	const [saveError, setSaveError] = useState(false);

	// Load the document and every page's size (scale 1).
	useEffect(() => {
		let cancelled = false;
		let task: { destroy: () => Promise<void> } | null = null;
		setDoc(null); setSizes([]); setError(null);
		void (async () => {
			try {
				const pdfjs = await loadPdfJs();
				const loading = pdfjs.getDocument({ url: paperFileUrl(path), withCredentials: true });
				task = loading;
				const loaded = await loading.promise;
				const all: { w: number; h: number }[] = [];
				for (let i = 1; i <= loaded.numPages; i++) {
					const vp = (await loaded.getPage(i)).getViewport({ scale: 1 });
					all.push({ w: vp.width, h: vp.height });
				}
				if (cancelled) return;
				setDoc(loaded); setSizes(all);
			} catch (e) {
				if (!cancelled) setError(e instanceof Error ? e.message : String(e));
			}
		})();
		return () => { cancelled = true; void task?.destroy(); };
	}, [path]);

	useEffect(() => {
		let cancelled = false;
		fetchPaperState(path).then((s) => { if (!cancelled) setState(s); }).catch(() => { if (!cancelled) setState({ path, highlights: [] }); });
		return () => { cancelled = true; };
	}, [path]);

	// Fit width: the scroller's width (less padding) over the widest page.
	useLayoutEffect(() => {
		const el = scrollerRef.current;
		if (!el) return;
		const measure = () => setWidth(el.clientWidth);
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	const maxPageWidth = useMemo(() => Math.max(1, ...sizes.map((s) => s.w)), [sizes]);
	const fitScale = width > 0 ? Math.max(0.1, (width - 24) / maxPageWidth) : 1;
	const scale = fitScale * zoom;
	const renderScale = fitScale * renderZoom;

	// Re-render canvases only once zooming settles; CSS scales them meanwhile.
	useEffect(() => {
		const t = setTimeout(() => setRenderZoom(zoom), 250);
		return () => clearTimeout(t);
	}, [zoom]);

	const pageTops = useMemo(() => {
		const tops: number[] = [];
		let y = PAGE_GAP;
		for (const s of sizes) { tops.push(y); y += s.h * scale + PAGE_GAP; }
		return tops;
	}, [sizes, scale]);

	const scrollToPage = useCallback((page: number, behavior: ScrollBehavior = "auto") => {
		const el = scrollerRef.current;
		const top = pageTops[page - 1];
		if (el && top !== undefined) el.scrollTo({ top: top - PAGE_GAP, behavior });
	}, [pageTops]);

	// The first position: the citation's page, else where you left off.
	const placed = useRef(false);
	useEffect(() => {
		if (placed.current || !doc || !state || width === 0 || pageTops.length === 0) return;
		placed.current = true;
		const page = Math.min(doc.numPages, Math.max(1, initialPage ?? state.lastPage ?? 1));
		setCurrent(page);
		requestAnimationFrame(() => scrollToPage(page));
	}, [doc, state, width, pageTops, initialPage, scrollToPage]);
	useEffect(() => { placed.current = false; }, [path, initialPage]);

	// The current page: the one under the scroller's upper third.
	const onScroll = useCallback(() => {
		const el = scrollerRef.current;
		if (!el || pageTops.length === 0) return;
		const probe = el.scrollTop + el.clientHeight / 3;
		let page = 1;
		for (let i = 0; i < pageTops.length; i++) if (pageTops[i]! <= probe) page = i + 1;
		setCurrent(page);
	}, [pageTops]);

	// Save the last page (debounced) once the reader has placed itself.
	useEffect(() => {
		if (!placed.current || !doc) return;
		const t = setTimeout(() => { void changePaper(path, { action: "page", page: current }).catch(() => {}); }, 1000);
		return () => clearTimeout(t);
	}, [current, path, doc]);

	// Pinch to zoom (two fingers on the pages).
	useEffect(() => {
		const el = scrollerRef.current;
		if (!el) return;
		let start: { dist: number; zoom: number } | null = null;
		const dist = (e: TouchEvent) => Math.hypot(e.touches[0]!.clientX - e.touches[1]!.clientX, e.touches[0]!.clientY - e.touches[1]!.clientY);
		const onStart = (e: TouchEvent) => { if (e.touches.length === 2) start = { dist: dist(e), zoom: zoomRef.current }; };
		const onMove = (e: TouchEvent) => {
			if (!start || e.touches.length !== 2) return;
			e.preventDefault();
			const next = clampZoom(start.zoom * (dist(e) / start.dist));
			const ratio = next / zoomRef.current;
			zoomRef.current = next;
			setZoom(next);
			el.scrollTop *= ratio;
		};
		const onEnd = (e: TouchEvent) => { if (e.touches.length < 2) start = null; };
		el.addEventListener("touchstart", onStart, { passive: true });
		el.addEventListener("touchmove", onMove, { passive: false });
		el.addEventListener("touchend", onEnd);
		el.addEventListener("touchcancel", onEnd);
		return () => {
			el.removeEventListener("touchstart", onStart);
			el.removeEventListener("touchmove", onMove);
			el.removeEventListener("touchend", onEnd);
			el.removeEventListener("touchcancel", onEnd);
		};
	}, []);
	const zoomRef = useRef(zoom);
	const stepZoom = (factor: number) => {
		const el = scrollerRef.current;
		const next = clampZoom(zoomRef.current * factor);
		const ratio = next / zoomRef.current;
		zoomRef.current = next;
		setZoom(next);
		if (el) requestAnimationFrame(() => { el.scrollTop *= ratio; });
	};

	// Text selection inside one page → the action bar.
	useEffect(() => {
		let t: ReturnType<typeof setTimeout> | undefined;
		const read = () => {
			const sel = document.getSelection();
			const root = scrollerRef.current;
			if (!sel || sel.isCollapsed || !root || sel.rangeCount === 0) { setSelected(null); return; }
			const pageOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-paper-page]") ?? null;
			const a = pageOf(sel.anchorNode), b = pageOf(sel.focusNode);
			if (!a || a !== b || !root.contains(a)) { setSelected(null); return; }
			const text = sel.toString().trim();
			const rects = rectsToPageFractions([...sel.getRangeAt(0).getClientRects()], a.getBoundingClientRect());
			if (!text || rects.length === 0) { setSelected(null); return; }
			setSelected({ page: Number(a.dataset.paperPage), text: text.slice(0, 4000), rects });
		};
		const onChange = () => { clearTimeout(t); t = setTimeout(read, 150); };
		document.addEventListener("selectionchange", onChange);
		return () => { clearTimeout(t); document.removeEventListener("selectionchange", onChange); };
	}, []);

	const apply = async (change: PaperChange) => {
		try {
			setState(await changePaper(path, change));
			setSaveError(false);
		} catch {
			setSaveError(true);
		}
	};
	const clearSelection = () => { document.getSelection()?.removeAllRanges(); setSelected(null); };
	const ask = (kind: "ask" | "simpler", page: number, text: string) => { onAsk(paperAskText(path, page, text, kind)); clearSelection(); setOpenHighlight(null); };

	// "Make card": the tutor drafts; a later draft or "Drop" wins over a slow one.
	const draftCard = (page: number, text: string, requestId = newRequestId()) => {
		const token = ++cardToken.current;
		setCard({ page, text, requestId, phase: "drafting", draft: { question: "", answer: "" } });
		draftPaperCard(path, page, text).then(
			(draft) => { if (cardToken.current === token) setCard((c) => c && { ...c, phase: "editing", draft }); },
			(e: unknown) => { if (cardToken.current === token) setCard((c) => c && { ...c, phase: "editing", error: e instanceof Error ? e.message : String(e) }); },
		);
	};
	const makeCard = (page: number, text: string) => { clearSelection(); setOpenHighlight(null); draftCard(page, text); };
	const dropCard = () => { cardToken.current++; setCard(null); };
	const saveCard = (draft: CardDraft) => {
		if (!card) return;
		const token = ++cardToken.current;
		setCard({ ...card, draft, phase: "saving", error: undefined });
		savePaperCard(path, card.page, draft, card.requestId).then(
			({ deckName }) => { if (cardToken.current === token) setCard((c) => c && { ...c, phase: "saved", deckName }); },
			(e: unknown) => { if (cardToken.current === token) setCard((c) => c && { ...c, phase: "editing", error: e instanceof Error ? e.message : String(e) }); },
		);
	};

	// A tap on a highlight (when not selecting) opens it.
	const onPageTap = (page: number, e: React.MouseEvent<HTMLDivElement>) => {
		if (document.getSelection()?.isCollapsed === false) return;
		const box = e.currentTarget.getBoundingClientRect();
		const fx = (e.clientX - box.left) / box.width, fy = (e.clientY - box.top) / box.height;
		const hit = state?.highlights.find((h) => h.page === page && h.rects.some((r) => fx >= r.x && fx <= r.x + r.w && fy >= r.y && fy <= r.y + r.h));
		setOpenHighlight(hit ?? null);
	};

	const total = doc?.numPages ?? 0;
	return (
		<div data-testid="paper-reader" className={cn("flex h-full min-h-0 flex-col bg-muted/40", className)}>
			<div className="flex h-11 shrink-0 items-center gap-1 border-b border-border bg-background px-2">
				{onClose && (
					<button type="button" aria-label="Close the paper" data-testid="paper-close" onClick={onClose}
						className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent active:bg-accent">
						<XIcon className="size-[18px]" />
					</button>
				)}
				<span className="min-w-0 flex-1 truncate px-1 font-sans text-sm font-medium" title={path}>{paperName(path)}</span>
				{jumping ? (
					<form noValidate className="flex items-center gap-1 font-sans text-sm" onSubmit={(e) => {
						e.preventDefault();
						const n = Number(new FormData(e.currentTarget).get("page"));
						if (Number.isInteger(n) && n >= 1 && n <= total) { setCurrent(n); scrollToPage(n); }
						setJumping(false);
					}}>
						<input name="page" type="number" inputMode="numeric" min={1} max={total} defaultValue={current} autoFocus aria-label="Go to page" data-testid="paper-page-input"
							onFocus={(e) => e.currentTarget.select()}
							onBlur={() => setJumping(false)} className="w-16 rounded-md border border-border bg-background px-2 py-1 text-base tabular-nums" />
						<span className="text-muted-foreground">/ {total}</span>
					</form>
				) : (
					<button type="button" data-testid="paper-page" onClick={() => setJumping(true)} disabled={!total} aria-label="Go to page"
						className="shrink-0 rounded-md px-2 py-1 font-sans text-sm tabular-nums text-muted-foreground hover:bg-accent active:bg-accent">
						{total ? `${current} / ${total}` : "…"}
					</button>
				)}
				<button type="button" aria-label="Zoom out" data-testid="paper-zoom-out" onClick={() => stepZoom(1 / 1.25)} disabled={zoom <= MIN_ZOOM}
					className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent active:bg-accent disabled:opacity-40">
					<MinusIcon className="size-4" />
				</button>
				<button type="button" aria-label="Zoom in" data-testid="paper-zoom-in" onClick={() => stepZoom(1.25)} disabled={zoom >= MAX_ZOOM}
					className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent active:bg-accent disabled:opacity-40">
					<PlusIcon className="size-4" />
				</button>
			</div>

			<div ref={scrollerRef} onScroll={onScroll} data-testid="paper-pages"
				className="relative min-h-0 flex-1 overflow-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
				{error ? (
					<p className="p-6 text-center font-sans text-sm text-muted-foreground">The paper could not be opened ({error}).</p>
				) : !doc ? (
					<p className="p-6 text-center font-sans text-sm text-muted-foreground">Opening the paper…</p>
				) : (
					<div className="relative mx-auto" style={{ width: maxPageWidth * scale + 24, height: (pageTops.at(-1) ?? 0) + (sizes.at(-1)?.h ?? 0) * scale + PAGE_GAP }}>
						{sizes.map((size, i) => (
							<PaperPage key={i} doc={doc} page={i + 1} size={size} scale={scale} renderScale={renderScale}
								top={pageTops[i]!} near={Math.abs(i + 1 - current) <= 2}
								highlights={state?.highlights.filter((h) => h.page === i + 1) ?? []}
								onTap={onPageTap} />
						))}
					</div>
				)}
			</div>

			{saveError && (
				<p role="alert" className="shrink-0 bg-destructive/10 px-3 py-1.5 font-sans text-xs text-destructive">Couldn&apos;t save that change. Check the connection and try again.</p>
			)}
			{noteDraft ? (
				<NoteEditor
					initial={"id" in noteDraft.target ? noteDraft.target.note ?? "" : ""}
					excerpt={noteDraft.target.text}
					onCancel={() => setNoteDraft(null)}
					onSave={async (note) => {
						const target = noteDraft.target;
						setNoteDraft(null);
						if ("id" in target) {
							await apply({ action: "note", id: target.id, note });
							setOpenHighlight(null);
						} else {
							await apply({ action: "add", page: target.page, text: target.text, rects: target.rects, ...(note.trim() ? { note } : {}) });
							clearSelection();
						}
					}}
				/>
			) : card ? (
				<CardPanel flow={card} onSave={saveCard} onDrop={dropCard} onRetry={() => draftCard(card.page, card.text, card.requestId)} />
			) : selected ? (
				<ActionBar testid="paper-selection-bar">
					<BarButton icon={<MessageCircleQuestionIcon className="size-4" />} label="Ask" testid="paper-ask" onClick={() => ask("ask", selected.page, selected.text)} />
					<BarButton icon={<WandSparklesIcon className="size-4" />} label="Explain simpler" testid="paper-simpler" onClick={() => ask("simpler", selected.page, selected.text)} />
					<BarButton icon={<LayersIcon className="size-4" />} label="Make card" testid="paper-make-card" onClick={() => makeCard(selected.page, selected.text)} />
					<BarButton icon={<HighlighterIcon className="size-4" />} label="Highlight" testid="paper-highlight" onClick={() => {
						void apply({ action: "add", page: selected.page, text: selected.text, rects: selected.rects });
						clearSelection();
					}} />
					<BarButton icon={<StickyNoteIcon className="size-4" />} label="Note" testid="paper-note" onClick={() => setNoteDraft({ text: "", target: selected })} />
				</ActionBar>
			) : openHighlight ? (
				<div data-testid="paper-highlight-panel" className="shrink-0 space-y-2 border-t border-border bg-background px-3 py-2.5 pb-[max(env(safe-area-inset-bottom),10px)] font-sans">
					<p className="line-clamp-2 border-l-2 border-yellow-400 pl-2 text-sm text-muted-foreground">{openHighlight.text}</p>
					{openHighlight.note && <p data-testid="paper-highlight-note" className="whitespace-pre-wrap text-sm">{openHighlight.note}</p>}
					<div className="flex flex-wrap gap-1.5">
						<BarButton icon={<MessageCircleQuestionIcon className="size-4" />} label="Ask" testid="paper-highlight-ask" onClick={() => ask("ask", openHighlight.page, openHighlight.text)} />
						<BarButton icon={<LayersIcon className="size-4" />} label="Make card" testid="paper-highlight-card" onClick={() => makeCard(openHighlight.page, openHighlight.text)} />
						<BarButton icon={<StickyNoteIcon className="size-4" />} label={openHighlight.note ? "Edit note" : "Add note"} testid="paper-highlight-edit" onClick={() => setNoteDraft({ text: openHighlight.note ?? "", target: openHighlight })} />
						<BarButton icon={<Trash2Icon className="size-4" />} label="Delete" testid="paper-highlight-delete" onClick={() => { void apply({ action: "delete", id: openHighlight.id }); setOpenHighlight(null); }} />
						<span className="flex-1" />
						<BarButton icon={<XIcon className="size-4" />} label="Close" testid="paper-highlight-close" onClick={() => setOpenHighlight(null)} />
					</div>
				</div>
			) : null}
		</div>
	);
}

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

function ActionBar({ children, testid }: { children: React.ReactNode; testid: string }) {
	return (
		<div data-testid={testid} className="flex shrink-0 flex-wrap gap-1.5 border-t border-border bg-background px-3 py-2 pb-[max(env(safe-area-inset-bottom),8px)] font-sans"
			// Keep the selection: a tap on the bar must not clear it first.
			onPointerDown={(e) => e.preventDefault()}>
			{children}
		</div>
	);
}

function BarButton({ icon, label, onClick, testid }: { icon: React.ReactNode; label: string; onClick: () => void; testid: string }) {
	return (
		<button type="button" data-testid={testid} onClick={onClick}
			className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm hover:bg-accent active:bg-accent">
			{icon}{label}
		</button>
	);
}

function NoteEditor({ initial, excerpt, onSave, onCancel }: { initial: string; excerpt: string; onSave: (note: string) => void; onCancel: () => void }) {
	const [text, setText] = useState(initial);
	return (
		<form data-testid="paper-note-editor" className="shrink-0 space-y-2 border-t border-border bg-background px-3 py-2.5 pb-[max(env(safe-area-inset-bottom),10px)] font-sans"
			onSubmit={(e) => { e.preventDefault(); onSave(text); }}>
			<p className="line-clamp-2 border-l-2 border-yellow-400 pl-2 text-sm text-muted-foreground">{excerpt}</p>
			<textarea value={text} onChange={(e) => setText(e.target.value)} autoFocus rows={3} maxLength={4000} placeholder="Your note"
				aria-label="Note" className="w-full resize-none rounded-lg border border-border bg-card px-2.5 py-2 text-base outline-none" />
			<div className="flex justify-end gap-1.5">
				<button type="button" onClick={onCancel} className="h-9 rounded-full px-3.5 text-sm text-muted-foreground hover:bg-accent">Cancel</button>
				<button type="submit" data-testid="paper-note-save" className="h-9 rounded-full bg-primary px-3.5 text-sm text-primary-foreground">Save</button>
			</div>
		</form>
	);
}

/** "Make card": the tutor's draft to edit, then Save to the paper's deck, or Drop. */
export function CardPanel({ flow, onSave, onDrop, onRetry }: { flow: CardFlow; onSave: (draft: CardDraft) => void; onDrop: () => void; onRetry: () => void }) {
	const question = useRef<HTMLTextAreaElement | null>(null);
	const answer = useRef<HTMLTextAreaElement | null>(null);
	const [missing, setMissing] = useState(false);
	const shell = "shrink-0 space-y-2 border-t border-border bg-background px-3 py-2.5 pb-[max(env(safe-area-inset-bottom),10px)] font-sans";
	if (flow.phase === "saved") {
		return (
			<div data-testid="paper-card-saved" role="status" className={cn(shell, "flex items-center gap-2 space-y-0")}>
				<LayersIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--lh-accent-ink)]" />
				<p className="min-w-0 flex-1 text-sm">Saved to the deck “{flow.deckName}”.</p>
				<button type="button" data-testid="paper-card-done" onClick={onDrop} className="h-9 shrink-0 rounded-full px-3.5 text-sm text-muted-foreground hover:bg-accent">Done</button>
			</div>
		);
	}
	const busy = flow.phase !== "editing";
	return (
		<form data-testid="paper-card-editor" className={shell} onSubmit={(e) => {
			e.preventDefault();
			const draft = { question: question.current?.value.trim() ?? "", answer: answer.current?.value.trim() ?? "" };
			if (!draft.question || !draft.answer) { setMissing(true); return; }
			setMissing(false);
			onSave(draft);
		}}>
			<p className="line-clamp-2 border-l-2 border-yellow-400 pl-2 text-sm text-muted-foreground">{flow.text}</p>
			{flow.phase === "drafting" ? (
				<p data-testid="paper-card-drafting" role="status" className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
					<LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin" />Writing a card…
				</p>
			) : (
				<div key={flow.draft.question + flow.draft.answer} className="space-y-1.5">
					<label className="block space-y-1">
						<span className="text-xs font-medium text-muted-foreground">Question</span>
						<textarea ref={question} defaultValue={flow.draft.question} rows={2} maxLength={8000} data-testid="paper-card-question" disabled={busy}
							className="w-full resize-none rounded-lg border border-border bg-card px-2.5 py-2 text-base outline-none focus-visible:border-[var(--lh-accent-line)] md:text-sm" />
					</label>
					<label className="block space-y-1">
						<span className="text-xs font-medium text-muted-foreground">Answer</span>
						<textarea ref={answer} defaultValue={flow.draft.answer} rows={2} maxLength={8000} data-testid="paper-card-answer" disabled={busy}
							className="w-full resize-none rounded-lg border border-border bg-card px-2.5 py-2 text-base outline-none focus-visible:border-[var(--lh-accent-line)] md:text-sm" />
					</label>
				</div>
			)}
			{(flow.error || missing) && (
				<p role="alert" data-testid="paper-card-error" className="text-xs text-destructive">
					{missing ? "Write a question and an answer." : flow.error}
				</p>
			)}
			<div className="flex items-center justify-end gap-1.5">
				{flow.error && !flow.draft.question && flow.phase === "editing" && (
					<button type="button" data-testid="paper-card-retry" onClick={onRetry} className="mr-auto h-9 rounded-full px-3.5 text-sm text-muted-foreground hover:bg-accent">Try again</button>
				)}
				<button type="button" data-testid="paper-card-drop" onClick={onDrop} className="h-9 rounded-full px-3.5 text-sm text-muted-foreground hover:bg-accent">Drop</button>
				<button type="submit" data-testid="paper-card-save" disabled={busy}
					className="h-9 rounded-full bg-primary px-3.5 text-sm text-primary-foreground disabled:opacity-50">
					{flow.phase === "saving" ? "Saving…" : "Save card"}
				</button>
			</div>
		</form>
	);
}

/** One page: canvas (rendered only near the current page), the text layer
 *  for selection, and the highlights under it. Sizes follow the zoom
 *  through --total-scale-factor, so zooming never waits for a re-render. */
function PaperPage({ doc, page, size, scale, renderScale, top, near, highlights, onTap }: {
	doc: PDFDocumentProxy;
	page: number;
	size: { w: number; h: number };
	scale: number;
	renderScale: number;
	top: number;
	near: boolean;
	highlights: PaperHighlight[];
	onTap: (page: number, e: React.MouseEvent<HTMLDivElement>) => void;
}) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const textRef = useRef<HTMLDivElement | null>(null);
	const textDone = useRef(false);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		if (!near) { canvas.width = 0; canvas.height = 0; return; }
		let cancelled = false;
		let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
		void (async () => {
			const p = await doc.getPage(page);
			if (cancelled) return;
			const dpr = Math.min(window.devicePixelRatio || 1, 3);
			let s = renderScale * dpr;
			if (size.w * size.h * s * s > MAX_CANVAS_PIXELS) s = Math.sqrt(MAX_CANVAS_PIXELS / (size.w * size.h));
			const viewport = p.getViewport({ scale: s });
			canvas.width = Math.floor(viewport.width);
			canvas.height = Math.floor(viewport.height);
			task = p.render({ canvas, viewport });
			await task.promise.catch(() => {});
		})();
		return () => { cancelled = true; task?.cancel(); };
	}, [doc, page, near, renderScale, size.w, size.h]);

	// The text layer is scale-independent (CSS vars): build it once.
	useEffect(() => {
		const container = textRef.current;
		if (!container || !near || textDone.current) return;
		textDone.current = true;
		let cancelled = false;
		let layer: { cancel: () => void } | null = null;
		void (async () => {
			const pdfjs = await loadPdfJs();
			const p = await doc.getPage(page);
			if (cancelled) return;
			const l = new pdfjs.TextLayer({ textContentSource: p.streamTextContent(), container, viewport: p.getViewport({ scale: 1 }) });
			layer = l;
			await l.render().then(() => { layer = null; }, () => { if (!cancelled) textDone.current = false; });
		})();
		return () => {
			cancelled = true;
			// Cancelled before it finished (e.g. a strict-mode re-run): start over next time.
			if (layer || !container.hasChildNodes()) { layer?.cancel(); container.replaceChildren(); textDone.current = false; }
		};
	}, [doc, page, near]);

	return (
		<div data-paper-page={page} onClick={(e) => onTap(page, e)}
			className="lh-paper-page absolute overflow-hidden bg-white shadow-sm"
			style={{
				top, left: 12, width: size.w * scale, height: size.h * scale,
				["--total-scale-factor" as string]: String(scale),
				["--scale-round-x" as string]: "1px",
				["--scale-round-y" as string]: "1px",
			}}>
			<canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 size-full" />
			{highlights.flatMap((h) => h.rects.map((r, i) => (
				<span key={`${h.id}-${i}`} data-testid="paper-highlight-mark" aria-hidden="true"
					className={cn("pointer-events-none absolute bg-yellow-300/45 mix-blend-multiply", h.note && i === 0 && "border-l-2 border-yellow-500")}
					style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} />
			)))}
			<div ref={textRef} className="textLayer" />
		</div>
	);
}
