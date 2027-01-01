"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { fetchPapers, stashPaperAsk, takePaperAsk } from "@/components/papers/paper-client";

export interface OpenPaper { path: string; page?: number }

/**
 * A lesson's paper reader state (docs/archive/paper-reader-plan.md):
 * - which paper is open, and at which page (a chip, a citation, or the
 *   Papers list's "?paper=…&page=…" link);
 * - "Ask" (owner 2026-12-18: always the lesson the paper belongs to — the
 *   one it was first attached in): here, the text goes straight into the
 *   composer; from another lesson, that lesson opens with it waiting.
 */
export function useLessonPaper(chatId: string, insertIntoComposer: (text: string) => void) {
	const router = useRouter();
	const [paper, setPaper] = useState<OpenPaper | null>(null);

	// Opened from the Papers list: the lesson URL carries the paper.
	useEffect(() => {
		const url = new URL(window.location.href);
		const path = url.searchParams.get("paper");
		if (!path) return;
		const page = Number(url.searchParams.get("page"));
		setPaper({ path, ...(Number.isInteger(page) && page > 0 ? { page } : {}) });
		url.searchParams.delete("paper");
		url.searchParams.delete("page");
		window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
	}, []);

	// An "Ask" sent here from another lesson's reader.
	useEffect(() => {
		const text = takePaperAsk(chatId);
		if (text) insertIntoComposer(text);
	}, [chatId, insertIntoComposer]);

	const openPaper = useCallback((path: string, page?: number) => setPaper({ path, ...(page ? { page } : {}) }), []);
	const closePaper = useCallback(() => setPaper(null), []);

	/** Returns true when the text landed in this lesson's composer. */
	const ask = useCallback(async (text: string): Promise<boolean> => {
		const owner = paper ? (await fetchPapers().catch(() => [])).find((p) => p.path === paper.path)?.chatId : undefined;
		if (!owner || owner === chatId) {
			insertIntoComposer(text);
			return true;
		}
		stashPaperAsk(owner, text);
		router.push(`/chat/${encodeURIComponent(owner)}`);
		return false;
	}, [paper, chatId, insertIntoComposer, router]);

	return { paper, openPaper, closePaper, ask };
}
