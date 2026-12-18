"use client";

import { useRouter } from "next/navigation";
import { ActivityIcon, ChevronLeftIcon } from "lucide-react";
import { ActivitySection, toBlobs, useActivity } from "@/components/activity-dock";

/** The phone's Activity tab: background agents (research, figures, demos,
 *  extractions, plugin workers) as a full-screen list. */
export function PhoneActivityScreen() {
	const router = useRouter();
	const { feed } = useActivity();
	const empty = toBlobs(feed).length === 0;
	return (
		<div data-testid="phone-activity" className="flex h-full min-w-0 flex-1 flex-col bg-background">
			{/* Activity opens from the Sessions header (it gave its tab to Courses). */}
			<div className="flex items-center gap-1 px-2 pt-3 pb-3">
				<button type="button" aria-label="Back to Sessions" data-testid="activity-back" onClick={() => router.replace("/", { scroll: false })}
					className="flex size-10 items-center justify-center rounded-full active:bg-accent">
					<ChevronLeftIcon className="size-6" />
				</button>
				<h1 className="font-title text-[32px] leading-tight tracking-tight">Activity</h1>
			</div>
			<ActivitySection phone />
			{empty && (
				<div className="flex flex-1 flex-col items-center justify-center gap-3 px-10 pb-16 text-center text-muted-foreground">
					<ActivityIcon className="size-9 opacity-50" />
					<p className="font-sans text-[17px]">No background agents running.</p>
					<p className="font-sans text-[14px] text-muted-foreground/70">Research, figure and demo agents show up here while they work.</p>
				</div>
			)}
		</div>
	);
}
