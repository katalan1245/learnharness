"use client";

import { useEffect, useState } from "react";
import { MicIcon } from "lucide-react";
import { useDictationActive } from "@/components/dictation-state";
import { stopActiveDictation } from "@/components/dictation";

/** How often the sign checks whether the recording's own Stop is in sight. */
export const SIGN_CHECK_MS = 400;

/** Is this Stop button really where the learner can press it: on screen,
 *  and not covered by a dialog, a full-page view or another panel? */
export function stopInSight(button: Element | null, win: Pick<Window, "innerWidth" | "innerHeight"> & { document: Document } = window): boolean {
	if (!button) return false;
	const r = button.getBoundingClientRect();
	if (r.width === 0 || r.height === 0) return false;
	const x = r.left + r.width / 2, y = r.top + r.height / 2;
	if (x < 0 || y < 0 || x > win.innerWidth || y > win.innerHeight) return false;
	const top = win.document.elementFromPoint?.(x, y);
	return !!top && (top === button || button.contains(top));
}

/**
 * While dictating, the composer's bar holds the Stop button. When that
 * button can't be seen (a dialog or full-page view covers it, the message
 * box is hidden, or it scrolled away), this floating sign keeps a Stop in
 * reach. Stop here ends the recording the same way: the words are kept.
 */
export function RecordingSign() {
	const active = useDictationActive();
	const [hidden, setHidden] = useState(false);
	useEffect(() => {
		if (!active) { setHidden(false); return; }
		const check = () => setHidden(!stopInSight(document.querySelector('[data-testid="dictation-bar"] [data-testid="dictation-toggle"]')));
		check();
		const id = setInterval(check, SIGN_CHECK_MS);
		return () => clearInterval(id);
	}, [active]);
	if (!active || !hidden) return null;
	return (
		<div role="status" aria-live="polite" data-testid="recording-sign"
			className="fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 z-[70] flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--lh-hairline)] bg-card py-1 pr-1 pl-3 text-[13px] font-medium text-foreground shadow-[var(--lh-shadow-md,0_8px_24px_-8px_rgb(0_0_0/0.35))]">
			<span className="size-2 animate-pulse rounded-full bg-destructive" aria-hidden />
			Recording
			<button type="button" data-testid="recording-sign-stop" aria-label="Stop dictation"
				// Keep focus where the learner was typing.
				onMouseDown={(e) => e.preventDefault()}
				onClick={() => stopActiveDictation()}
				className="flex h-7 items-center gap-1.5 rounded-full bg-destructive/10 px-3 text-destructive transition-colors hover:bg-destructive/20">
				<MicIcon className="size-3.5" />Stop
			</button>
		</div>
	);
}
