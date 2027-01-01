/** Moving between panels (components/panel-focus.ts): Alt+Left/Right walk
 * sidebar ↔ page ↔ side panel, skip closed panels, stop at the ends, and
 * return to where focus last was. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { parseHTML } from "linkedom";
import { installModalDom } from "./modal-dom";
import { fieldKeepsPanelKey, movePanelFocus, panelsInOrder, rememberPanelFocus } from "../components/panel-focus.ts";

const restores: (() => void)[] = [];
after(() => { for (const restore of restores) restore(); });

function page(sidebarOpen = true, panelOpen = true) {
	const dom = parseHTML(`<html><body>
		<aside data-sidebar-panel ${sidebarOpen ? "" : 'aria-hidden="true"'}><button id="row">Session</button></aside>
		<div data-page-main-body><textarea id="field"></textarea><button id="submit">Send</button></div>
		<aside data-right-panel ${panelOpen ? "" : "hidden"}><button id="paper">Paper</button></aside>
	</body></html>`);
	const restore = installModalDom(dom);
	if (restore) restores.push(restore);
	return dom.document;
}

test("panels are listed left to right, skipping closed ones", () => {
	assert.equal(panelsInOrder(page()).length, 3);
	assert.deepEqual(panelsInOrder(page(false, false)).map((p) => p.hasAttribute("data-page-main-body")), [true]);
});

test("Alt+Right from the page reaches the side panel, and Alt+Left returns to the page", () => {
	const doc = page();
	const stop = rememberPanelFocus(doc);
	try {
		doc.getElementById("field")!.focus();
		assert.ok(movePanelFocus(doc, 1)?.hasAttribute("data-right-panel"));
		assert.equal(movePanelFocus(doc, 1), null, "the side panel is the right end");
		movePanelFocus(doc, -1);
		assert.equal(doc.activeElement, doc.getElementById("field"), "back to where focus was in the page");
	} finally { stop(); }
});

test("a closed panel is skipped without opening it", () => {
	const doc = page(false, true);
	doc.body.focus();
	assert.equal(movePanelFocus(doc, -1), null, "no open sidebar to the left");
	assert.ok(movePanelFocus(doc, 1)?.hasAttribute("data-right-panel"));
	assert.equal(doc.querySelector("[data-right-panel]")!.getAttribute("tabindex"), "-1", "an unvisited panel takes focus itself");
});

test("on macOS a text field with text keeps ⌥←/→ for word jumps", () => {
	const doc = page();
	const field = doc.getElementById("field") as HTMLTextAreaElement;
	assert.equal(fieldKeepsPanelKey(field, true), false, "an empty field keeps nothing");
	field.value = "some words";
	assert.equal(fieldKeepsPanelKey(field, true), true);
	assert.equal(fieldKeepsPanelKey(field, false), false, "Windows and Linux jump by word with Ctrl");
});
