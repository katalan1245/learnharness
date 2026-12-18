"use client";

import { createContext, useContext, type ReactNode } from "react";
import { BookOpenIcon } from "lucide-react";
import { isUploadedPdf, paperName } from "@/components/papers/paper-client";

/** A lesson's "open this paper" (components/chat.tsx). Absent outside a
 *  cloud lesson: PDF chips then stay plain, as before the reader. */
export const PaperOpenContext = createContext<((path: string, page?: number) => void) | null>(null);

export function usePaperOpener() {
	return useContext(PaperOpenContext);
}

/** A file chip in the transcript: uploaded PDFs open in the paper reader. */
export function TranscriptPathChip({ path, plain }: { path: string; plain: ReactNode }) {
	const open = usePaperOpener();
	if (!open || !isUploadedPdf(path)) return plain;
	return (
		<button type="button" data-testid="paper-chip" onClick={() => open(path)} title={`Open ${paperName(path)}`}
			className="inline-flex max-w-full items-center gap-1 rounded border border-primary/40 bg-muted/50 px-1.5 py-0.5 align-middle text-sm hover:bg-accent active:bg-accent">
			<BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0" />
			<span className="min-w-0 truncate">{paperName(path)}</span>
			<span className="shrink-0 text-xs text-muted-foreground">· Open</span>
		</button>
	);
}
