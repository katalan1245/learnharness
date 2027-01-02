"use client";

import { useEffect } from "react";

/** Differences under this are rounding, not a missing band. */
const MIN_GAP_PX = 4;

function standalone(): boolean {
	if (typeof window.matchMedia !== "function") return false;
	return window.matchMedia("(display-mode: standalone)").matches
		|| (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * iOS 26 Home Screen app (black-translucent status bar, viewport-fit=cover):
 * the layout viewport can end about a status bar's height above the screen
 * bottom. Fixed bars then stop short, and adding the home indicator's inset
 * on top doubled the empty space under the tab bar. This measures how far
 * the viewport falls short of the large viewport (100lvh, the full screen)
 * into --lh-vp-gap; globals.css subtracts it from --lh-safe-bottom. Without
 * the bug, or in a browser tab, the gap stays 0 and nothing changes.
 *
 * Measured with fixed probes rather than innerHeight, which iOS can report
 * at full height while fixed layers still stop short. Re-measured on resize,
 * on return to the app and shortly after launch, since the viewport can
 * grow to full height a moment after the app opens.
 */
export function PhoneViewportGap() {
	useEffect(() => {
		if (!standalone()) return;
		const root = document.documentElement;
		const probe = (style: string) => {
			const element = document.createElement("div");
			element.setAttribute("aria-hidden", "true");
			element.style.cssText = `position:fixed;left:0;width:1px;visibility:hidden;pointer-events:none;top:0;${style}`;
			document.body.appendChild(element);
			return element;
		};
		const viewport = probe("bottom:0");
		const screen = probe("height:100lvh");
		const measure = () => {
			const gap = Math.round(screen.getBoundingClientRect().height - viewport.getBoundingClientRect().height);
			if (gap >= MIN_GAP_PX) root.style.setProperty("--lh-vp-gap", `${gap}px`);
			else root.style.removeProperty("--lh-vp-gap");
		};
		measure();
		const timers = [300, 1000, 2500].map((ms) => setTimeout(measure, ms));
		const onVisible = () => { if (document.visibilityState === "visible") measure(); };
		window.addEventListener("resize", measure);
		window.addEventListener("orientationchange", measure);
		window.addEventListener("pageshow", measure);
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			timers.forEach(clearTimeout);
			window.removeEventListener("resize", measure);
			window.removeEventListener("orientationchange", measure);
			window.removeEventListener("pageshow", measure);
			document.removeEventListener("visibilitychange", onVisible);
			viewport.remove();
			screen.remove();
			root.style.removeProperty("--lh-vp-gap");
		};
	}, []);
	return null;
}
