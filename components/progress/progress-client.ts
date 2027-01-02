"use client";

import { useCallback, useEffect, useState } from "react";
import type { ProgressPayload } from "@/src/core";
import { useServerEvent } from "@/components/server-events";

/** Client side of GET /api/progress (docs/archive/night-plan.md, group C). */

const REFRESH_MS = 60_000;

function deviceTimeZone(): string | null {
	try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

export async function fetchProgress(): Promise<ProgressPayload> {
	const tz = deviceTimeZone();
	const res = await fetch(`/api/progress${tz ? `?tz=${encodeURIComponent(tz)}` : ""}`, { cache: "no-store" });
	const body = await res.json().catch(() => ({})) as ProgressPayload & { error?: string };
	if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
	return body;
}

/** The Progress payload: loaded on open, then every minute while shown, when
 *  the window comes back, and when a course changes. */
export function useProgress(): { progress: ProgressPayload | null; error: string | null; reload: () => void } {
	const [progress, setProgress] = useState<ProgressPayload | null>(null);
	const [error, setError] = useState<string | null>(null);
	const reload = useCallback(() => {
		fetchProgress().then((p) => { setProgress(p); setError(null); }, (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load your progress."));
	}, []);
	useEffect(() => {
		reload();
		const timer = window.setInterval(() => { if (document.visibilityState === "visible") reload(); }, REFRESH_MS);
		const onVisible = () => { if (document.visibilityState === "visible") reload(); };
		document.addEventListener("visibilitychange", onVisible);
		return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
	}, [reload]);
	useServerEvent("courses-changed", reload);
	return { progress, error, reload };
}
