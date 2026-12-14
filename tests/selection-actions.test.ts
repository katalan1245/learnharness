import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSelectionRectVisible, observeSelectionActions, resolveSelectionActionPosition } from "../components/selection-actions.ts";

const bounds = { left: 100, top: 50, right: 700, bottom: 650 };
const viewport = { width: 1000, height: 800 };

describe("resolveSelectionActionPosition", () => {
	it("prefers the pointer", () => {
		assert.deepEqual(resolveSelectionActionPosition({ bounds, selectionRect: { left: 200, top: 100, right: 300, bottom: 120 }, pointer: { x: 250, y: 110 }, viewport }), { x: 250, y: 110 });
	});
	it("falls back to the right end of the last line, 4px below", () => {
		assert.deepEqual(resolveSelectionActionPosition({ bounds, selectionRect: { left: 200, top: 100, right: 300, bottom: 120 }, pointer: null, viewport }), { x: 300, y: 124 });
	});
	it("falls back to the top right of the bounds without a rect", () => {
		assert.deepEqual(resolveSelectionActionPosition({ bounds, selectionRect: null, pointer: null, viewport }), { x: 560, y: 62 });
	});
	it("clamps 8px inside the bounds and the window", () => {
		assert.deepEqual(resolveSelectionActionPosition({ bounds, selectionRect: null, pointer: { x: 5, y: 900 }, viewport }), { x: 108, y: 642 });
	});
});

describe("isSelectionRectVisible", () => {
	it("needs a positive-area intersection with every clip", () => {
		const rect = { left: 10, top: 10, right: 50, bottom: 20 };
		assert.equal(isSelectionRectVisible(rect, [{ left: 0, top: 0, right: 100, bottom: 100 }]), true);
		assert.equal(isSelectionRectVisible(rect, [{ left: 50, top: 0, right: 100, bottom: 100 }]), false);
		assert.equal(isSelectionRectVisible(rect, [{ left: 0, top: 0, right: 100, bottom: 100 }, { left: 0, top: 20, right: 100, bottom: 30 }]), false);
	});
});

describe("observeSelectionActions on touch (iPhone)", () => {
	// iOS selects by long-press and handle drags: a touch pointerdown, then
	// selectionchange events, and never a mouseup.
	function fakeDom() {
		const view = Object.assign(new EventTarget(), {
			Node: class {},
			setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
			clearTimeout: (id: number) => clearTimeout(id),
			requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0) as unknown as number,
			cancelAnimationFrame: (id: number) => clearTimeout(id),
		});
		const doc = Object.assign(new EventTarget(), { defaultView: view });
		const element = Object.assign(new EventTarget(), { ownerDocument: doc, contains: () => true });
		return { doc, element };
	}
	const touchDown = () => Object.assign(new Event("pointerdown"), { pointerType: "touch", button: 0 });

	it("shows the actions once a touch selection settles, without a mouseup", async () => {
		const { doc, element } = fakeDom();
		const shown: unknown[] = [];
		const observer = observeSelectionActions({ element: element as unknown as HTMLElement, getActionElement: () => null, restoreAfterScroll: false,
			onSelection: (pointer) => shown.push(pointer), onDismiss: () => {} });
		doc.dispatchEvent(touchDown());
		observer.selectionChanged();
		observer.selectionChanged(); // a handle drag: the timer restarts
		await new Promise((r) => setTimeout(r, 200));
		assert.equal(shown.length, 0, "not while the handles may still move");
		await new Promise((r) => setTimeout(r, 400));
		assert.deepEqual(shown, [null], "placed under the selection, not at a pointer");
		observer.dispose();
	});
});
