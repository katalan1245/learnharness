"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Focus mode (docs/archive/landscape-iphone-plan.md §4): on a phone, a lesson can
 * hide its header so the lesson takes the whole screen. The choice is kept
 * per device (localStorage), so the next lesson opens in focus too.
 */
export const FOCUS_STORAGE_KEY = "lh-phone-focus";
const FOCUS_EVENT = "lh-phone-focus-change";
/** How long the header stays after a tap on the top edge. */
export const FOCUS_REVEAL_MS = 4000;

function readFocus(): boolean {
	try {
		return window.localStorage.getItem(FOCUS_STORAGE_KEY) === "1";
	} catch {
		return false;
	}
}

function subscribeFocus(onChange: () => void): () => void {
	const onStorage = (e: StorageEvent) => { if (e.key === FOCUS_STORAGE_KEY) onChange(); };
	window.addEventListener(FOCUS_EVENT, onChange);
	window.addEventListener("storage", onStorage);
	return () => {
		window.removeEventListener(FOCUS_EVENT, onChange);
		window.removeEventListener("storage", onStorage);
	};
}

export function setFocusMode(on: boolean): void {
	try {
		if (on) window.localStorage.setItem(FOCUS_STORAGE_KEY, "1");
		else window.localStorage.removeItem(FOCUS_STORAGE_KEY);
	} catch {
		// Private mode without storage: focus still toggles for this page.
	}
	window.dispatchEvent(new Event(FOCUS_EVENT));
}

export function useFocusMode(): boolean {
	return useSyncExternalStore(subscribeFocus, readFocus, () => false);
}

/** The header's peek while in focus: reveal() shows it, and it hides
 *  itself FOCUS_REVEAL_MS after the last touch unless `hold` is set (a
 *  rename or a menu is open). */
export function useFocusReveal(active: boolean, hold: boolean): { revealed: boolean; reveal: () => void } {
	const [revealed, setRevealed] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const reveal = useCallback(() => {
		setRevealed(true);
		if (timer.current) clearTimeout(timer.current);
		timer.current = setTimeout(() => { timer.current = null; setRevealed(false); }, FOCUS_REVEAL_MS);
	}, []);
	useEffect(() => {
		if (hold && timer.current) { clearTimeout(timer.current); timer.current = null; }
		if (!hold && revealed && !timer.current) timer.current = setTimeout(() => { timer.current = null; setRevealed(false); }, FOCUS_REVEAL_MS);
	}, [hold, revealed]);
	useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
	return { revealed: active && (revealed || hold), reveal };
}
