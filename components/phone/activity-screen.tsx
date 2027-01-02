"use client";

import { useRouter } from "next/navigation";
import { ActivityIcon, ChevronLeftIcon } from "lucide-react";
import { ActivitySection, toBlobs, useActivity } from "@/components/activity-dock";
import { ProgressSection } from "@/components/progress/progress-section";

/** The phone's Activity tab: your Progress on top (night plan, group C),
 *  then background agents (research, figures, demos, extractions, plugin
 *  workers) as a list. */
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
			<div className="min-h-0 flex-1 overflow-y-auto pb-[calc(70px+var(--lh-safe-bottom))] phone-land:pb-4">
				<section data-testid="phone-progress" aria-labelledby="phone-progress-title" className="px-4 pb-5">
					<h2 id="phone-progress-title" className="mb-2.5 px-1 font-sans text-[20px] font-semibold tracking-[-0.01em]">Progress</h2>
					<ProgressSection phone />
				</section>
				<ActivitySection phone />
				{empty && (
					<div className="flex flex-col items-center justify-center gap-3 px-10 py-10 text-center text-muted-foreground">
						<ActivityIcon className="size-9 opacity-50" />
						<p className="font-sans text-[17px]">No background agents running.</p>
						<p className="font-sans text-[14px] text-muted-foreground/70">Research, figure and demo agents show up here while they work.</p>
					</div>
				)}
				{/* The Home Screen app has no address bar: the way in to the
				    screen check (public/viewport-check.html). */}
				<div className="flex justify-center px-4 pt-2 pb-4">
					<a href="/viewport-check.html" data-testid="phone-screen-check" className="font-sans text-[13px] text-muted-foreground underline-offset-2 active:underline">Check the screen</a>
				</div>
			</div>
		</div>
	);
}
