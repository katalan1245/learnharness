"use client";

import { ChevronLeftIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { SidebarToggle } from "@/components/sidebar";

/** Page frame for the exam screens: on the phone a pushed screen with a back
 *  arrow (and an optional right-hand slot, such as the clock); on the PC a
 *  centered column with the sidebar's reopen control. */
export function ExamShell({ phone, title, onBack, right, footer, children, testid }: {
	phone: boolean; title?: string; onBack: () => void; right?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode; testid?: string;
}) {
	return (
		<div data-testid={testid} className="relative flex h-dvh min-w-0 flex-1 flex-col bg-background">
			{!phone && <div className="absolute left-3 top-2 z-10"><SidebarToggle /></div>}
			{phone ? (
				<div className="flex h-12 shrink-0 items-center gap-1 border-b border-[var(--lh-hairline)] px-1.5 pt-[env(safe-area-inset-top)] box-content phone-land:pl-[max(env(safe-area-inset-left),6px)]">
					<button type="button" aria-label="Back" data-testid="exam-back" onClick={onBack} className="flex size-10 shrink-0 items-center justify-center rounded-full active:bg-accent">
						<ChevronLeftIcon className="size-6" />
					</button>
					<span className="min-w-0 flex-1 truncate font-title text-[17px]">{title}</span>
					{right && <div className="shrink-0 pr-2">{right}</div>}
				</div>
			) : right ? (
				<div className="pointer-events-none absolute right-4 top-3 z-10"><div className="pointer-events-auto">{right}</div></div>
			) : null}
			<div className="min-h-0 flex-1 overflow-y-auto">
				<div className={cn(!phone && "mx-auto w-full max-w-[46rem]", phone && "phone-land:mx-auto phone-land:max-w-[40rem]")}>{children}</div>
			</div>
			{footer && (
				<div className={cn("shrink-0 border-t border-[var(--lh-hairline)] bg-background/95 backdrop-blur", phone ? "px-4 pt-2.5 pb-[calc(10px+env(safe-area-inset-bottom))]" : "px-8 py-3")}>
					<div className={cn(!phone && "mx-auto w-full max-w-[46rem]", phone && "phone-land:mx-auto phone-land:max-w-[40rem]")}>{footer}</div>
				</div>
			)}
		</div>
	);
}
