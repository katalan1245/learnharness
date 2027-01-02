"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { PhoneTab } from "./use-phone";

/**
 * The PC pages that are tabs on the phone (/progress is the top of Activity,
 * /courses is the Courses tab). On the phone those pages have no tab bar and
 * no back arrow, and the Home Screen app has no browser Back, so landing on
 * one (a reminder's tap opens /progress) was a dead end. On the phone they
 * hand over to the tab instead, replacing the history entry.
 */
export function usePhoneTabRedirect(phone: boolean, tab: Exclude<PhoneTab, "sessions">) {
	const router = useRouter();
	useEffect(() => {
		if (phone) router.replace(`/?tab=${tab}`, { scroll: false });
	}, [phone, tab, router]);
}
