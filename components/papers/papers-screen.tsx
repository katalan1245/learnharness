"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileTextIcon, SearchIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { usePhone } from "@/components/phone/use-phone";
import { ExamShell } from "@/components/exams/exam-shell";
import { PapersList, usePapersAvailable } from "./papers-list";

/** /papers: every PDF you attached, as a page of its own in the main area
 *  (owner 2027-01-02: the sidebar's Papers button should open something,
 *  like Courses and Exams do, not swap the list under it). A paper opens
 *  in its lesson, with the reader at the page you left off. */
export function PapersScreen() {
	const phone = usePhone();
	const router = useRouter();
	const available = usePapersAvailable();
	const [query, setQuery] = useState("");
	return (
		<ExamShell phone={phone} title="Papers" onBack={() => router.push("/")} testid="papers-screen">
			<div className={cn("font-sans", phone ? "px-4 pt-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-8 pt-14 pb-12")}>
				{!phone && <div className="lh-caption mb-2 flex items-center gap-1.5"><FileTextIcon className="size-3.5" />Library</div>}
				{!phone && <h1 className="font-title text-[34px] leading-tight">Papers</h1>}
				<p className={cn("text-[14px] text-muted-foreground", !phone && "mt-1.5")}>Every PDF you attached in a lesson. Open one to read it where you left off, or search inside them.</p>
				{available ? (<>
					<span className="relative mt-5 block">
						<Input data-testid="papers-search" value={query} onChange={(e) => setQuery(e.target.value)}
							placeholder="Search papers, their text, highlights and notes" aria-label="Search papers"
							className="h-10 rounded-xl border-[var(--lh-hairline)] bg-card pl-9 text-[15px] shadow-[var(--lh-shadow-sm)] placeholder:text-muted-foreground/80" />
						<SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground/80" />
					</span>
					<div className="lh-surface mt-4 overflow-hidden rounded-2xl py-1.5">
						<PapersList phone query={query} />
					</div>
				</>) : (
					<p className="mt-6 text-[14px] text-muted-foreground">The paper reader is part of the cloud app. Open LearnHarness on your server to see your papers.</p>
				)}
			</div>
		</ExamShell>
	);
}
