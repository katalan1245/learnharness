import assert from "node:assert/strict";
import { it } from "node:test";
import { columnCapacity, dropZone, insertColumnWidth, MAIN_MIN, panelColumnWidths, panelMinimums, resizeColumns } from "../components/right-panel-columns";
import { parseLayout, tidyLayout } from "../electron/right-panel-layout-codec.cjs";

const a = ["plugin", "x", "a"] as const, b = ["plugin", "x", "b"] as const, c = ["plugin", "x", "c"] as const;
const structure = ["session-structure"] as const;
const sum = (items: readonly number[]) => items.reduce((all, item) => all + item, 0);

it("each panel keeps 240px and the last one the window controls' clearance", () => {
	assert.deepEqual(panelMinimums(3), [240, 240, 240]);
	assert.deepEqual(panelMinimums(2, 300), [240, 300]);
});

it("only as many panels show as fit beside a 320px main column, and at least one", () => {
	assert.equal(columnCapacity(3, 1400), 3);
	assert.equal(columnCapacity(3, 320 + 480), 2);
	assert.equal(columnCapacity(3, 320 + 479), 1);
	assert.equal(columnCapacity(3, 200), 1);
	assert.equal(columnCapacity(3, 1400, 0, 1), 1, "the phone shows one");
	assert.equal(columnCapacity(0, 1400), 1);
});

it("panels get the widths they ask for when there is room", () => {
	assert.deepEqual(panelColumnWidths([300, 400], 1400), [300, 400]);
	assert.deepEqual(panelColumnWidths([100, 400], 1400), [240, 400], "never below the minimum");
});

it("squeezed panels give up the same share above their minimums and keep the main column", () => {
	const widths = panelColumnWidths([440, 640], 1000);
	assert.equal(Math.round(sum(widths)), 1000 - MAIN_MIN);
	assert.ok(Math.abs((widths[0]! - 240) / 200 - (widths[1]! - 240) / 400) < 1e-9);
	assert.deepEqual(panelColumnWidths([440, 640], 700), [240, 240], "no slack left: all at minimum");
});

it("one panel keeps its own older clamp", () => {
	assert.deepEqual(panelColumnWidths([500], 900, 0, desired => Math.min(desired, 400)), [400]);
});

it("a new panel takes half of the panel it splits", () => {
	assert.deepEqual(insertColumnWidth([600, 400], 0, false), [300, 300, 400]);
	assert.deepEqual(insertColumnWidth([600, 400], 1, true), [600, 200, 200]);
});

it("dividers: the first widens the first panel into the main column, the others trade between two panels", () => {
	assert.deepEqual(resizeColumns([300, 300], 0, 500, 1400), [500, 300]);
	assert.deepEqual(resizeColumns([300, 300], 0, 2000, 1400), [1400 - 320 - 300, 300], "the main column keeps 320px");
	assert.deepEqual(resizeColumns([300, 300], 1, 350, 1400), [250, 350]);
	assert.deepEqual(resizeColumns([300, 300], 1, 500, 1400), [240, 360], "the left panel keeps 240px");
	assert.deepEqual(resizeColumns([300, 300], 1, 100, 1400), [360, 240]);
});

it("a dragged tab splits on a panel's outer thirds and joins it in the middle", () => {
	assert.deepEqual(dropZone(10, 0, 300, 1, true), { column: 1, side: "before" });
	assert.deepEqual(dropZone(150, 0, 300, 1, true), { column: 1, side: "into" });
	assert.deepEqual(dropZone(290, 0, 300, 1, true), { column: 1, side: "after" });
	assert.deepEqual(dropZone(290, 0, 300, 1, false), { column: 1, side: "into" }, "no room for another panel");
});

it("the layout remembers each entry's panel, and a panel left empty gives its width to its left neighbour", () => {
	const layout = parseLayout({ entries: [{ id: a }, { id: b, column: 1 }, { id: c, column: 2 }], recent: [a, b, c], active: c, visible: true, width: 300, splitWidths: [200, 250] }, ["session", "s"], 64)!;
	assert.deepEqual(layout.entries, [{ id: a }, { id: b, column: 1 }, { id: c, column: 2 }]);
	assert.deepEqual(layout.splitWidths, [200, 250]);
	const dropped = tidyLayout({ ...layout, entries: layout.entries.filter(entry => entry.id[2] !== "b") });
	assert.deepEqual(dropped.entries, [{ id: a }, { id: c, column: 1 }]);
	assert.equal(dropped.width, 500); assert.deepEqual(dropped.splitWidths, [250]);
	const first = tidyLayout({ ...layout, entries: layout.entries.filter(entry => entry.id[2] !== "a") });
	assert.deepEqual(first.entries, [{ id: b }, { id: c, column: 1 }], "the first panel's width goes to the next");
	assert.equal(first.width, 500);
	const none = tidyLayout({ ...layout, entries: [], recent: [], active: null, visible: false });
	assert.equal(none.width, 750, "the next panel opens as wide as they were together");
	assert.equal(none.splitWidths, undefined);
});

it("panel numbers are bounded, and Session Structure is remembered only for sessions", () => {
	assert.equal(parseLayout({ entries: [{ id: a, column: 9 }], recent: [a], active: a, visible: true }, ["session", "s"], 64), undefined);
	assert.equal(parseLayout({ entries: [{ id: a, column: -1 }], recent: [a], active: a, visible: true }, ["session", "s"], 64), undefined);
	assert.ok(parseLayout({ entries: [{ id: structure }], recent: [structure], active: structure, visible: true }, ["session", "s"], 64));
	assert.equal(parseLayout({ entries: [{ id: structure }], recent: [structure], active: structure, visible: true }, ["home"], 64), undefined);
	assert.deepEqual(parseLayout({ entries: [{ id: a, column: 0 }], recent: [a], active: a, visible: true }, ["session", "s"], 64)?.entries, [{ id: a }], "panel 0 is never written");
});
