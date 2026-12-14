"use client";

import { Loader2Icon, MicIcon, SquareIcon } from "lucide-react";
import type { Dictation } from "@/components/dictation";
import { useSettingsDialog } from "@/components/settings/settings-dialog";
import { cn } from "@/lib/utils";

/**
 * The composer-row mic for phones (Phase 6): one tap starts dictation, the
 * same tap stops it. The level meter shows in the row above the composer
 * while recording. Hidden at desktop widths (the stats row's Dictate bar).
 */
export function PhoneMicButton({ dictation, disabled = false }: { dictation: Dictation; disabled?: boolean }) {
	const { open: openSettings } = useSettingsDialog();
	const { active, phase, error, toggle, blocked, setupRow, clearError } = dictation;
	const row = setupRow ?? null;
	return (
		<button
			type="button"
			data-testid="phone-mic"
			aria-label={active ? "Stop dictation" : error ? `Dictation failed: ${error}` : "Start dictation"}
			disabled={disabled || blocked || phase === "stopping"}
			onClick={() => {
				if (!active && row) { clearError(); openSettings("keys", row); return; }
				toggle();
			}}
			className={cn(
				"flex size-10 shrink-0 items-center justify-center rounded-full transition-colors md:hidden disabled:opacity-40",
				active ? "bg-destructive/15 text-destructive" : error ? "text-destructive/80 active:bg-accent" : "text-muted-foreground active:bg-accent",
			)}
		>
			{phase === "stopping" || phase === "connecting" ? <Loader2Icon className="size-5 animate-spin" />
				: active ? <SquareIcon className="size-4 fill-current" /> : <MicIcon className="size-5" />}
		</button>
	);
}
