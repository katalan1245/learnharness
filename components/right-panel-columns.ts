// Pure geometry of the side-by-side right panels: how many fit, how wide each
// is shown, and how a split or a resize changes the widths the learner asked for.

/** The narrowest a panel may get, and the narrowest the main column may get. */
export const PANEL_MIN = 240;
export const MAIN_MIN = 320;

/** Each panel keeps 240 CSS px. The last one sits under the native window
 * controls, so it also keeps the header clearance they need. */
export function panelMinimums(count: number, chromeMinimum = 0): number[] {
	return Array.from({ length: Math.max(0, count) }, (_, index) => index === count - 1 ? Math.max(PANEL_MIN, chromeMinimum) : PANEL_MIN);
}

/** How many of `count` panels can be shown next to a 320 px main column.
 * Always at least one: a single panel keeps its own, older clamping. */
export function columnCapacity(count: number, total: number, chromeMinimum = 0, max = Infinity): number {
	let capacity = Math.max(1, Math.min(count, max));
	while (capacity > 1 && panelMinimums(capacity, chromeMinimum).reduce((sum, width) => sum + width, 0) + MAIN_MIN > total) capacity--;
	return capacity;
}

/** The widths to show for the wanted ones. When the panels ask for more room
 * than the frame has, each gives up the same share of what it has above its
 * minimum, so the main column keeps its 320 px. */
export function panelColumnWidths(wanted: readonly number[], total: number, chromeMinimum = 0, single: (desired: number) => number = desired => desired): number[] {
	if (wanted.length <= 1) return wanted.map(single);
	const minimums = panelMinimums(wanted.length, chromeMinimum);
	const widths = wanted.map((width, index) => Math.max(minimums[index]!, Number.isFinite(width) ? width : minimums[index]!));
	const available = Math.max(0, total - MAIN_MIN);
	const sum = widths.reduce((all, width) => all + width, 0);
	if (sum <= available) return widths;
	const slack = widths.reduce((all, width, index) => all + width - minimums[index]!, 0);
	const excess = sum - available;
	if (slack <= excess) return minimums;
	return widths.map((width, index) => width - (width - minimums[index]!) * excess / slack);
}

/** A new panel beside `target` (before or after it) takes half of its width. */
export function insertColumnWidth(widths: readonly number[], target: number, before: boolean): number[] {
	const half = widths[target]! / 2;
	const next = [...widths];
	next[target] = half;
	next.splice(before ? target : target + 1, 0, half);
	return next;
}

/** A drag on divider `index`: the first divider sits between the main column
 * and the first panel, the others between two panels. Returns the new widths,
 * clamped to the panels' minimums and the main column's. */
export function resizeColumns(widths: readonly number[], index: number, desired: number, total: number, chromeMinimum = 0): number[] {
	const minimums = panelMinimums(widths.length, chromeMinimum);
	const next = [...widths];
	if (index === 0) {
		const rest = widths.slice(1).reduce((sum, width) => sum + width, 0);
		next[0] = Math.max(minimums[0]!, Math.min(desired, total - MAIN_MIN - rest));
		return next;
	}
	const pair = widths[index - 1]! + widths[index]!;
	const width = Math.max(minimums[index]!, Math.min(desired, pair - minimums[index - 1]!));
	next[index] = width;
	next[index - 1] = pair - width;
	return next;
}

/** Where a dragged tab lands over a panel's content: its left or right third
 * opens a new panel on that side, and the middle adds it to that panel. */
export type ColumnDrop = { column: number; side: "before" | "after" | "into" };
export function dropZone(x: number, left: number, width: number, column: number, canSplit: boolean): ColumnDrop {
	if (canSplit && width > 0) {
		const at = (x - left) / width;
		if (at < 1 / 3) return { column, side: "before" };
		if (at > 2 / 3) return { column, side: "after" };
	}
	return { column, side: "into" };
}
