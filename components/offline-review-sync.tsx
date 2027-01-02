"use client";
/**
 * Offline card review (docs/offline-review.md), the app's part: while the app
 * is open and online it keeps this device's copy of the due cards fresh, sends
 * ratings made offline, and saves the offline page for the service worker.
 * When the connection drops it offers that page. Cloud mode only (app/layout.tsx).
 *
 * The offline code loads on its own after the page is up, so it adds nothing
 * to the app's first load.
 */
import { useEffect, useState } from "react";

const REFRESH_MS = 5 * 60_000;

async function offline() {
	const [store, review] = await Promise.all([import("@/components/offline-review/store.ts"), import("@/components/offline-review/review.ts")]);
	return { store, review };
}

export function OfflineReviewSync() {
	const [due, setDue] = useState(0);
	const [isOffline, setIsOffline] = useState(false);

	useEffect(() => {
		if (typeof indexedDB === "undefined") return;
		let stopped = false, last = 0, running = false;
		const accountName = document.documentElement.dataset.lhAccount || undefined;
		// The offline page can't read the app's theme: leave it a note.
		try { localStorage.setItem("lh-offline-theme", document.documentElement.classList.contains("dark") ? "dark" : "light"); } catch { /* private mode */ }
		const count = async () => {
			const { store, review } = await offline();
			const saved = await store.readSaved().catch(() => null);
			if (!stopped) setDue(saved?.pack ? review.dueNow(saved.pack, null, Date.now()).length : 0);
		};
		const refresh = async (force = false) => {
			if (running || stopped || !navigator.onLine || (!force && Date.now() - last < REFRESH_MS)) return;
			running = true;
			try {
				const { store } = await offline();
				await store.syncNow(accountName).catch((error: unknown) => {
					// Flashcards turned off: no cards to keep. Ratings waiting stay.
					if (error instanceof store.ServerAnswer && [400, 404, 409].includes(error.status)) return store.updateSaved(store.forgetCards);
				});
				await store.cacheOfflinePage().catch(() => {});
				last = Date.now();
			} finally { running = false; }
			void count();
		};
		if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
		const onVisibility = () => void refresh(document.visibilityState === "hidden");
		const onOnline = () => { setIsOffline(false); void refresh(true); };
		const onOffline = () => { setIsOffline(true); void count(); };
		setIsOffline(!navigator.onLine);
		// After the page has settled, not in its first second.
		const first = setTimeout(() => void refresh(true), 3000);
		const every = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, REFRESH_MS);
		document.addEventListener("visibilitychange", onVisibility);
		window.addEventListener("online", onOnline);
		window.addEventListener("offline", onOffline);
		return () => {
			stopped = true; clearTimeout(first); clearInterval(every);
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener("online", onOnline);
			window.removeEventListener("offline", onOffline);
		};
	}, []);

	if (!isOffline) return null;
	return (
		<a
			href="/offline/review.html"
			data-testid="offline-review-link"
			className="fixed left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-background/95 px-4 py-2 text-sm font-medium text-foreground shadow-md backdrop-blur"
			// Above the phone tab bar, clear of page titles.
			style={{ bottom: "calc(env(safe-area-inset-bottom) + 88px)" }}
		>
			{due ? `You're offline · Review ${due} ${due === 1 ? "card" : "cards"}` : "You're offline · Review saved cards"}
		</a>
	);
}

/** On the sign-in page: the signed-out account's cards leave this device.
 *  Ratings not yet sent stay, and go when the same account signs in again. */
export function OfflineReviewSignedOut() {
	useEffect(() => {
		if (typeof indexedDB === "undefined") return;
		void import("@/components/offline-review/store.ts").then((store) => store.updateSaved(store.forgetCards)).catch(() => {});
	}, []);
	return null;
}
