"use client";

import { useEffect } from "react";

/** Anything shorter is browser chrome settling, not a keyboard. */
const KEYBOARD_MIN_PX = 120;

/**
 * The on-screen keyboard (Phase 6). iOS does not shrink the page when the
 * keyboard opens — it covers the bottom and scrolls the whole page up to keep
 * the field in view, pushing the session header off screen. While a keyboard
 * is open this marks <html data-lh-keyboard> and sets --lh-keyboard to its
 * height; globals.css shrinks the app frame to the visible area (tab bar
 * hidden) and the page is pinned back to the top.
 */
export function usePhoneKeyboard(enabled: boolean) {
	useEffect(() => {
		const vv = window.visualViewport;
		const root = document.documentElement;
		if (!enabled || !vv) return;
		const update = () => {
			const covered = Math.round(window.innerHeight - vv.height);
			if (covered > KEYBOARD_MIN_PX) {
				root.dataset.lhKeyboard = "";
				root.style.setProperty("--lh-keyboard", `${covered}px`);
				if (window.scrollY !== 0) window.scrollTo(0, 0);
			} else if ("lhKeyboard" in root.dataset) {
				delete root.dataset.lhKeyboard;
				root.style.removeProperty("--lh-keyboard");
			}
		};
		update();
		vv.addEventListener("resize", update);
		vv.addEventListener("scroll", update);
		return () => {
			vv.removeEventListener("resize", update);
			vv.removeEventListener("scroll", update);
			delete root.dataset.lhKeyboard;
			root.style.removeProperty("--lh-keyboard");
		};
	}, [enabled]);
}
