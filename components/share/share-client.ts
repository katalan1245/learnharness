"use client";

import type { ShareKind, SharePackage, ShareSummary } from "@/src/core";

/** Client side of /api/share (docs/sharing.md). */

export interface ShareLinkRow { code: string; kind: ShareKind; sourceId: string; title: string; createdAt: string; live: boolean }
export interface ShareableCourse { id: string; title: string; status: string; lessons: number; shareable: boolean }
export interface ShareableDeck { id: string; name: string; cards: number }
export interface ShareOverview { links: ShareLinkRow[]; courses: ShareableCourse[]; decks: ShareableDeck[] | null }
export type ImportedShare =
	| { kind: "course"; courseId: string; title: string }
	| { kind: "deck"; deckId: string; deckName: string; cards: number };

async function json<T>(res: Response): Promise<T> {
	const body = await res.json().catch(() => ({})) as T & { error?: string };
	if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
	return body;
}

const post = <T>(body: unknown) => fetch("/api/share", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => json<T>(r));

export const fetchShareOverview = async (): Promise<ShareOverview> => json(await fetch("/api/share", { cache: "no-store" }));
export const fetchShared = async (code: string): Promise<{ package: SharePackage; summary: ShareSummary; mine: boolean }> =>
	json(await fetch(`/api/share/${encodeURIComponent(code)}`, { cache: "no-store" }));
export const previewShare = (kind: ShareKind, id: string) => post<{ package: SharePackage; summary: ShareSummary }>({ action: "preview", kind, id });
export const createShareLink = (kind: ShareKind, id: string) => post<{ link: ShareLinkRow; summary: ShareSummary; url: string }>({ action: "create", kind, id });
export const stopShareLink = (code: string) => post<{ ok: true }>({ action: "stop", code });
export const importShareCode = (code: string) => post<{ imported: ImportedShare }>({ action: "import", code }).then((r) => r.imported);
export const importSharePackageFile = (pkg: unknown) => post<{ imported: ImportedShare }>({ action: "import", package: pkg }).then((r) => r.imported);

export const shareUrl = (code: string) => `${window.location.origin}/shared/${code}`;

/** Save a package as a .json file the friend can import. */
export function downloadSharePackage(pkg: SharePackage, title: string) {
	const safe = title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "shared";
	const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: "application/json" });
	const url = URL.createObjectURL(blob);
	const a = Object.assign(document.createElement("a"), { href: url, download: `${safe}.learnharness.json` });
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Copy text; falls back to a selection copy where the Clipboard API is off. */
export async function copyText(text: string): Promise<boolean> {
	try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
	try {
		const area = Object.assign(document.createElement("textarea"), { value: text });
		area.setAttribute("readonly", "");
		area.style.position = "fixed"; area.style.opacity = "0";
		document.body.append(area); area.select();
		const ok = document.execCommand("copy");
		area.remove();
		return ok;
	} catch { return false; }
}

/** Where the imported copy lives. */
export const importedHref = (imported: ImportedShare) => imported.kind === "course" ? `/courses/${imported.courseId}` : "/plugins/flashcards/library";
