"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { FolderIcon, FolderInputIcon, Trash2Icon, HomeIcon } from "lucide-react";
import type { SourceFolder } from "@/src/core";
import { PhoneSheet, SheetRow } from "./sheet";

const LONG_PRESS_MS = 480;
const MOVE_TOLERANCE = 10;

/**
 * Long-press for touch (iOS Safari sends no contextmenu on long-press).
 * Fires `onLongPress` with the pressed element after a still hold; the
 * click that follows the release is swallowed via `consumeClick()`.
 * Without a callback it is inert (desktop rows).
 */
export function usePhoneLongPress(onLongPress?: (anchor: HTMLElement) => void) {
	const timer = useRef<number | null>(null);
	const origin = useRef<{ x: number; y: number } | null>(null);
	const fired = useRef(false);
	const cancel = () => {
		if (timer.current !== null) window.clearTimeout(timer.current);
		timer.current = null;
	};
	const consumeClick = useCallback(() => {
		const was = fired.current;
		fired.current = false;
		return was;
	}, []);
	if (!onLongPress) return { handlers: {}, consumeClick };
	return {
		consumeClick,
		handlers: {
			onTouchStart(e: React.TouchEvent<HTMLElement>) {
				const t = e.touches[0];
				if (!t) return;
				fired.current = false;
				origin.current = { x: t.clientX, y: t.clientY };
				const el = e.currentTarget;
				cancel();
				timer.current = window.setTimeout(() => {
					fired.current = true;
					timer.current = null;
					navigator.vibrate?.(8);
					onLongPress(el);
				}, LONG_PRESS_MS);
			},
			onTouchMove(e: React.TouchEvent<HTMLElement>) {
				const t = e.touches[0], o = origin.current;
				if (!t || !o) return;
				if (Math.abs(t.clientX - o.x) > MOVE_TOLERANCE || Math.abs(t.clientY - o.y) > MOVE_TOLERANCE) cancel();
			},
			onTouchEnd: cancel,
			onTouchCancel: cancel,
		},
	};
}

const ACTION_WIDTH = 76;

/**
 * Swipe a session row left to reveal Move and Delete (iOS Mail-style).
 * Vertical scrolling wins when the gesture starts vertical.
 */
export function PhoneSessionSwipe({ children, onMove, onDelete }: { children: ReactNode; onMove?: () => void; onDelete: () => void }) {
	const width = ACTION_WIDTH * (onMove ? 2 : 1);
	const [offset, setOffset] = useState(0);
	const [dragging, setDragging] = useState(false);
	const gesture = useRef<{ x: number; y: number; base: number; axis: "x" | "y" | null } | null>(null);
	const close = () => setOffset(0);
	return (
		<div className="relative overflow-hidden" data-testid="phone-swipe-row">
			<div className="absolute inset-y-0 right-0 flex" style={{ width }} aria-hidden={offset === 0}>
				{onMove && (
					<button type="button" tabIndex={offset === 0 ? -1 : 0} data-testid="phone-swipe-move"
						onClick={() => { close(); onMove(); }}
						className="flex flex-1 flex-col items-center justify-center gap-1 bg-muted-foreground/25 text-[12px] font-medium text-foreground">
						<FolderInputIcon className="size-5" />Move
					</button>
				)}
				<button type="button" tabIndex={offset === 0 ? -1 : 0} data-testid="phone-swipe-delete"
					onClick={() => { close(); onDelete(); }}
					className="flex flex-1 flex-col items-center justify-center gap-1 bg-destructive text-[12px] font-medium text-white">
					<Trash2Icon className="size-5" />Delete
				</button>
			</div>
			<div
				className="relative bg-background"
				style={{ transform: `translateX(${offset}px)`, transition: dragging ? "none" : "transform 220ms cubic-bezier(.2,.8,.2,1)", touchAction: "pan-y" }}
				onClickCapture={(e) => { if (offset !== 0) { e.preventDefault(); e.stopPropagation(); close(); } }}
				onTouchStart={(e) => {
					const t = e.touches[0];
					if (t) gesture.current = { x: t.clientX, y: t.clientY, base: offset, axis: null };
				}}
				onTouchMove={(e) => {
					const g = gesture.current, t = e.touches[0];
					if (!g || !t) return;
					const dx = t.clientX - g.x, dy = t.clientY - g.y;
					if (g.axis === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) g.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
					if (g.axis !== "x") return;
					setDragging(true);
					setOffset(Math.min(0, Math.max(-width - 24, g.base + dx)));
				}}
				onTouchEnd={() => {
					const g = gesture.current;
					gesture.current = null;
					setDragging(false);
					if (!g || g.axis !== "x") return;
					setOffset((o) => (o < -width / 2 ? -width : 0));
				}}
			>
				{children}
			</div>
		</div>
	);
}

/** Pick a folder to move a session into (touch has no drag-and-drop). */
/** Folders as an indented tree, each level sorted by name: the order both
 *  "Move to folder" pickers (phone sheet, desktop menu) list them in. */
export function orderedFolders(folders: readonly SourceFolder[]): { folder: SourceFolder; depth: number }[] {
	const ordered: { folder: SourceFolder; depth: number }[] = [];
	const walk = (parentId: string | null, depth: number) => {
		for (const folder of folders.filter((f) => f.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name))) {
			ordered.push({ folder, depth });
			walk(folder.id, depth + 1);
		}
	};
	walk(null, 0);
	return ordered;
}

export function PhoneMoveSheet({ open, folders, current, onPick, onClose }: {
	open: boolean;
	folders: readonly SourceFolder[];
	current: string | null;
	onPick: (parentId: string | null) => void;
	onClose: () => void;
}) {
	const ordered = orderedFolders(folders);
	return (
		<PhoneSheet open={open} onClose={onClose} title="Move to folder" testid="phone-move-sheet">
			<div className="max-h-[60dvh] overflow-y-auto pb-3">
				<SheetRow testid="phone-move-root" icon={<HomeIcon />} label="No folder" detail={current === null ? "Current" : undefined} onClick={() => onPick(null)} />
				{ordered.map(({ folder, depth }) => (
					<div key={folder.id} style={{ paddingLeft: depth * 18 }}>
						<SheetRow testid={`phone-move-${folder.id}`} icon={<FolderIcon />} label={folder.name}
							detail={current === folder.id ? "Current" : undefined} onClick={() => onPick(folder.id)} />
					</div>
				))}
			</div>
		</PhoneSheet>
	);
}

/** Long-press for any wrapped row (folder rows); inert when disabled. */
export function PhoneLongPressArea({ enabled, onLongPress, children }: { enabled: boolean; onLongPress: (anchor: HTMLElement) => void; children: ReactNode }) {
	const press = usePhoneLongPress(enabled ? onLongPress : undefined);
	if (!enabled) return <>{children}</>;
	return (
		<div {...press.handlers} className="select-none [-webkit-touch-callout:none]"
			onClickCapture={(e) => { if (press.consumeClick()) { e.preventDefault(); e.stopPropagation(); } }}>
			{children}
		</div>
	);
}
