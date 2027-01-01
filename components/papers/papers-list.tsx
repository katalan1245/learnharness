"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { BookOpenIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { cloudUploadsEnabled } from "@/components/cloud-uploads";
import {
	fetchPapers, MIN_PAPER_QUERY, paperLessonHref, searchPapersText, splitHitLine,
	type PaperListEntry, type PaperSearchHit, type PaperSearchResponse,
} from "@/components/papers/paper-client";

const noSubscribe = () => () => {};
/** The paper reader is a cloud-server feature (owner 2026-12-18). */
export function usePapersAvailable(): boolean {
	return useSyncExternalStore(noSubscribe, cloudUploadsEnabled, () => false);
}

function day(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The text search, debounced; null until the first answer for a query. */
function usePaperSearch(query: string): { response: PaperSearchResponse | null; failed: boolean } {
	const [response, setResponse] = useState<PaperSearchResponse | null>(null);
	const [failed, setFailed] = useState(false);
	const q = query.trim();
	useEffect(() => {
		setResponse(null); setFailed(false);
		if (q.length < MIN_PAPER_QUERY) return;
		const controller = new AbortController();
		const t = setTimeout(() => {
			searchPapersText(q, controller.signal).then(setResponse).catch(() => { if (!controller.signal.aborted) setFailed(true); });
		}, 250);
		return () => { clearTimeout(t); controller.abort(); };
	}, [q]);
	return { response: response?.query === q ? response : null, failed };
}

const HIT_LABEL: Record<PaperSearchHit["kind"], string | null> = { text: null, highlight: "Highlight", note: "Note" };

/** Every PDF you attached, newest first. A paper opens in its lesson, with
 *  the reader at the page you left off. With a query, the list also
 *  searches inside the papers: their text, your highlights and notes, each
 *  hit opening the paper at its page (night plan D3). */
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
	const searching = q.length >= MIN_PAPER_QUERY;
	const search = usePaperSearch(query);
	const shown = papers?.filter((p) => !q || p.name.toLowerCase().includes(q) || p.chatTitle.toLowerCase().includes(q));
	if (failed) return <div className="px-4 py-4 text-xs text-muted-foreground">Papers could not be loaded.</div>;
	if (!shown) return <div className="px-4 py-4 text-xs text-muted-foreground">Loading…</div>;
	const results = search.response?.results ?? [];
	const caption = (text: string, first: boolean) => (
		<div data-testid="papers-caption" className={cn("lh-caption select-none", phone ? "px-5 pb-1.5 text-[12.5px]" : "px-3 pb-1", first ? "pt-1" : phone ? "pt-4" : "pt-3")}>{text}</div>
	);
	const status = (text: string, testid: string) => (
		<div data-testid={testid} className={cn("text-muted-foreground", phone ? "px-5 py-3 text-[13px]" : "px-3 py-2 text-xs")}>{text}</div>
	);
	if (shown.length === 0 && (!searching || (search.response && results.length === 0) || search.failed)) {
		return (
			<div className="px-4 py-4 text-xs text-muted-foreground">
				{search.failed ? "The search could not run. Try again." : q ? "No papers match." : "No papers yet. Attach a PDF in a lesson and it appears here."}
			</div>
		);
	}
	return (
		<>
			{shown.length > 0 && (<>
				{searching && caption("Papers", true)}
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
			</>)}
			{searching && (<>
				{caption("Inside papers", shown.length === 0)}
				{search.failed ? status("The search could not run. Try again.", "papers-search-error")
					: !search.response ? status("Searching…", "papers-searching")
					: results.length === 0 ? status("No paper mentions that.", "papers-search-empty")
					: (
						<ul data-testid="papers-search-results" className="flex flex-col">
							{results.map((r) => (
								<li key={r.path} data-testid="papers-search-paper">
									<div className={cn("flex items-center gap-2 truncate font-medium", phone ? "px-5 pt-2 text-[14px]" : "px-3 pt-1.5 text-xs")}>
										<BookOpenIcon aria-hidden="true" className={cn("shrink-0 text-muted-foreground", phone ? "size-4" : "size-3.5")} />
										<span className="min-w-0 truncate">{r.name}</span>
									</div>
									<ul className="flex flex-col">
										{r.hits.map((hit, i) => {
											const [before, match, after] = splitHitLine(hit);
											const label = HIT_LABEL[hit.kind];
											return (
												<li key={i}>
													<button type="button" data-testid="papers-search-hit" onClick={() => r.chatId && router.push(paperLessonHref(r.chatId, r.path, hit.page))}
														className={cn("flex w-full min-w-0 items-baseline gap-2 text-left transition-colors hover:bg-accent/60 active:bg-accent",
															phone ? "px-5 py-2.5 pl-11" : "px-3 py-1.5 pl-8")}>
														<span className={cn("shrink-0 whitespace-nowrap tabular-nums text-muted-foreground", phone ? "text-[13px]" : "text-[11.5px]")}>p. {hit.page}</span>
														<span className={cn("min-w-0 flex-1 line-clamp-2", phone ? "text-[14px]" : "text-xs")}>
															{label && <span className="mr-1 rounded-[4px] bg-[var(--lh-accent-soft)] px-1 py-px text-[0.85em] font-medium text-[var(--lh-accent-ink)]">{label}</span>}
															{before}<mark data-testid="papers-search-match" className="rounded-[2px] bg-[var(--lh-accent-soft)] font-semibold text-foreground">{match}</mark>{after}
														</span>
													</button>
												</li>
											);
										})}
										{r.total > r.hits.length && (
											<li className={cn("text-muted-foreground", phone ? "px-5 pb-1 pl-11 text-[12.5px]" : "px-3 pb-1 pl-8 text-[11px]")}>
												{r.total - r.hits.length} more in this paper
											</li>
										)}
									</ul>
								</li>
							))}
						</ul>
					)}
				{search.response && search.response.pending > 0 && status(`Still reading ${search.response.pending} paper${search.response.pending === 1 ? "" : "s"}; search again in a moment.`, "papers-search-pending")}
			</>)}
		</>
	);
}
