"use client";

import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon, DownloadIcon, LinkIcon, ShareIcon } from "lucide-react";
import type { ShareKind, SharePackage, ShareSummary } from "@/src/core";
import { copyText, createShareLink, downloadSharePackage, previewShare, shareUrl } from "./share-client";
import { NOT_SHARED_NOTE, SharePreview, shareCountsLine } from "./share-preview";

/**
 * Share one course or deck: the preview of exactly what travels, then a
 * link to send (Copy, or the iPhone share sheet) or a file to download.
 */
export function SharePanel({ kind, id, onCreated }: { kind: ShareKind; id: string; onCreated?: () => void }) {
	const [preview, setPreview] = useState<{ package: SharePackage; summary: ShareSummary } | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [url, setUrl] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		let live = true;
		previewShare(kind, id).then((p) => { if (live) setPreview(p); }, (e: Error) => { if (live) setError(e.message); });
		return () => { live = false; };
	}, [kind, id]);

	const create = async () => {
		if (busy) return;
		setBusy(true); setError(null);
		try {
			const { link } = await createShareLink(kind, id);
			setUrl(shareUrl(link.code));
			onCreated?.();
		} catch (e) { setError(e instanceof Error ? e.message : "Couldn't make the link."); }
		finally { setBusy(false); }
	};
	const copy = async () => { if (url && await copyText(url)) { setCopied(true); setTimeout(() => setCopied(false), 1800); } };
	const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
	const nativeShare = async () => {
		if (!url || !preview) return;
		try { await navigator.share({ title: preview.summary.title, text: `${preview.summary.title} on LearnHarness`, url }); } catch { /* dismissed */ }
	};

	if (error && !preview) return <p role="alert" className="font-sans text-sm text-destructive">{error}</p>;
	if (!preview) return <p className="font-sans text-sm text-muted-foreground">Loading…</p>;
	return (
		<div data-testid="share-panel" className="space-y-3 font-sans">
			<p className="text-[13px] text-muted-foreground">{shareCountsLine(preview.summary)}</p>
			<div className="max-h-[22rem] overflow-y-auto overscroll-contain rounded-xl">
				<SharePreview pkg={preview.package} cardLimit={4} />
			</div>
			<p className="text-[12.5px] leading-relaxed text-muted-foreground">{NOT_SHARED_NOTE} Your friend gets their own copy, so changes on either side stay separate.</p>
			{url ? (
				<div className="space-y-2">
					<div className="flex items-center gap-2 rounded-xl border border-[var(--lh-accent-line)] bg-[var(--lh-accent-soft)] px-3 py-2">
						<LinkIcon className="size-4 shrink-0 text-[var(--lh-accent-ink)]" />
						<input data-testid="share-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] outline-none" />
					</div>
					<div className="flex flex-wrap gap-2">
						<button type="button" data-testid="share-copy" onClick={() => void copy()} className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium">
							{copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />} {copied ? "Copied" : "Copy link"}
						</button>
						{canNativeShare && (
							<button type="button" onClick={() => void nativeShare()} className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium">
								<ShareIcon className="size-4 text-muted-foreground" /> Send…
							</button>
						)}
					</div>
					<p className="text-[12.5px] text-muted-foreground">Only people signed in to this server can open it. The link shares the {preview.summary.kind === "course" ? "plan" : "cards"} as they are now. Stop it any time under Your share links.</p>
				</div>
			) : (
				<div className="flex flex-wrap gap-2">
					<button type="button" data-testid="share-create" disabled={busy} onClick={() => void create()} className="lh-btn-accent flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-medium disabled:opacity-50">
						<LinkIcon className="size-4" /> {busy ? "Making link…" : "Make share link"}
					</button>
					<button type="button" data-testid="share-download" onClick={() => downloadSharePackage(preview.package, preview.summary.title)} className="lh-btn-quiet flex h-10 items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium">
						<DownloadIcon className="size-4 text-muted-foreground" /> Download file
					</button>
				</div>
			)}
			{error && <p role="alert" className="text-sm text-destructive">{error}</p>}
		</div>
	);
}
