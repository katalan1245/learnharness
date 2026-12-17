"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeftIcon } from "lucide-react";

/** True once the app has navigated client-side at least once in this tab:
 *  only then does browser "back" stay inside the app. */
let navigatedInApp = false;

/** Mounted once (AppShell): marks client-side navigations. */
export function useTrackInAppNavigation() {
	const pathname = usePathname();
	const first = useRef(pathname);
	useEffect(() => {
		if (pathname !== first.current) navigatedInApp = true;
	}, [pathname]);
}

/**
 * Phone back arrow (Phase 6). Takes the place of the sidebar toggle at the
 * start of every top bar on phones: a pushed screen (a session, a plugin
 * page) returns to where it came from, or to the Sessions tab when it was
 * opened directly (home-screen launch, a shared link). Absent on the tabs.
 */
export function PhoneBackButton() {
	const pathname = usePathname();
	const router = useRouter();
	if (pathname === "/") return null;
	return (
		<button
			type="button"
			aria-label="Back"
			data-testid="phone-back"
			onClick={() => {
				if (navigatedInApp) router.back();
				else router.push("/");
			}}
			className="lh-no-drag -ml-1.5 flex size-10 shrink-0 items-center justify-center rounded-full text-foreground transition-colors active:bg-accent"
		>
			<ChevronLeftIcon className="size-6" strokeWidth={2} />
		</button>
	);
}
