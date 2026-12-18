"use client";

import { useRef, type Dispatch, type PointerEvent, type RefObject, type SetStateAction } from "react";
import { zoomedGraphView, type Viewport } from "@/components/pan-zoom";

/**
 * Pointer gestures for a pan/zoom viewport (the plan popup and the media
 * overlay share them). One pointer pans — only while zoomed past the fit
 * floor. Two pointers pinch (touch, Phase 6): zoom about their midpoint and
 * pan as the midpoint moves. Lifting one finger of a pinch hands the pan to
 * the other. A press on a link (the plan's node links) may still pan; a
 * link that was dragged is not followed: clicks check wasDragged(). Returns
 * the four handlers for the viewport element, and wasDragged.
 */
export function usePointerPanZoom({
	viewportRef, view, setView, fitZoom, box, size, setPanning, onAdjust,
}: {
	viewportRef: RefObject<HTMLElement | null>;
	view: Viewport;
	setView: Dispatch<SetStateAction<Viewport>>;
	fitZoom: number;
	box: { w: number; h: number };
	size: { w: number; h: number };
	setPanning: (panning: boolean) => void;
	/** The user moved the view (pan or pinch) — fit no longer follows resizes. */
	onAdjust: () => void;
}) {
	const atFloor = view.zoom <= fitZoom + 1e-9;
	const dragRef = useRef<{ px: number; py: number; x: number; y: number; moved: boolean; link: Element | null } | null>(null);
	const draggedLinkRef = useRef<Element | null>(null);
	const pointersRef = useRef(new Map<number, { x: number; y: number }>());
	const pinchRef = useRef<{ dist: number; mx: number; my: number } | null>(null);
	const pinchState = () => {
		const [a, b] = [...pointersRef.current.values()];
		if (!a || !b) return null;
		const rect = viewportRef.current?.getBoundingClientRect();
		return {
			dist: Math.hypot(a.x - b.x, a.y - b.y),
			mx: (a.x + b.x) / 2 - (rect?.left ?? 0),
			my: (a.y + b.y) / 2 - (rect?.top ?? 0),
		};
	};
	const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		const target = e.target as Element;
		if (target.closest("button")) return;
		draggedLinkRef.current = null;
		const link = target.closest("a");
		pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		// Capture on the link so a stationary click still targets it; its
		// pointer events bubble to the viewport like any other pan.
		try { (link ?? e.currentTarget).setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
		if (pointersRef.current.size === 2) {
			dragRef.current = null;
			pinchRef.current = pinchState();
			setPanning(true);
			return;
		}
		// At fit there is nothing to pan, but a drag still isn't a link click.
		if (atFloor && !link) return;
		dragRef.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y, moved: false, link };
		if (atFloor) return;
		setPanning(true);
		e.currentTarget.classList.add("cursor-grabbing");
	};
	const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		const prev = pinchRef.current;
		if (prev) {
			const next = pinchState();
			if (!next || !prev.dist || !next.dist) return;
			pinchRef.current = next;
			onAdjust();
			setView((v) => {
				const zoomed = zoomedGraphView(v, next.dist / prev.dist, fitZoom, { x: next.mx, y: next.my }, box, size);
				return zoomed.zoom <= fitZoom + 1e-9 ? zoomed : { ...zoomed, x: zoomed.x + next.mx - prev.mx, y: zoomed.y + next.my - prev.my };
			});
			return;
		}
		const d = dragRef.current;
		if (!d) return;
		if (d.link && !d.moved && e.clientX === d.px && e.clientY === d.py) return;
		d.moved = true;
		setView((v) =>
			v.zoom <= fitZoom + 1e-9 ? v : { ...v, x: d.x + (e.clientX - d.px), y: d.y + (e.clientY - d.py) },
		);
	};
	const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
		pointersRef.current.delete(e.pointerId);
		if (pinchRef.current) {
			pinchRef.current = null;
			const [rest] = [...pointersRef.current.values()];
			dragRef.current = rest ? { px: rest.x, py: rest.y, x: view.x, y: view.y, moved: true, link: null } : null;
			if (!rest) setPanning(false);
			return;
		}
		const d = dragRef.current;
		if (d) {
			dragRef.current = null;
			if (d.moved) {
				draggedLinkRef.current = d.link;
				if (!atFloor) onAdjust();
			}
		}
		setPanning(false);
		e.currentTarget.classList.remove("cursor-grabbing");
	};
	/** True once for a link that was just dragged: its click must not follow it. */
	const wasDragged = (el: Element) => {
		if (draggedLinkRef.current !== el) return false;
		draggedLinkRef.current = null;
		return true;
	};
	return { handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp }, wasDragged };
}
