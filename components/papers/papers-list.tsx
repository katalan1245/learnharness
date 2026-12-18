"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { BookOpenIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { cloudUploadsEnabled } from "@/components/cloud-uploads";
import { fetchPapers, paperLessonHref, type PaperListEntry } from "@/components/papers/paper-client";

const noSubscribe = () => () => {};
/** The paper reader is a cloud-server feature (owner 2026-12-18). */
export function usePapersAvailable(): boolean {
	return useSyncExternalStore(noSubscribe, cloudUploadsEnabled, () => false);
}

function day(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Every PDF you attached, newest first. A paper opens in its lesson, with
 *  the reader at the page you left off. */
export function PapersList({ phone = false, query = "" }: { phone?: boolean; query?: string }) {
	const router = useRouter();
	const [papers, setPapers] = useState<PaperListEntry[] | null>(null);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let cancelled = false;
		fetchPapers().then((p) => { if (!cancelled) setPapers(p); }).catch(() => { if (!cancelled) setFailed(true); });
		return () => { cancelled = true; };
	}, []);
	const q = query.trim().toLowerCase();
	const shown = papers?.filter((p) => !q || p.name.toLowerCase().includes(q) || p.chatTitle.toLowerCase().includes(q));
	if (failed) return <div className="px-4 py-4 text-xs text-muted-foreground">Papers could not be loaded.</div>;
	if (!shown) return <div className="px-4 py-4 text-xs text-muted-foreground">Loading…</div>;
	if (shown.length === 0) {
		return (
			<div className="px-4 py-4 text-xs text-muted-foreground">
				{q ? "No papers match." : "No papers yet. Attach a PDF in a lesson and it appears here."}
			</div>
		);
	}
	return (
		<ul data-testid="papers-list" className="flex flex-col">
			{shown.map((p) => (
				<li key={p.path}>
					<button type="button" data-testid="papers-row" onClick={() => router.push(paperLessonHref(p.chatId, p.path))}
						className={cn("flex w-full min-w-0 items-start gap-3 text-left transition-colors hover:bg-accent/60 active:bg-accent",
							phone ? "px-4 py-3" : "px-3 py-2")}>
						<BookOpenIcon aria-hidden="true" className={cn("mt-0.5 shrink-0 text-muted-foreground", phone ? "size-5" : "size-4")} />
						<span className="min-w-0 flex-1">
							<span className={cn("block truncate", phone ? "text-[16px]" : "text-sm")}>{p.name}</span>
							<span className={cn("block truncate text-muted-foreground", phone ? "text-[13px]" : "text-xs")}>
								{p.chatTitle} · {day(p.addedAt)}
								{p.lastPage ? ` · p. ${p.lastPage}` : ""}
								{p.highlightCount ? ` · ${p.highlightCount} highlight${p.highlightCount === 1 ? "" : "s"}` : ""}
							</span>
						</span>
					</button>
				</li>
			))}
		</ul>
	);
}
