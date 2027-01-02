"use client";

import Link from "next/link";
import { ArrowRightIcon, ClipboardCheckIcon } from "lucide-react";
import { useExams } from "./exam-client";

/** Under Progress (PC page and the phone's Activity tab): the way into
 *  Exams, with the open weak spots and the last score. */
export function ExamsLink() {
	const { list } = useExams();
	const open = list?.weakSpots.filter((s) => !s.resolvedAt).length ?? 0;
	const lastMarked = list?.exams.find((e) => e.score !== undefined);
	const line = !list ? "Timed tests on your courses and papers."
		: open ? `${open} weak spot${open === 1 ? "" : "s"} to review${lastMarked ? ` · last score ${lastMarked.score}` : ""}`
		: lastMarked ? `Last score ${lastMarked.score} on ${lastMarked.source.title}`
		: "Test yourself on a course or a paper.";
	return (
		<Link href="/exams" data-testid="progress-exams" className="group/exams lh-surface mt-3 flex items-center gap-3 rounded-2xl p-4 font-sans transition-colors hover:bg-foreground/[0.03]">
			<span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><ClipboardCheckIcon className="size-4" /></span>
			<span className="min-w-0 flex-1">
				<span className="block text-[14px] font-semibold tracking-[-0.01em]">Exams</span>
				<span className="block truncate text-[12.5px] text-muted-foreground">{line}</span>
			</span>
			<ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/exams:translate-x-0.5" />
		</Link>
	);
}
