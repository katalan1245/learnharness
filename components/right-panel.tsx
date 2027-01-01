"use client";

import { usePhone } from "@/components/phone/use-phone";
import { createContext, useContext, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { ArrowLeftToLineIcon, Columns2Icon, PanelRightCloseIcon, PanelRightOpenIcon, PinOff, ChevronLeftIcon } from "lucide-react";
import type { PluginSurfaceTarget } from "@/src/core";
import { Button } from "@/components/ui/button";
import { TopBar } from "./top-bar";
import { RightPanelTabs } from "./right-panel-tabs";
import { useInteractionLayers } from "./interaction-layers";
import { findCurrentSurfaceBoundary, findSurfaceBoundary } from "./plugin-surface-targets";
import { rootRem } from "./question-layout";
import { SIDEBAR_AUTOCLOSE, useSidebar } from "./sidebar";
import { NATIVE_SIDE_PANEL, NATIVE_SIDE_PANEL_IDENTITY, panelChromeMinimum, panelExpansionTarget, panelMinimumFrame, panelWidth, rightPanelState, type RightPanelState } from "./right-panel-state";
import { rightPanelLayouts, type PanelIntent } from "./right-panel-layout";
import { dropZone, panelColumnWidths, resizeColumns, type ColumnDrop } from "./right-panel-columns";
import { TabDragContext } from "./right-panel-tabs";
const INITIAL: ReturnType<RightPanelState["getSnapshot"]> = { entries: [], columns: [], active: null, visible: false };
const NativePanelChrome = createContext(false);
export const useRightPanelChrome = () => useContext(NativePanelChrome);

export function RightPanelHideButton({ onHide }: { onHide(): void }) {
	// Phone (Phase 6): the panel covers the lesson, so hiding it reads as
	// going back to the lesson.
	const phone = usePhone();
	return <Button type="button" size="icon" variant="ghost" className="shrink-0 max-md:size-10 max-md:rounded-full" aria-label={phone ? "Back to the lesson" : "Hide right panel"} title={phone ? "Back to the lesson" : "Hide right panel"} onClick={onHide}>
		{phone ? <ChevronLeftIcon className="size-6" aria-hidden="true" /> : <PanelRightCloseIcon className="size-4" aria-hidden="true" />}</Button>;
}

/** One main-chrome reveal button, present only while entries are hidden. */
export function RightPanelRevealButton({ target, floating = false }: { target: PluginSurfaceTarget | undefined; floating?: boolean }) {
	const state = findSurfaceBoundary(target)?.rightPanel;
	const button = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => { if (state && button.current) return state.bindRevealButton(button.current); }, [state]);
	return <Button ref={button} type="button" size="icon" variant="ghost" aria-label="Show right panel" title="Show right panel" data-right-panel-reveal=""
		hidden className={`lh-no-drag pointer-events-auto shrink-0 transition-colors ${floating ? "relative z-30 ml-auto bg-background lh-wco-reveal" : ""}`} onClick={() => state?.show()}><PanelRightOpenIcon className="size-4" aria-hidden="true" /></Button>;
}

interface TabDrag { id: string; drop: ColumnDrop | null; preview: { left: number; top: number; width: number; height: number } | null }

/** Where a dragged tab will go: half a panel for a new panel on that side,
 * the whole panel to join it. */
function TabDropPreview({ drag }: { drag: TabDrag }) {
	if (!drag.preview) return null;
	return <div aria-hidden="true" data-right-panel-drop={drag.drop?.side} className="pointer-events-none absolute z-30 rounded-lg border-2 border-[var(--lh-accent-line)] bg-[var(--lh-accent-soft)] transition-[left,top,width,height] duration-100"
		style={drag.preview} />;
}

const empty = () => INITIAL;
const subscribeEmpty = () => () => {};

function desiredWidth(element: HTMLElement, state: RightPanelState | undefined) {
	return state?.getSnapshot().preferredWidth ?? rightPanelLayouts(element.ownerDocument).legacyWidth ?? 22 * rootRem(element.ownerDocument);
}

/** Full-height companion, sibling of the entire main column. Native and plugin
 * mounts share geometry; hidden/inactive entries retain actual mounted DOM. */
