"use client";

/**
 * ENTER SUBMITS — regardless of where focus is (owner round 6, 2026-10-05).
 * The dictation reality: the learner dictates into the dock's field without
 * ever focusing it, so Enter must submit from ANYWHERE — body focus, a
 * scroll, a stray link. The field's own Enter handler still fires first
 * when it IS focused (this listener sits at the window level, bubble's last
 * stop) — one law, two entry points, no double submit (the focused field's
 * handler claims the event via its own keydown; this hook skips typing
 * surfaces entirely).
 *
 * From the SIDE PANEL (round 2026-12): Enter in a paper, a demo or the
 * Drawing Pad submits the page's answer too, unless that panel entry has a
 * dock of its own (it takes its own Enter) or the press is in plugin
 * content, which owns its keys (enterReachesScope).
 *
 * What the window listener refuses to touch:
 * - typing surfaces (input/textarea/select/contenteditable) — the focused
 *   surface owns its Enter (the dock field, the composer, settings);
 * - focused app dropdowns — Enter opens the menu or activates its choice;
 * - modified Enter (⇧↵ is a newline, ⌘/Ctrl↵ belongs to the surface).
 *
 * BUTTONS — the pointer/keyboard split (owner, keyboard round 2026-10-10):
 * a mouse click on a transcript control (a thinking toggle, a copy button)
 * leaves focus ON that button; the learner's next Enter must SUBMIT, not
 * re-activate the toggle — the report that born this rule. But two button
 * populations keep native Enter-activates:
 *   1. KEYBOARD-focused buttons — :focus-visible means focus arrived by
 *      keyboard (the arrow-walked menus; Tab is dead app-wide, so this
 *      only happens inside overlays);
 *   2. buttons inside an OPEN OVERLAY — menus walk focus with arrows and
 *      Enter activates the walked button natively (menu-shell's contract),
 *      dialogs are their own surfaced layer (the ONE-ESC LAW's layers).
 * The pointer-clicked transcript button fails both tests → Enter is ours
 * (preventDefault also suppresses the browser's default activation, so
 * the toggle does not fire underneath the submit).
 *
 * The submit callbacks self-guard (empty thinking / canSubmit) — this hook
 * never checks answer validity, only focus honesty.
 */

import { useEffect, useRef, type RefObject } from "react";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { insidePluginInputClaim, isInteractionScopeEligible } from "./plugin-input-focus";
import { pluginQuestionKeySuppressed, composingQuestionKey } from "./plugin-question-keys";
import { isTypingSurface } from "@/src/core";
import { rightPanelOrigin } from "./right-panel-state";
import { isFocusedThinSelectKey } from "./thin-select-keys";

/** Overlay roots whose buttons keep native Enter (hand-rolled menus mark
 *  themselves data-lh-menu; Radix poppers/dialogs carry their own attrs). */
const OVERLAY_ROOTS = '[data-lh-menu], [data-radix-popper-content-wrapper], [role="menu"], [role="dialog"]';

/** Pure decision, exported for pins: does a focused BUTTON keep native
 *  Enter (true) or does Enter belong to submit (false)? */
export function buttonKeepsNativeEnter(el: HTMLElement): boolean {
	// Keyboard-walked focus: the menu arrows landed here — Enter activates.
	// (Guarded: a selector engine without the pseudo — linkedom in the
	// test harness — degrades to "not keyboard focus", never throws on
	// every Enter.)
	try {
		if (el.matches(":focus-visible")) return true;
	} catch {
		// unsupported pseudo — treat as pointer focus
	}
	// Inside an open overlay: the overlay owns its keys.
	return !!el.closest(OVERLAY_ROOTS);
}

/** Mount-scoped: while the dock is mounted (a problem/question is active),
 *  plain Enter anywhere outside a typing surface or button submits it. */
export function useEnterSubmits(submit: () => void, scopeRef?: RefObject<HTMLElement | null>): void {
	const controller = useOptionalInteractionLayers();
	const submitRef = useRef(submit);
	submitRef.current = submit;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Enter" || e.defaultPrevented || pluginQuestionKeySuppressed(e) || composingQuestionKey(e)) return;
			if (!enterReachesScope(e.target, scopeRef?.current ?? null)) return;
			if (!isInteractionScopeEligible(scopeRef ? scopeRef.current : document.body, controller)) return;
			if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
			if (isTypingSurface(e) || isFocusedThinSelectKey(e, controller)) return;
			const target = e.target as HTMLElement | null;
			if (target?.tagName === "BUTTON" && buttonKeepsNativeEnter(target)) return;
			e.preventDefault();
			submitRef.current();
		};
		const owner = scopeRef?.current;
		owner?.setAttribute(ENTER_OWNER, "");
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("keydown", onKey);
			owner?.removeAttribute(ENTER_OWNER);
		};
	}, [controller, scopeRef]);
}

/** Marks a mounted Enter owner's scope (a dock), so a side-panel entry
 *  with its own dock keeps its Enter. */
const ENTER_OWNER = "data-lh-enter-owner";
/** Side-panel content that owns its own keys: plugin surfaces and
 *  embedded documents. */
const PANEL_KEY_OWNERS = "[data-plugin-session-surface], [data-plugin-shortcut-owner], iframe";

/** Pure decision, exported for pins: may an Enter from `target` reach the
 *  Enter owner whose scope is `scope`? From the page: yes. From the side
 *  panel (a paper, a demo, the Drawing Pad): a dock inside that panel takes
 *  it (when the press is in its entry); otherwise the page's dock does, unless the panel entry has a dock of
 *  its own or the press landed in plugin content, which owns its keys. */
export function enterReachesScope(target: EventTarget | null, scope: Element | null): boolean {
	const panel = rightPanelOrigin(target);
	if (!panel) return true; // unchanged: page presses reach every owner's own checks
	if (scope && panel.contains(scope)) {
		const entry = scope.closest("[data-right-panel-entry]");
		return !entry || entry.contains(target as Node);
	}
	const el = target as Element;
	if (el.closest?.(PANEL_KEY_OWNERS) || insidePluginInputClaim(el)) return false;
	const entry = el.closest?.("[data-right-panel-entry]") ?? panel;
	return !entry.querySelector(`[${ENTER_OWNER}]`);
}
