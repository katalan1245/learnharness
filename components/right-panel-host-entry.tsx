"use client";

// Host-owned (React) tabs in the right panel, beside plugin panels: a root in
// the panel's mount slot that the caller portals its content into. So a
// paper, a demo, Session Structure and plugin panels can sit side by side.
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { PluginSurfaceTarget } from "@/src/core";
import { findSurfaceBoundary } from "./plugin-surface-targets";
import { panelIdentityKey, type PanelIdentity } from "./right-panel-layout";
import type { PanelOpening, RightPanelState } from "./right-panel-state";

let serial = 0;

function entryRoot(panel: RightPanelState): HTMLElement | undefined {
	const slot = panel.region.querySelector<HTMLElement>("[data-right-panel-mounts]");
	if (!slot?.isConnected) return;
	const root = slot.ownerDocument.createElement("div");
	root.className = "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none";
	root.tabIndex = -1;
	root.dataset.rightPanelEntry = "";
	slot.append(root);
	return root;
}

/** A tab that lives while `open` is true, for this page only. `reveal`
 * changing while open selects the tab again (e.g. another paper opened). */
export function useRightPanelEntry(target: PluginSurfaceTarget | undefined, { open, title, onClose, reveal }: { open: boolean; title: string; onClose(): void; reveal?: unknown }): HTMLElement | null {
	const [root, setRoot] = useState<HTMLElement | null>(null);
	const close = useRef(onClose); close.current = onClose;
	const live = useRef<{ panel: RightPanelState; id: string } | null>(null);
	const titleRef = useRef(title); titleRef.current = title;
	useLayoutEffect(() => {
		if (!open) return;
		const boundary = findSurfaceBoundary(target), panel = boundary?.rightPanel;
		const element = panel && entryRoot(panel);
		if (!boundary || !panel || !element) return;
		const id = `host-entry-${++serial}`;
		const active = element.ownerDocument.activeElement;
		live.current = { panel, id };
		setRoot(element);
		panel.add({ id, title: titleRef.current, root: element, opener: active instanceof HTMLElement ? active : null, close: () => close.current() });
		return () => {
			live.current = null;
			panel.remove(id, !boundary.signal.aborted);
			element.remove();
			setRoot(current => current === element ? null : current);
		};
	}, [target, open]);
	useLayoutEffect(() => { if (live.current) live.current.panel.update(live.current.id, title); }, [title]);
	const first = useRef(true);
	useLayoutEffect(() => {
		if (first.current) { first.current = false; return; }
		if (live.current) live.current.panel.select(live.current.id);
	}, [reveal]);
	return root;
}

/** A tab the page's layout remembers: it comes back when the learner returns
 * to the page, until they close it. */
export function useRememberedRightPanelEntry(target: PluginSurfaceTarget | undefined, identity: PanelIdentity, title: string) {
	const [root, setRoot] = useState<HTMLElement | null>(null);
	const titleRef = useRef(title); titleRef.current = title;
	const current = useRef<{ panel: RightPanelState; signal: AbortSignal; generation: object; mount(opening: PanelOpening): void; id?: string } | null>(null);
	const key = panelIdentityKey(identity);
	useLayoutEffect(() => {
		const boundary = findSurfaceBoundary(target), panel = boundary?.rightPanel;
		if (!boundary || !panel) return;
		const generation = {};
		const state: NonNullable<typeof current.current> = { panel, signal: boundary.signal, generation, mount(opening) {
			const element = entryRoot(panel);
			if (!element || opening.signal.aborted || boundary.signal.aborted) { element?.remove(); opening.fail(); return; }
			const id = `host-entry-${++serial}`;
			const active = element.ownerDocument.activeElement;
			const dispose = () => {
				if (state.id === id) state.id = undefined;
				panel.remove(id, !boundary.signal.aborted);
				element.remove();
				setRoot(root => root === element ? null : root);
			};
			opening.signal.addEventListener("abort", dispose, { once: true });
			state.id = id;
			opening.attach({ id, title: titleRef.current, root: element, opener: opening.explicit && active instanceof HTMLElement ? active : null, close: opening.dispose });
			if (!opening.signal.aborted) setRoot(element);
		} };
		current.current = state;
		const sync = () => {
			if (boundary.signal.aborted || !panel.isLayoutReady()) return;
			const intent = panel.getLayout().entries.find(entry => panelIdentityKey(entry.id) === key);
			if (intent) panel.requestRemembered(intent, generation, state.mount, boundary.signal);
		};
		const off = panel.subscribe(sync);
		sync();
		return () => { off(); if (current.current === state) current.current = null; };
	}, [target, key]);
	useLayoutEffect(() => { const state = current.current; if (state?.id) state.panel.update(state.id, title); }, [title]);
	/** Open (or select) the tab; when it already shows, close it. */
	const toggle = useCallback(() => {
		const state = current.current;
		if (!state || state.signal.aborted) return;
		const snapshot = state.panel.getSnapshot();
		const shown = snapshot.visible && !!state.id && snapshot.columns.some(column => column.active === state.id);
		if (shown) state.panel.forgetIntent(identity);
		else state.panel.requestRemembered({ id: identity }, state.generation, state.mount, state.signal, true);
	}, [identity]);
	return { root, toggle };
}
