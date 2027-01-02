"use client";

import { LayersIcon, LibraryIcon } from "lucide-react";
import type { SharePackage, ShareSummary } from "@/src/core";
import { formatMinutes, LessonKindIcon } from "@/components/courses/lesson-kind";

/** One line: what a share holds. */
export function shareCountsLine(summary: ShareSummary): string {
	const c = summary.counts;
	if (summary.kind === "course") return `${c.modules} module${c.modules === 1 ? "" : "s"} · ${c.lessons} lesson${c.lessons === 1 ? "" : "s"} · about ${formatMinutes(c.minutes ?? 0)}`;
	return `${c.cards} card${c.cards === 1 ? "" : "s"}${c.questions !== c.cards ? ` · ${c.questions} questions` : ""}`;
}

export const NOT_SHARED_NOTE = "Not shared: your chats, progress, recaps, background, pace, review history and keys.";

export function ShareKindIcon({ kind, className }: { kind: SharePackage["kind"]; className?: string }) {
	return kind === "course" ? <LibraryIcon className={className} /> : <LayersIcon className={className} />;
}

/** Exactly what travels with a share: a course's modules and lessons, or a
 *  deck's cards (the first few, when there are many). */
export function SharePreview({ pkg, cardLimit = 6 }: { pkg: SharePackage; cardLimit?: number }) {
	if (pkg.kind === "course") {
		return (
			<div data-testid="share-preview" className="space-y-3 font-sans">
				<p className="text-[14px] leading-relaxed"><span className="text-muted-foreground">Goal · </span><span className="font-medium">{pkg.course.goal}</span></p>
				<p className="text-[13.5px] leading-relaxed text-muted-foreground">{pkg.course.summary}</p>
				<ol className="space-y-2.5">
					{pkg.course.modules.map((m, mi) => (
						<li key={m.id} className="rounded-xl border border-[var(--lh-hairline)] bg-background/60 px-3.5 py-2.5">
							<p className="text-[14px] font-semibold leading-snug"><span className="mr-1.5 font-mono text-[11.5px] text-muted-foreground">{String(mi + 1).padStart(2, "0")}</span>{m.title}</p>
							<ul className="mt-1.5 space-y-1">
								{m.lessons.map((l) => (
									<li key={l.id} className="flex items-center gap-2 text-[13px]">
										<LessonKindIcon kind={l.kind} className="size-3.5 shrink-0 text-muted-foreground" />
										<span className="min-w-0 flex-1 truncate">{l.title}</span>
										<span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums">{formatMinutes(l.estMinutes)}</span>
									</li>
								))}
							</ul>
						</li>
					))}
				</ol>
			</div>
		);
	}
	const cards = pkg.deck.cards;
	return (
		<div data-testid="share-preview" className="space-y-2 font-sans">
			<ul className="space-y-2">
				{cards.slice(0, cardLimit).map((card, i) => (
					<li key={i} className="rounded-xl border border-[var(--lh-hairline)] bg-background/60 px-3.5 py-2.5 text-[13.5px]">
						<p className="font-medium leading-snug">{card.cues[0]!.question}</p>
						<p className="mt-1 line-clamp-3 leading-snug text-muted-foreground">{card.cues[0]!.answer}</p>
						{card.cues.length > 1 && <p className="mt-1 text-[12px] text-muted-foreground">+{card.cues.length - 1} more question{card.cues.length === 2 ? "" : "s"}</p>}
					</li>
				))}
			</ul>
			{cards.length > cardLimit && <p className="px-1 text-[13px] text-muted-foreground">and {cards.length - cardLimit} more card{cards.length - cardLimit === 1 ? "" : "s"}</p>}
		</div>
	);
}
