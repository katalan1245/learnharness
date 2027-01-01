/** Enter works from the side panel (components/enter-submits.ts): a press
 * in a paper or demo reaches the page's dock, unless the panel entry has its
 * own dock or the press is in plugin content. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { enterReachesScope } from "../components/enter-submits.ts";

const { document } = parseHTML(`<body>
	<main><div id="dock"></div><button id="page-btn"></button></main>
	<aside data-right-panel>
		<div data-right-panel-entry id="paper"><button id="paper-btn"></button></div>
		<div data-right-panel-entry id="thread"><div id="thread-dock" data-lh-enter-owner></div><button id="thread-btn"></button></div>
		<div data-right-panel-entry><div data-plugin-session-surface><button id="plugin-btn"></button></div></div>
	</aside>
</body>`);
const $ = (id: string) => document.getElementById(id)!;

test("a press on the page reaches the page's dock, as before", () => {
	assert.equal(enterReachesScope($("page-btn"), $("dock")), true);
});

test("a press in a side-panel paper reaches the page's dock", () => {
	assert.equal(enterReachesScope($("paper-btn"), $("dock")), true);
	assert.equal(enterReachesScope($("paper"), null), true);
});

test("a panel entry with its own dock keeps its Enter", () => {
	assert.equal(enterReachesScope($("thread-btn"), $("dock")), false);
	assert.equal(enterReachesScope($("thread-btn"), $("thread-dock")), true);
	assert.equal(enterReachesScope($("paper-btn"), $("thread-dock")), false, "a dock in one entry ignores presses in another");
});

test("plugin content in the panel owns its keys", () => {
	assert.equal(enterReachesScope($("plugin-btn"), $("dock")), false);
});
