"use client";

import { ActivityIcon } from "lucide-react";
import { ActivitySection, toBlobs, useActivity } from "@/components/activity-dock";

/** The phone's Activity tab: background agents (research, figures, demos,
 *  extractions, plugin workers) as a full-screen list. */
export function PhoneActivityScreen() {
	const { feed } = useActivity();
	const empty = toBlobs(feed).length === 0;
	return (
		<div data-testid="phone-activity" className="flex h-full min-w-0 flex-1 flex-col bg-background">
			<h1 className="px-5 pt-3 pb-3 font-title text-[32px] leading-tight tracking-tight">Activity</h1>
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
