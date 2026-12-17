"use client";

import { useSyncExternalStore } from "react";

/**
 * THE PHONE BREAKPOINT (Phase 6, docs/cloud-sync-plan.md): below 768 px
 * wide the app uses the phone layout; at 768 px and up the desktop layout
 * is unchanged. Same width as Tailwind's `md` (48rem), so `max-md:` CSS
 * variants and this hook always agree.
 *
 * The server cannot know the width: it renders the desktop tree and the
 * phone tree takes over after hydration. CSS keyed on the same media query
 * hides desktop-only chrome before then, so a phone never flashes it.
 */
export const PHONE_QUERY = "(width < 48rem)";

// No matchMedia (test DOMs, very old engines) reads as "not a phone": the
// desktop tree, the same as the server render.
const media = () => (typeof window.matchMedia === "function" ? window.matchMedia(PHONE_QUERY) : null);

function subscribe(onChange: () => void) {
	const query = media();
	query?.addEventListener("change", onChange);
	return () => query?.removeEventListener("change", onChange);
}

export function usePhone(): boolean {
	return useSyncExternalStore(subscribe, () => media()?.matches ?? false, () => false);
}

/** The bottom tabs of the phone home ("/?tab=…"). Sessions is the default. */
export type PhoneTab = "sessions" | "graph" | "activity";
export function phoneTabOf(search: URLSearchParams | null): PhoneTab {
	const tab = search?.get("tab");
	return tab === "graph" || tab === "activity" ? tab : "sessions";
}
