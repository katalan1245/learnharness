"use client";

import { TrendingUpIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePhone } from "@/components/phone/use-phone";
import { usePhoneTabRedirect } from "@/components/phone/tab-redirect";
import { SidebarToggle } from "@/components/sidebar";
import { ProgressSection } from "./progress-section";

/** /progress: the PC's Progress page (the phone shows it atop Activity). */
export function ProgressPage() {
	const phone = usePhone();
	usePhoneTabRedirect(phone, "activity");
	return (
		<div data-testid="progress-screen" className="relative flex h-dvh min-w-0 flex-1 flex-col overflow-hidden bg-background">
			{!phone && <div aria-hidden="true" className="lh-aurora pointer-events-none absolute inset-x-0 top-0 h-80" />}
			<div className={cn("relative min-h-0 flex-1 overflow-y-auto", phone ? "px-4 pt-4 pb-[calc(24px+env(safe-area-inset-bottom))]" : "px-10 pt-14 pb-12")}>
				<div className={cn(!phone && "mx-auto w-full max-w-4xl")}>
					<div className="mb-5">
						{!phone && <div className="lh-caption mb-2 flex items-center gap-1.5"><TrendingUpIcon className="size-3.5" />Study</div>}
						<h1 className={cn("font-title leading-tight", phone ? "text-[30px]" : "text-[34px]")}>Progress</h1>
						<p className="mt-1.5 font-sans text-[14px] text-muted-foreground">Active time in lessons, practice, reviews, papers and videos, from every device.</p>
					</div>
					<ProgressSection phone={phone} />
				</div>
			</div>
			{!phone && <div className="absolute left-3 top-2"><SidebarToggle /></div>}
		</div>
	);
}
