"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { activeCredit, dayKeyIn, isStudyPath, MAX_HEARTBEAT_SECONDS, type ActiveClockState } from "@/src/core";

/**
 * The study clock (docs/archive/night-plan.md, group C): counts ACTIVE study time on
 * this device and sends it to the server in small heartbeats, so the phone
 * and the PC add up. Time counts in a session (lessons, practice, papers and
 * videos) or the Flashcards review, while the window is in front and was
 * touched in the last 2 minutes (src/core/study-time.ts activeCredit).
 *
 * Renders nothing. Mounted once in the app shell.
 */

const TICK_MS = 5_000;
const SEND_MS = 60_000;
const INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

export function StudyClock() {
	const pathname = usePathname();
	const pathRef = useRef(pathname);
	const settleRef = useRef<(() => void) | null>(null);
	// Settle the time spent on the previous place before the new one counts.
	useEffect(() => {
		settleRef.current?.();
		pathRef.current = pathname;
	}, [pathname]);

	useEffect(() => {
		const timeZone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })();
		const clock: ActiveClockState = { settledAt: Date.now(), lastInputAt: -Infinity };
		/** Unsent milliseconds per learner day. */
		const pending = new Map<string, number>();
		let sending = false;

		const inFront = () => document.visibilityState === "visible" && document.hasFocus();
		/** Credit the stretch since the last settle, if it was active. */
		const settleAs = (wasFront: boolean) => {
			const now = Date.now();
			const ms = activeCredit(clock, now, isStudyPath(pathRef.current) && wasFront);
			clock.settledAt = now;
			if (ms > 0) {
				const day = dayKeyIn(now, timeZone);
				pending.set(day, Math.min((pending.get(day) ?? 0) + ms, MAX_HEARTBEAT_SECONDS * 1000));
			}
		};
		const settle = () => settleAs(inFront());
		settleRef.current = settle;

		const send = (keepalive = false) => {
			settle();
			const entries = [...pending].map(([day, ms]) => ({ day, seconds: Math.floor(ms / 1000) })).filter((e) => e.seconds > 0).slice(-4);
			if (!entries.length || sending) return;
			for (const e of entries) pending.set(e.day, (pending.get(e.day) ?? 0) - e.seconds * 1000);
			sending = true;
			const restore = () => { for (const e of entries) pending.set(e.day, (pending.get(e.day) ?? 0) + e.seconds * 1000); };
			fetch("/api/progress/heartbeat", {
				method: "POST", keepalive, headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ entries, timeZone }),
			}).then((res) => { if (!res.ok && res.status !== 400) restore(); }, restore).finally(() => {
				sending = false;
				for (const [d, ms] of pending) if (ms < 1000 && d !== dayKeyIn(Date.now(), timeZone)) pending.delete(d);
			});
		};

		const onInput = () => {
			settle();
			clock.lastInputAt = Date.now();
		};
		const onFrontChange = () => {
			// The event comes after the change: the stretch that ended now was
			// in front exactly when the window no longer is.
			settleAs(!inFront());
			if (document.visibilityState === "hidden") send(true);
		};
		// Clicking into an embedded player (a YouTube video) moves focus into
		// its frame without an event here: count that as a touch.
		const onBlur = () => {
			if (document.activeElement instanceof HTMLIFrameElement) onInput();
			else onFrontChange();
		};

		for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, { capture: true, passive: true });
		document.addEventListener("visibilitychange", onFrontChange);
		window.addEventListener("focus", onFrontChange);
		window.addEventListener("blur", onBlur);
		const tick = window.setInterval(() => { if (inFront()) settle(); }, TICK_MS);
		const flush = window.setInterval(() => send(), SEND_MS);
		const onHide = () => send(true);
		window.addEventListener("pagehide", onHide);
		return () => {
			for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput, { capture: true });
			document.removeEventListener("visibilitychange", onFrontChange);
			window.removeEventListener("focus", onFrontChange);
			window.removeEventListener("blur", onBlur);
			window.removeEventListener("pagehide", onHide);
			window.clearInterval(tick);
			window.clearInterval(flush);
			send(true);
			settleRef.current = null;
		};
	}, []);
	return null;
}
