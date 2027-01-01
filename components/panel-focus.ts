"use client";

/**
 * MOVING BETWEEN PANELS by keyboard (night plan A7). The sidebar, the page
 * and the side panel sit side by side; Alt+Left / Alt+Right (⌥ on macOS)
 * move focus one panel over. A hidden or closed panel is skipped without
 * opening it, the outer panels are the ends, and arriving returns focus to
 * where it last was in that panel (else the panel itself, so Enter still
 * runs the page's main action — see enter-submits.ts).
 */

const PANELS = ["[data-sidebar-panel]", "[data-page-main-body]", "[data-right-panel]"] as const;

/** A closed sidebar is aria-hidden and a closed side panel is hidden;
 *  a page behind a full-page view is inert. */
function shown(el: HTMLElement): boolean {
	return !el.closest("[hidden], [inert], [aria-hidden='true']");
}

/** The panels on screen, left to right: at most one of each kind (the
 *  first shown one — a covered page keeps its frame but is inert). */
export function panelsInOrder(doc: Document): HTMLElement[] {
	const out: HTMLElement[] = [];
	for (const selector of PANELS) {
		const el = [...doc.querySelectorAll<HTMLElement>(selector)].find(shown);
		if (el) out.push(el);
	}
	return out;
}

const lastFocus = new WeakMap<HTMLElement, HTMLElement>();

/** Remember where focus was in each panel. Returns the uninstall. */
export function rememberPanelFocus(doc: Document): () => void {
	const onFocus = (e: FocusEvent) => {
		const target = e.target as HTMLElement | null;
		if (!target?.closest) return;
		for (const selector of PANELS) {
			const panel: HTMLElement | null = target.closest<HTMLElement>(selector);
			if (panel && panel !== target) lastFocus.set(panel, target);
		}
	};
	doc.addEventListener("focusin", onFocus);
	return () => doc.removeEventListener("focusin", onFocus);
}

function focusable(el: HTMLElement, panel: HTMLElement): boolean {
	return el.isConnected && panel.contains(el) && !(el as HTMLButtonElement).disabled && !el.closest("[hidden], [inert]");
}

/** Move focus one panel left (-1) or right (+1). Returns the panel focus
 *  landed in, or null when there is no panel that way (focus stays). */
export function movePanelFocus(doc: Document, direction: -1 | 1): HTMLElement | null {
	const panels = panelsInOrder(doc);
	if (!panels.length) return null;
	const active = doc.activeElement as HTMLElement | null;
	let index = active ? panels.findIndex((panel) => panel.contains(active)) : -1;
	// Focus on nothing (the body) counts as the page.
	if (index < 0) index = Math.max(0, panels.findIndex((panel) => panel.matches("[data-page-main-body]")));
	const next = panels[index + direction];
	if (!next) return null;
	const remembered = lastFocus.get(next);
	if (remembered && focusable(remembered, next)) {
		remembered.focus({ preventScroll: true });
		return next;
	}
	if (!next.hasAttribute("tabindex")) next.setAttribute("tabindex", "-1");
	next.focus({ preventScroll: true });
	return next;
}

/** On macOS, ⌥←/→ in a text field with text jumps by word; the field keeps
 *  it. (Windows and Linux jump by word with Ctrl, so Alt always switches.) */
export function fieldKeepsPanelKey(target: EventTarget | null, mac: boolean): boolean {
	if (!mac) return false;
	const el = target as HTMLElement | null;
	if (!el) return false;
	if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return !!(el as HTMLInputElement).value;
	return el.isContentEditable && !!el.textContent;
}
