/** The Papers list's search box (night plan D3): name matches as before,
 *  then hits inside the papers, each with its line and opening its page. */
import React, { act } from "react";
import assert from "node:assert/strict";
import { after, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PapersList } from "../components/papers/papers-list.tsx";

const dom = parseHTML("<html><body><div id='root'></div></body></html>");
const pushed: string[] = [];
const searches: string[] = [];
const paper = "/data/uploads/d/attention.pdf";
const fetchImpl = async (url: string) => {
	if (url === "/api/papers") return Response.json({ papers: [
		{ path: paper, name: "attention.pdf", chatId: "chat_1", chatTitle: "Transformers", addedAt: "2027-01-01T00:00:00Z", highlightCount: 1 },
		{ path: "/data/uploads/e/resnet.pdf", name: "resnet.pdf", chatId: "chat_2", chatTitle: "Vision", addedAt: "2026-12-01T00:00:00Z", highlightCount: 0 },
	] });
	const q = new URL(url, "http://lh").searchParams.get("q")!;
	searches.push(q);
	return Response.json({ query: q, pending: 1, results: [{ path: paper, name: "attention.pdf", chatId: "chat_1", total: 4, hits: [
		{ path: paper, name: "attention.pdf", page: 3, kind: "text", line: "Scaled dot-product attention", match: { start: 19, length: 9 } },
		{ path: paper, name: "attention.pdf", page: 5, kind: "note", line: "attention heads?", match: { start: 0, length: 9 } },
	] }] });
};
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ React, self: dom.window, window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true, fetch: fetchImpl })) {
	previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
	Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
after(() => {
	for (const [key, descriptor] of previous) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else delete (globalThis as Record<string, unknown>)[key];
	}
});

const router = { push: (href: string) => pushed.push(href), replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

it("searches inside the papers and opens a hit at its page", async () => {
	const root = createRoot(dom.document.getElementById("root")!);
	const render = (query: string) => act(async () => root.render(
		<AppRouterContext.Provider value={router as never}><PapersList query={query} /></AppRouterContext.Provider>,
	));
	try {
		await render("");
		await wait(10);
		assert.equal(document.querySelectorAll("[data-testid=papers-row]").length, 2);
		assert.equal(document.querySelector("[data-testid=papers-search-results]") === null, true);

		await render("a");
		await wait(300);
		assert.deepEqual(searches, [], "one letter searches names only");

		await render("attention");
		assert.ok(document.querySelector("[data-testid=papers-searching]"), "searching while the debounce runs");
		await wait(300);
		assert.deepEqual(searches, ["attention"]);
		// The name match stays on top, then the hits inside papers.
		assert.deepEqual([...document.querySelectorAll("[data-testid=papers-caption]")].map((e) => e.textContent), ["Papers", "Inside papers"]);
		const hits = [...document.querySelectorAll("[data-testid=papers-search-hit]")];
		assert.equal(hits.length, 2);
		assert.match(hits[0]!.textContent ?? "", /p\. 3Scaled dot-product attention/);
		assert.deepEqual([...document.querySelectorAll("[data-testid=papers-search-match]")].map((e) => e.textContent), ["attention", "attention"]);
		assert.match(hits[1]!.textContent ?? "", /Note/);
		assert.match(document.body.textContent ?? "", /2 more in this paper/);
		assert.match(document.querySelector("[data-testid=papers-search-pending]")?.textContent ?? "", /Still reading 1 paper/);
		await act(async () => (hits[0] as HTMLButtonElement).click());
		assert.deepEqual(pushed, [`/chat/chat_1?paper=${encodeURIComponent(paper).replace(/%20/g, "+")}&page=3`]);
	} finally {
		await act(async () => root.unmount());
	}
});
