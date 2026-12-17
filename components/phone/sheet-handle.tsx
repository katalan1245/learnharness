"use client";

import { useRef } from "react";

/** The grabber + optional title. Dragging it down far enough closes. */
export function SheetHandle({ title, onClose }: { title?: string; onClose: () => unknown }) {
	const start = useRef<{ y: number; frame: HTMLElement } | null>(null);
	return (
		<div
			data-sheet-handle=""
			className="shrink-0 touch-none select-none"
			onPointerDown={(e) => {
				const frame = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-phone-sheet],[data-host-frame]");
				if (!frame) return;
				start.current = { y: e.clientY, frame };
				try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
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
				if (dy > 90) {
					s.frame.style.transform = "translateY(100%)";
					window.setTimeout(() => {
						onClose();
						// A dialog may refuse to close (busy, unsaved): slide back.
						window.setTimeout(() => { if (s.frame.isConnected) s.frame.style.transform = ""; }, 120);
					}, 160);
				}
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
