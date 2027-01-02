"use client";

import Link from "next/link";
import { ArrowRightIcon, UsersIcon } from "lucide-react";
import { useAccountsOn, useGroups } from "./group-client";

/** Under Progress (PC page and the phone's Activity tab), with accounts on: the way into study groups. */
export function TogetherLink() {
	const accountsOn = useAccountsOn();
	const { groups } = useGroups(accountsOn === true);
	if (!accountsOn) return null;
	const line = !groups ? "Learn a course with friends."
		: groups.length === 0 ? "Learn a course with friends: progress, the same exams, notes."
		: groups.length === 1 ? `${groups[0]!.name} · ${groups[0]!.members} ${groups[0]!.members === 1 ? "person" : "people"}`
		: `${groups.length} groups`;
	return (
		<Link href="/groups" data-testid="progress-together" className="group/together lh-surface mt-3 flex items-center gap-3 rounded-2xl p-4 font-sans transition-colors hover:bg-foreground/[0.03]">
			<span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--lh-accent-soft)] text-[var(--lh-accent-ink)]"><UsersIcon className="size-4" /></span>
			<span className="min-w-0 flex-1">
				<span className="block text-[14px] font-semibold tracking-[-0.01em]">Study together</span>
				<span className="block truncate text-[12.5px] text-muted-foreground">{line}</span>
			</span>
			<ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover/together:translate-x-0.5" />
		</Link>
	);
}
