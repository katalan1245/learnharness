import { strokeWidth, visibleStrokes, type Stroke } from "./strokes.ts";

export interface Offset { x: number; y: number }
export interface Bounds extends Offset { width: number; height: number }
/** Bound only the export raster, never world geometry or the display camera. */
export function exportRaster(bounds: Bounds, pixelRatio: number, imageScale: number): { width: number; height: number } {
  if (![bounds.x, bounds.y, bounds.width, bounds.height, pixelRatio, imageScale].every(Number.isFinite) ||
    bounds.width <= 0 || bounds.height <= 0 || pixelRatio <= 0 || imageScale <= 0 || imageScale > 100) throw new Error("The drawing bounds cannot be exported. Your drawing has been kept.");
  const scale = Math.min(pixelRatio * imageScale / 100, 2000 / bounds.width, 2000 / bounds.height);
  return { width: Math.max(1, Math.min(2000, Math.round(bounds.width * scale))),
    height: Math.max(1, Math.min(2000, Math.round(bounds.height * scale))) };
}
/** Where world (0, 0) shows: a translation plus the zoom. References stay
 * bottom-centered, clear of the zoom buttons, plus the saved pan offset;
 * blank sheets retain their centered origin. */
export const REFERENCE_GAP = 56;
export function viewOrigin(width: number, height: number, pan: Offset, referenceHeight = 0, zoom = 1): Offset {
  return { x: width / 2 + pan.x,
    y: (referenceHeight > 0 ? height - REFERENCE_GAP - referenceHeight * zoom / 2 : height / 2) + pan.y };
}

export const MIN_ZOOM = 0.5, MAX_ZOOM = 2;
/** The − and + buttons step through these. */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(zoom) ? zoom : 1));
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const next = direction > 0 ? ZOOM_STEPS.find(step => step > zoom + 1e-6) : [...ZOOM_STEPS].reverse().find(step => step < zoom - 1e-6);
  return next ?? (direction > 0 ? MAX_ZOOM : MIN_ZOOM);
}
/** A wheel or pinch step: a mouse-wheel click (100 px) is about 10%, and a
 * trackpad pinch (reported with ctrlKey and small deltas) is finer grained. */
export function wheelZoom(zoom: number, deltaY: number, deltaMode: number, pinch: boolean): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return clampZoom(zoom * Math.exp(-pixels * (pinch ? 0.01 : 0.001)));
}
/** The pan that keeps the world point under `anchor` (view pixels) there
 * while the zoom changes. */
export function zoomPan(width: number, height: number, pan: Offset, referenceHeight: number, zoom: number, next: number, anchor: Offset): Offset {
  const origin = viewOrigin(width, height, pan, referenceHeight, zoom);
  const world = { x: (anchor.x - origin.x) / zoom, y: (anchor.y - origin.y) / zoom };
  const base = viewOrigin(width, height, { x: 0, y: 0 }, referenceHeight, next);
  return { x: anchor.x - world.x * next - base.x, y: anchor.y - world.y * next - base.y };
}
export function referenceBounds(width: number, height: number): Bounds {
  return { x: -width / 2, y: -height / 2, width, height };
}
/** Includes round caps and each pressure-dependent segment's full painted extent. */
export function inkBounds(history: readonly Stroke[]): Bounds | undefined {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const stroke of visibleStrokes(history)) {
    for (let i = 0; i < stroke.points.length; i++) {
      const a = stroke.points[Math.max(0, i - 1)]!, b = stroke.points[i]!;
      const radius = strokeWidth(a, b) / 2;
      left = Math.min(left, a.x - radius, b.x - radius); top = Math.min(top, a.y - radius, b.y - radius);
      right = Math.max(right, a.x + radius, b.x + radius); bottom = Math.max(bottom, a.y + radius, b.y + radius);
    }
  }
  return left === Infinity ? undefined : { x: left, y: top, width: right - left, height: bottom - top };
}
/** Independent of camera, viewport, and erased history. Reuse the existing 24px margin. */
export function exportBounds(width: number, height: number, history: readonly Stroke[], padding = 24): Bounds | undefined {
  const ink = inkBounds(history);
  if (!ink) return undefined;
  const reference = referenceBounds(width, height);
  const hasReference = width > 0 && height > 0;
  const x = Math.floor(Math.min(ink.x, hasReference ? reference.x : ink.x) - padding);
  const y = Math.floor(Math.min(ink.y, hasReference ? reference.y : ink.y) - padding);
  const right = Math.ceil(Math.max(ink.x + ink.width, hasReference ? reference.x + width : ink.x + ink.width) + padding);
  const bottom = Math.ceil(Math.max(ink.y + ink.height, hasReference ? reference.y + height : ink.y + ink.height) + padding);
  return { x, y, width: right - x, height: bottom - y };
}
