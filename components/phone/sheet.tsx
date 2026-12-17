"use client";

import { useId, useRef, type ReactNode } from "react";
import { HostDialog } from "@/components/host-dialog";
import { cn } from "@/lib/utils";
import { SheetHandle } from "./sheet-handle";

export { SheetHandle };

/**
 * iOS-style bottom sheet for the phone layout (Phase 6): rounded top,
 * grabber, safe-area padding, swipe down (on the grabber or header) or tap
 * the dimmed backdrop to close. Built on HostDialog so focus, Escape and
 * layering behave exactly like every other dialog in the app.
 */
export function PhoneSheet({
	open,
	onClose,
	title,
	full = false,
	testid,
	children,
	className,
	focusFields = true,
}: {
	/** false: open with focus on the sheet itself, never in a text field
	 *  (no keyboard until the person taps one). */
	focusFields?: boolean;
	open: boolean;
	onClose: () => void;
	title?: string;
	/** Full height (pushed-page feel) instead of content height. */
	full?: boolean;
	testid?: string;
	children: ReactNode;
	className?: string;
}) {
	const layerId = useId();
	const bodyRef = useRef<HTMLDivElement>(null);
	return (
		<HostDialog
			open={open}
			layerId={layerId}
			ownerId={null}
			onClose={() => { onClose(); return "closed"; }}
			aria-label={title ?? "Sheet"}
			initialFocusRef={focusFields ? undefined : bodyRef}
			frame={<div data-phone-sheet="" data-phone-full={full ? "" : undefined} data-testid={testid}
				className={cn("lh-phone-sheet flex flex-col bg-card text-foreground", className)} />}
			backdropProps={{ className: "lh-phone-sheet-backdrop fixed inset-0 z-50 flex items-end bg-black/45", "data-testid": testid ? `${testid}-backdrop` : undefined }}
		>
			{focusFields ? <>
				<SheetHandle title={title} onClose={onClose} />
				{children}
			</> : <div ref={bodyRef} tabIndex={-1} className="flex min-h-0 flex-col outline-none">
				<SheetHandle title={title} onClose={onClose} />
				{children}
			</div>}
		</HostDialog>
	);
}

/** One big, tappable row in a sheet (≥ 52 px). */
export function SheetRow({
	icon,
	label,
	detail,
	onClick,
	destructive = false,
	testid,
}: {
	icon?: ReactNode;
	label: ReactNode;
	detail?: ReactNode;
	onClick: () => void;
	destructive?: boolean;
	testid?: string;
}) {
	return (
		<button
			type="button"
			data-testid={testid}
			onClick={onClick}
			className={cn(
				"flex min-h-13 w-full items-center gap-3.5 px-5 py-3 text-left font-sans text-[17px] transition-colors active:bg-accent",
				destructive ? "text-destructive" : "text-foreground",
			)}
		>
			{icon && <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-foreground [&_svg]:size-[18px]">{icon}</span>}
			<span className="min-w-0 flex-1">
				<span className="block truncate">{label}</span>
				{detail && <span className="block truncate text-[13px] text-muted-foreground">{detail}</span>}
			</span>
		</button>
	);
}