export function RightPanelRegion({ regionRef: region, native, nativeThread, nativeRestored, nativeTarget, onNativeClose, onNativeFloat }: {
	regionRef: RefObject<HTMLElement | null>; native?: ReactNode;
	nativeThread?: { threadId: string; segmentId: string }; nativeRestored?: boolean; nativeTarget?: PluginSurfaceTarget;
	onNativeClose?: () => void; onNativeFloat?: () => void;
}) {
	const interaction = useInteractionLayers();
	const { requestedOpen: sidebarRequested } = useSidebar();
	const id = useId();
	const nativeRoot = useRef<HTMLDivElement>(null);
	const overlayProbe = useRef<HTMLDivElement>(null);
	const nativeClose = useRef(onNativeClose); nativeClose.current = onNativeClose;
	const nativeLayout = useRef({ nativeThread, nativeRestored }); nativeLayout.current = { nativeThread, nativeRestored };
	const attachedNative = useRef<string | undefined>(undefined);
	const [state, setState] = useState<RightPanelState>();
	const [geometry, setGeometry] = useState({ width: 352, total: 0, chromeMinimum: 0, base: 352 });
	const snapshot = useSyncExternalStore(state?.subscribe ?? subscribeEmpty, state?.getSnapshot ?? empty, empty);
	const hasNative = native !== undefined && native !== null && native !== false;
	const phone = usePhone();
	useLayoutEffect(() => {
		if (!region.current) return;
		setState(rightPanelState(region.current, interaction));
	}, [interaction, region]);
	// The phone shows the panel over the lesson, one entry at a time.
	useLayoutEffect(() => { state?.setMaxColumns(phone ? 1 : Infinity); }, [state, phone]);
	const open = snapshot.visible;
	const { columns } = snapshot;
	const split = columns.length > 1;
	const sum = (items: readonly number[]) => items.reduce((all, item) => all + item, 0);
	// One panel keeps the older single-width clamp; side-by-side panels share the room.
	const wanted = split ? columns.map(column => column.width ?? (column.index === 0 ? geometry.width : geometry.base)) : [geometry.width];
	const widths = split && geometry.total ? panelColumnWidths(wanted, geometry.total, geometry.chromeMinimum) : wanted;
	const panelTotal = split ? sum(widths) : geometry.width;
	useLayoutEffect(() => {
		const element = region.current;
		const body = element?.parentElement;
		if (!element || !body || !state) return;
		const desktop = navigator.userAgent.includes("Electron");
		let previousTotal = 0, previousChrome = 0;
		const measure = () => {
			const total = body.clientWidth;
			if (!(total > 0)) return;
			const rem = rootRem(element.ownerDocument);
			const chromeMinimum = panelChromeMinimum(overlayProbe.current?.getBoundingClientRect().width ?? 0, rem);
			if (previousTotal && (previousTotal !== total || previousChrome !== chromeMinimum)) state.finishMotion();
			previousTotal = total; previousChrome = chromeMinimum;
			const width = panelWidth(desiredWidth(element, state), total, chromeMinimum);
			const base = 22 * rem;
			state.setFrame(total, chromeMinimum, base);
			const minimumFrame = panelMinimumFrame(chromeMinimum);
			state.setNarrow(desktop && total < minimumFrame, () => {
				const outside = Math.max(0, window.innerWidth - body.clientWidth);
				window.lh?.expandWindow(panelExpansionTarget(minimumFrame, outside, sidebarRequested, 18 * rem, SIDEBAR_AUTOCLOSE));
			});
			setGeometry(old => old.total === total && old.width === width && old.chromeMinimum === chromeMinimum && old.base === base ? old : { total, width, chromeMinimum, base });
		};
		measure();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		observer?.observe(body);
		if (overlayProbe.current) observer?.observe(overlayProbe.current);
		// The probe tracks the renderer's env(titlebar-area-*) value even
		// when only the native overlay rectangle (not the frame) changes.
		window.addEventListener("resize", measure);
		const offZoom = window.lh?.onZoom?.(measure);
		return () => { observer?.disconnect(); offZoom?.(); window.removeEventListener("resize", measure); };
	}, [state, sidebarRequested, snapshot.preferredWidth]);
	useLayoutEffect(() => {
		if (!state || !hasNative || !nativeRoot.current) return;
		const { nativeThread, nativeRestored } = nativeLayout.current;
		// The real session owns an exact boundary. A retained React tree cannot
		// re-add its old dock before the new boundary and restore decision.
		if (nativeThread && findSurfaceBoundary(nativeTarget)?.rightPanel !== state) return;
		const root = nativeRoot.current;
		const active = root.ownerDocument.activeElement;
		const entry = { id: NATIVE_SIDE_PANEL, title: "Side question", root, opener: !nativeRestored && active instanceof HTMLElement ? active : null, close: () => nativeClose.current?.() };
		if (nativeThread) {
			attachedNative.current = JSON.stringify(nativeThread);
			state.attachRemembered(entry, { id: NATIVE_SIDE_PANEL_IDENTITY, nativeThread }, !nativeRestored);
		} else state.add(entry);
		return () => {
			attachedNative.current = undefined;
			state.remove(NATIVE_SIDE_PANEL, findCurrentSurfaceBoundary(root.ownerDocument)?.rightPanel === state);
		};
	}, [state, hasNative, nativeTarget]);
	// Switching a pinned conversation updates the exact identity data without
	// replacing its tab or changing the remembered tab order.
	useLayoutEffect(() => {
		if (!state || !nativeThread || nativeRestored || attachedNative.current === undefined || findSurfaceBoundary(nativeTarget)?.rightPanel !== state) return;
		const key = JSON.stringify(nativeThread);
		if (key === attachedNative.current) return;
		attachedNative.current = key;
		const intent: PanelIntent = { id: NATIVE_SIDE_PANEL_IDENTITY, nativeThread };
		state.updateIntent(intent);
	}, [state, nativeThread, nativeRestored, nativeTarget]);
	const resize = (desired: number, commit = true) => {
		const root = region.current;
		const total = root?.parentElement?.clientWidth ?? 0;
		if (!root || !total) return;
		const chromeMinimum = panelChromeMinimum(overlayProbe.current?.getBoundingClientRect().width ?? 0, rootRem(root.ownerDocument));
		const width = panelWidth(desired, total, chromeMinimum);
		// A drag against a temporary clamp must not replace the preferred width.
		if (Math.abs(width - panelWidth(desiredWidth(root, state), total, chromeMinimum)) < 0.5) return;
		state?.finishMotion(); state?.setPreferredWidth(width, commit);
		setGeometry(old => ({ ...old, total, width, chromeMinimum }));
	};
	/** Divider `index` of side-by-side panels; what is shown becomes what they ask for. */
	const resizeSplit = (index: number, desired: number, commit = true, from: readonly number[] = widths) => {
		if (!state || !geometry.total || from.length !== columns.length) return;
		const next = resizeColumns(from, index, desired, geometry.total, geometry.chromeMinimum);
		if (next.every((item, at) => Math.abs(item - widths[at]!) < 0.5)) return;
		state.finishMotion();
		state.setColumnWidths(new Map(columns.map((column, at) => [column.index, next[at]!] as const)), commit);
	};
	const resizeAt = (index: number, desired: number, commit?: boolean, from?: readonly number[]) => split ? resizeSplit(index, desired, commit, from) : resize(desired, commit);
	const [tabDrag, setTabDrag] = useState<TabDrag | null>(null);
	const suppressClick = useRef(false);
	const latest = useRef({ state, phone }); latest.current = { state, phone };
	// Dragging a tab onto a panel's left or right third opens it in a new
	// panel on that side; onto the middle or a header, it joins that panel.
	const tabDragContext = useMemo(() => ({
		suppressClick: () => { const value = suppressClick.current; suppressClick.current = false; return value; },
		begin(event: React.PointerEvent, id: string) {
			const { state, phone } = latest.current;
			const aside = region.current;
			if (!state || !aside || phone || event.button !== 0 || event.pointerType === "touch") return;
			const doc = aside.ownerDocument, x0 = event.clientX, y0 = event.clientY, pointer = event.pointerId;
			let dragging = false, drop: ColumnDrop | null = null;
			const locate = (x: number, y: number): Omit<TabDrag, "id"> => {
				const box = aside.getBoundingClientRect();
				if (x < box.left || x > box.right || y < box.top || y > box.bottom) return { drop: null, preview: null };
				const headers = [...aside.querySelectorAll<HTMLElement>("[data-right-panel-header][data-right-panel-column]")];
				for (const [index, header] of headers.entries()) {
					const rect = header.getBoundingClientRect();
					if (x < rect.left || x >= rect.right) continue;
					const column = state.getSnapshot().columns[index];
					const alone = !!column?.entries.some(entry => entry.id === id) && column.entries.length < 2;
					const zone = dropZone(x, rect.left, rect.width, index, y >= rect.bottom && !alone && state.canSplit());
					const left = rect.left - box.left, top = zone.side === "into" ? rect.top - box.top : rect.bottom - box.top;
					const width = zone.side === "into" ? rect.width : rect.width / 2;
					return { drop: zone, preview: { left: zone.side === "after" ? left + width : left, top, width, height: box.bottom - box.top - top } };
				}
				return { drop: null, preview: null };
			};
			const move = (moved: PointerEvent) => {
				if (moved.pointerId !== pointer) return;
				if (!dragging && Math.hypot(moved.clientX - x0, moved.clientY - y0) < 6) return;
				dragging = true;
				const next = locate(moved.clientX, moved.clientY);
				drop = next.drop;
				setTabDrag({ id, ...next });
			};
			const stop = () => {
				doc.removeEventListener("pointermove", move, true); doc.removeEventListener("pointerup", up, true);
				doc.removeEventListener("pointercancel", cancel, true); doc.removeEventListener("keydown", key, true);
				setTabDrag(null);
			};
			const up = (released: PointerEvent) => {
				if (released.pointerId !== pointer) return;
				stop();
				if (!dragging) return;
				suppressClick.current = true;
				setTimeout(() => { suppressClick.current = false; }, 0);
				if (drop) state.moveToColumn(id, drop);
			};
			const cancel = () => stop();
			const key = (pressed: KeyboardEvent) => { if (pressed.key === "Escape" && dragging) { pressed.preventDefault(); pressed.stopPropagation(); drop = null; stop(); } };
			doc.addEventListener("pointermove", move, true); doc.addEventListener("pointerup", up, true);
			doc.addEventListener("pointercancel", cancel, true); doc.addEventListener("keydown", key, true);
		},
	}), [region]);
	const drag = useRef<{ pointer: number; index: number; x: number; widths: readonly number[]; lifetime: AbortSignal | undefined } | null>(null);
	const finishDrag = (pointer: number) => {
		const start = drag.current;
		if (start?.pointer !== pointer) return;
		drag.current = null;
		if (start.lifetime === state?.getPageLifetime() && !start.lifetime?.aborted) state?.flushWidth();
	};
	return <>
		{/* Keep the overlay probe in the frame rather than the hidden aside:
		    its CSS length must remain measurable during auto-suppression. */}
		<div ref={overlayProbe} data-right-panel-wco-probe="" aria-hidden="true" className="pointer-events-none invisible absolute top-0 left-0 h-0" style={{ width: "var(--lh-wco-right, 0px)" }} />
		<aside ref={region} id={id} data-right-panel="" aria-label="Right panel" hidden={!open} inert={!open} aria-hidden={!open || undefined}
		data-right-panel-split={split ? "" : undefined}
		className="lh-right-panel lh-no-drag relative flex min-h-0 min-w-0 shrink-0 flex-col items-end border-l border-border bg-background"
		style={{ "--lh-panel-width": geometry.total ? `${panelTotal}px` : "22rem", maxWidth: "100%" } as React.CSSProperties}>
		{/* Each side-by-side panel is a grid column: its header above, its
		    entries below (the state places each entry root in its column). */}
		<div data-right-panel-inner="" className="relative grid h-full min-h-0 shrink-0 gap-x-px"
			style={{ width: "calc(var(--lh-panel-width) - 1px)", gridTemplateRows: "auto minmax(0, 1fr)",
				gridTemplateColumns: split ? widths.map((width, index) => `${Math.max(0, width - 1)}px`).join(" ") : "minmax(0, 1fr)" }}>
			<TabDragContext.Provider value={tabDragContext}>{state && columns.map((column, index) => {
				const active = column.entries.find(entry => entry.id === column.active);
				const canSplit = !phone && column.entries.length > 1 && state.canSplit();
				return <div key={column.index} data-right-panel-header="" data-right-panel-column={index} className="min-w-0" style={{ gridColumn: index + 1, gridRow: 1 }}><TopBar sidebarToggle={false}>
					{index === 0 && <RightPanelHideButton onHide={state.hide} />}
					<RightPanelTabs state={state} entries={column.entries} active={column.active} />
					{canSplit && column.active && <Button type="button" size="icon-xs" variant="ghost" className="shrink-0" data-right-panel-split-button="" aria-label="Open this tab in a new panel" title="Open beside"
						onClick={() => state.moveToColumn(column.active!, { column: index, side: "after" })}><Columns2Icon aria-hidden="true" /></Button>}
					{index > 0 && column.active && <Button type="button" size="icon-xs" variant="ghost" className="shrink-0" data-right-panel-merge-button="" aria-label="Move this tab to the panel on the left" title="Move to the left panel"
						onClick={() => state.moveToColumn(column.active!, { column: index - 1, side: "into" })}><ArrowLeftToLineIcon aria-hidden="true" /></Button>}
					{active?.id === NATIVE_SIDE_PANEL && <Button type="button" size="icon-xs" variant="ghost" className="shrink-0" data-right-panel-native-pin="" aria-label="Float side conversation" title="Unpin to float" onClick={onNativeFloat}><PinOff aria-hidden="true" /></Button>}
				</TopBar></div>;
			})}</TabDragContext.Provider>
			{hasNative && <div ref={nativeRoot} tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none" data-right-panel-entry=""><NativePanelChrome.Provider value>{native}</NativePanelChrome.Provider></div>}
			<div data-right-panel-mounts="" style={{ display: "contents" }} />
		</div>
		{/* The lines between side-by-side panels sit in the grid's 1px gaps. */}
		{split && widths.slice(1).map((_, at) => <div key={`line-${columns[at + 1]!.index}`} aria-hidden="true" data-right-panel-line=""
			className="pointer-events-none absolute inset-y-0 z-10 w-px bg-border" style={{ left: sum(widths.slice(0, at + 1)) - 1 }} />)}
		{tabDrag && <TabDropPreview drag={tabDrag} />}
		{/* Last in DOM: the resize hitboxes carve out even the native drag band. */}
		{widths.map((width, index) => {
			const min = split ? 0 : Math.round(panelWidth(0, geometry.total, geometry.chromeMinimum));
			const max = split ? Math.round(geometry.total) : Math.round(panelWidth(Infinity, geometry.total, geometry.chromeMinimum));
			return <div key={columns[index]?.index ?? index} role="separator" aria-label={index ? "Resize panels" : "Resize right panel"} aria-orientation="vertical" tabIndex={0}
				aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(width)}
				className="lh-no-drag absolute inset-y-0 z-20 w-2 touch-none cursor-col-resize hover:bg-primary/25 focus-visible:bg-primary/25 focus-visible:outline-none"
				style={{ left: index ? sum(widths.slice(0, index)) - 5 : -4 }}
				onPointerDown={event => {
					if (event.button !== 0) return;
					event.preventDefault(); drag.current = { pointer: event.pointerId, index, x: event.clientX, widths: split ? widths : [region.current!.getBoundingClientRect().width], lifetime: state?.getPageLifetime() };
					event.currentTarget.setPointerCapture(event.pointerId);
				}}
				onPointerMove={event => {
					const start = drag.current;
					if (start?.pointer === event.pointerId && start.lifetime === state?.getPageLifetime() && !start.lifetime?.aborted) resizeAt(start.index, start.widths[start.index]! + start.x - event.clientX, false, start.widths);
				}}
				onLostPointerCapture={event => finishDrag(event.pointerId)} onPointerCancel={event => finishDrag(event.pointerId)} onPointerUp={event => finishDrag(event.pointerId)}
				onKeyDown={event => {
					if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
					event.preventDefault(); event.stopPropagation(); resizeAt(index, width + (event.key === "ArrowLeft" ? 16 : -16));
				}} />;
		})}
	</aside></>;
}
