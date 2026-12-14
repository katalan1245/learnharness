"use client";

import { useId, useRef, type ReactNode } from "react";
import { HostDialog } from "@/components/host-dialog";
import { cn } from "@/lib/utils";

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
}: {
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
	return (
		<HostDialog
			open={open}
			layerId={layerId}
			ownerId={null}
			onClose={() => { onClose(); return "closed"; }}
			aria-label={title ?? "Sheet"}
			frame={<div data-phone-sheet="" data-phone-full={full ? "" : undefined} data-testid={testid}
				className={cn("lh-phone-sheet flex flex-col bg-card text-foreground", className)} />}
			backdropProps={{ className: "lh-phone-sheet-backdrop fixed inset-0 z-50 flex items-end bg-black/45", "data-testid": testid ? `${testid}-backdrop` : undefined }}
		>
			<SheetHandle title={title} onClose={onClose} />
			{children}
		</HostDialog>
	);
}

/** The grabber + optional title. Dragging it down far enough closes. */
export function SheetHandle({ title, onClose }: { title?: string; onClose: () => void }) {
	const start = useRef<{ y: number; frame: HTMLElement } | null>(null);
	return (
		<div
			data-sheet-handle=""
			className="shrink-0 touch-none select-none"
			onPointerDown={(e) => {
				const frame = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-phone-sheet],[data-host-frame]");
				if (!frame) return;
				start.current = { y: e.clientY, frame };
				(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
				frame.style.transition = "none";
			}}
			onPointerMove={(e) => {
				const s = start.current;
				if (!s) return;
				const dy = Math.max(0, e.clientY - s.y);
				s.frame.style.transform = `translateY(${dy}px)`;
			}}
			onPointerUp={(e) => {
				const s = start.current;
				start.current = null;
				if (!s) return;
				const dy = Math.max(0, e.clientY - s.y);
				s.frame.style.transition = "transform 200ms cubic-bezier(.2,.8,.2,1)";
				if (dy > 90) { s.frame.style.transform = "translateY(100%)"; window.setTimeout(onClose, 160); }
				else s.frame.style.transform = "";
			}}
			onPointerCancel={() => {
				const s = start.current;
				start.current = null;
				if (s) { s.frame.style.transform = ""; s.frame.style.transition = ""; }
			}}
		>
			<div className="mx-auto mt-2 mb-1 h-1.5 w-10 rounded-full bg-muted-foreground/35" aria-hidden="true" />
			{title && <h2 className="px-5 pt-1 pb-3 text-center font-sans text-[17px] font-semibold tracking-tight">{title}</h2>}
		</div>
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
