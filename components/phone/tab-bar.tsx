"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ActivityIcon, DumbbellIcon, GraduationCapIcon, MessagesSquareIcon, PlusIcon, SettingsIcon, WaypointsIcon } from "lucide-react";
import { useActivity, toBlobs } from "@/components/activity-dock";
import { useSettingsDialog } from "@/components/settings/settings-dialog-context.ts";
import { cn } from "@/lib/utils";
import { PhoneSheet, SheetRow } from "./sheet";
import { phoneTabOf, type PhoneTab } from "./use-phone";

/** The tab bar's height without the home-indicator inset (iOS standard). */
export const PHONE_TAB_BAR_HEIGHT = 50;

/** The side rail's width when the phone is sideways, without the left inset. */
export const PHONE_RAIL_WIDTH = 64;

/**
 * The phone's bottom tab bar (Phase 6): Sessions · Graph · New · Activity ·
 * Settings. Shown only on the phone home ("/"); pushed screens (a session,
 * a plugin page) hide it and show a back arrow instead. Sideways it becomes
 * a rail on the left edge with the same buttons, stacked
 * (docs/landscape-iphone-plan.md).
 */
export function PhoneTabBar() {
	const router = useRouter();
	const pathname = usePathname();
	const search = useSearchParams();
	const active: PhoneTab | null = pathname === "/" ? phoneTabOf(search) : null;
	const { open: openSettings } = useSettingsDialog();
	const { feed } = useActivity();
	const running = toBlobs(feed).length;
	const [newOpen, setNewOpen] = useState(false);
	const go = (tab: PhoneTab) => router.replace(tab === "sessions" ? "/" : `/?tab=${tab}`, { scroll: false });
	return (
		<>
			<nav
				aria-label="Main"
				data-testid="phone-tab-bar"
				className="lh-phone-tab-bar fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-background/85 backdrop-blur-xl backdrop-saturate-150 phone-land:inset-x-auto phone-land:top-0 phone-land:left-0 phone-land:w-[calc(64px+env(safe-area-inset-left,0px))] phone-land:border-t-0 phone-land:border-r"
			>
				<div className="mx-auto flex h-[50px] max-w-lg items-stretch justify-around px-2 phone-land:h-full phone-land:max-w-none phone-land:flex-col phone-land:justify-center phone-land:gap-1 phone-land:px-0 phone-land:py-2">
					<TabButton label="Sessions" active={active === "sessions"} onClick={() => go("sessions")} testid="phone-tab-sessions">
						<MessagesSquareIcon />
					</TabButton>
					<TabButton label="Graph" active={active === "graph"} onClick={() => go("graph")} testid="phone-tab-graph">
						<WaypointsIcon />
					</TabButton>
					<button
						type="button"
						aria-label="New session"
						data-testid="phone-tab-new"
						onClick={() => setNewOpen(true)}
						className="flex flex-1 items-center justify-center phone-land:max-h-16 phone-land:flex-none phone-land:py-1"
					>
						<span className="flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-transform active:scale-95">
							<PlusIcon className="size-5" strokeWidth={2.4} />
						</span>
					</button>
					<TabButton label="Activity" active={active === "activity"} onClick={() => go("activity")} testid="phone-tab-activity" badge={running}>
						<ActivityIcon />
					</TabButton>
					<TabButton label="Settings" active={false} onClick={() => openSettings()} testid="phone-tab-settings">
						<SettingsIcon />
					</TabButton>
				</div>
			</nav>
			<PhoneSheet open={newOpen} onClose={() => setNewOpen(false)} title="New session" testid="phone-new-sheet">
				<div className="pb-3">
					<SheetRow
						testid="phone-new-teaching"
						icon={<GraduationCapIcon />}
						label="Teaching"
						detail="Learn something new, step by step"
						onClick={() => { setNewOpen(false); router.push("/chat/new"); }}
					/>
					<SheetRow
						testid="phone-new-practice"
						icon={<DumbbellIcon />}
						label="Practice"
						detail="Solve problems on what you know"
						onClick={() => { setNewOpen(false); router.push("/chat/new?mode=practice"); }}
					/>
				</div>
			</PhoneSheet>
		</>
	);
}

function TabButton({ label, active, onClick, children, testid, badge = 0 }: {
	label: string; active: boolean; onClick: () => void; children: React.ReactNode; testid: string; badge?: number;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			data-testid={testid}
			aria-current={active ? "page" : undefined}
			className={cn(
				"relative flex flex-1 flex-col items-center justify-center gap-0.5 pt-1 transition-colors [&_svg]:size-[22px] phone-land:max-h-16 phone-land:pt-0",
				active ? "text-foreground" : "text-muted-foreground/80",
			)}
		>
			<span className="relative">
				{children}
				{badge > 0 && (
					<span className="absolute -top-1 -right-2.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground tabular-nums">
						{badge}
					</span>
				)}
			</span>
			<span className="font-sans text-[10.5px] font-medium">{label}</span>
		</button>
	);
}
