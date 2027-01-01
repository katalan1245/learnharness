"use client";

import { useSyncExternalStore } from "react";

/**
 * THE PHONE BREAKPOINT (Phase 6, docs/archive/cloud-sync-plan.md): below 768 px
 * wide the app uses the phone layout, and so does a short touch screen
 * (a phone turned sideways: wider than 768 px but under 512 px tall).
 * app/globals.css redefines Tailwind's `md` / `max-md` with the same
 * condition, so the CSS variants and this hook always agree.
 *
 * The server cannot know the width: it renders the desktop tree and the
 * phone tree takes over after hydration. CSS keyed on the same media query
 * hides desktop-only chrome before then, so a phone never flashes it.
 */
export const PHONE_QUERY = "(width < 48rem), (height < 32rem) and (pointer: coarse)";
/** The phone layout turned sideways (docs/archive/landscape-iphone-plan.md). */
export const PHONE_LANDSCAPE_QUERY = "(height < 32rem) and (pointer: coarse) and (orientation: landscape)";

// No matchMedia (test DOMs, very old engines) reads as "not a phone": the
// desktop tree, the same as the server render.
const media = (query: string) => (typeof window.matchMedia === "function" ? window.matchMedia(query) : null);

function subscriber(query: string) {
	return (onChange: () => void) => {
		const list = media(query);
		list?.addEventListener("change", onChange);
		return () => list?.removeEventListener("change", onChange);
	};
}
const subscribePhone = subscriber(PHONE_QUERY);
const subscribeLandscape = subscriber(PHONE_LANDSCAPE_QUERY);

export function usePhone(): boolean {
	return useSyncExternalStore(subscribePhone, () => media(PHONE_QUERY)?.matches ?? false, () => false);
}

/** True on a phone turned sideways (implies usePhone()). */
export function usePhoneLandscape(): boolean {
	return useSyncExternalStore(subscribeLandscape, () => media(PHONE_LANDSCAPE_QUERY)?.matches ?? false, () => false);
}

/** The bottom tabs of the phone home ("/?tab=…"). Sessions is the default. */
export type PhoneTab = "sessions" | "graph" | "courses" | "activity";
export function phoneTabOf(search: URLSearchParams | null): PhoneTab {
	const tab = search?.get("tab");
	return tab === "graph" || tab === "courses" || tab === "activity" ? tab : "sessions";
}
