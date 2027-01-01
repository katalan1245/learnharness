import React, { act, useRef } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { createPortal } from "react-dom";
import { RightPanelRegion } from "../components/right-panel";
import { SurfaceRegion, usePageSurfaceBoundary } from "../components/plugin-surfaces";
import { findCurrentSurfaceBoundary } from "../components/plugin-surface-targets";
import { rightPanelLayouts } from "../components/right-panel-layout";
import { useRememberedRightPanelEntry, useRightPanelEntry } from "../components/right-panel-host-entry";
import { SessionStructurePanel } from "../components/session-structure-panel";
import type { StructureTarget } from "../components/session-structure-model";
import type { LhViewMessage } from "../src/core";
import { mountPluginChrome } from "./helpers/plugin-chrome";

const STRUCTURE = ["session-structure"] as const;
const messages: LhViewMessage[] = [
	{ id: "u1", role: "user", parts: [{ type: "text", text: "Teach me waves" }] },
	{ id: "a1", role: "assistant", parts: [{ type: "text", id: "a1-t0", text: "# Waves\nA wave carries energy." }] },
];
const jumps: StructureTarget[] = [];
const controls: { toggle?: () => void } = {};

function Page({ session, paper }: { session: string; paper: boolean }) {
	const body = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), region = useRef<HTMLElement>(null);
	const target = usePageSurfaceBoundary({ active: true, viewKey: session, panelView: ["session", session], bodyRef: body, frameRef: frame, panelRef: region });
	const structure = useRememberedRightPanelEntry(target, STRUCTURE, "Structure");
	controls.toggle = structure.toggle;
	const paperRoot = useRightPanelEntry(target, { open: paper, title: "paper.pdf", onClose() {} });
	return <div ref={frame} data-page-frame=""><div ref={body} data-page-main-body=""><SurfaceRegion target={target} /></div><RightPanelRegion regionRef={region} />
		{structure.root && createPortal(<SessionStructurePanel sessionId={session} messages={messages} phases={["probe", "teach"]} practice={false} onJump={target => jumps.push(target)} />, structure.root)}
		{paperRoot && createPortal(<p data-paper="">paper</p>, paperRoot)}
	</div>;
}

async function fixture(storage = new Map<string, string>()) {
	const f = await mountPluginChrome({ activate() {} }, <Page session="s1" paper={false} />, { prepareDom(dom) {
		Object.defineProperty(dom.window, "localStorage", { configurable: true, value: {
			getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, raw: string) => { storage.set(key, raw); },
		} });
	} });
	return { ...f, storage,
		panel() { const panel = findCurrentSurfaceBoundary(document)?.rightPanel; assert.ok(panel); return panel; },
		layout(session = "s1") { return rightPanelLayouts(document).get(["session", session]); },
		async page(session = "s1", paper = false) { await f.render(<Page session={session} paper={paper} />); },
	};
}

it("Session Structure opens as a remembered right-panel tab, comes back with the session and closes on a second press", async () => {
	const f = await fixture();
	try {
		await act(async () => { controls.toggle!(); });
		assert.deepEqual(f.panel().getSnapshot().entries.map(entry => entry.title), ["Structure"]);
		assert.deepEqual(f.layout().entries, [{ id: STRUCTURE }]);
		const items = [...document.querySelectorAll<HTMLElement>("[data-structure-item]")].map(item => item.dataset.structureItem);
		assert.deepEqual(items, ["learner", "heading"], "tutor prose is off by default");
		await f.page("s2");
		assert.equal(document.querySelector("[data-testid=session-structure]"), null);
		await f.page("s1");
		assert.ok(document.querySelector("[data-testid=session-structure]"), "restored for its session");
		await act(async () => { controls.toggle!(); });
		assert.equal(f.panel().getSnapshot().entries.length, 0);
		assert.deepEqual(f.layout().entries, []);
	} finally { await f.close(); }
});

it("filters are remembered per session and an entry jumps to its place", async () => {
	const f = await fixture();
	try {
		await act(async () => { controls.toggle!(); });
		const prose = document.querySelector<HTMLButtonElement>("[data-structure-filter=prose]")!;
		assert.equal(prose.getAttribute("aria-pressed"), "false");
		await f.click(prose);
		assert.equal(prose.getAttribute("aria-pressed"), "true");
		assert.ok(document.querySelector("[data-structure-item=prose]"));
		assert.match(f.storage.get("lh:session-structure-filters")!, /"s1"/);
		await f.click(document.querySelector<HTMLElement>("[data-structure-item=heading]")!);
		assert.deepEqual(jumps.at(-1), { key: "part:a1-t0", heading: 0 });
		// Another session keeps its own (default) filters.
		await f.page("s2");
		await act(async () => { controls.toggle!(); });
		assert.equal(document.querySelector("[data-structure-filter=prose]")?.getAttribute("aria-pressed"), "false");
	} finally { await f.close(); }
});

it("a page-only tab (the paper) sits beside Structure and leaves with its page", async () => {
	const f = await fixture();
	try {
		await act(async () => { controls.toggle!(); });
		await f.page("s1", true);
		assert.deepEqual(f.panel().getSnapshot().entries.map(entry => entry.title), ["Structure", "paper.pdf"]);
		const paper = f.panel().getSnapshot().entries.find(entry => entry.title === "paper.pdf")!;
		await act(async () => { f.panel().moveToColumn(paper.id, { column: 0, side: "after" }); });
		assert.equal(f.panel().getSnapshot().columns.length, 2);
		assert.ok(document.querySelector("[data-paper]"));
		assert.deepEqual(f.layout().entries, [{ id: STRUCTURE }], "the paper is not remembered");
		await f.page("s1", false);
		assert.deepEqual(f.panel().getSnapshot().entries.map(entry => entry.title), ["Structure"]);
		assert.equal(f.panel().getSnapshot().columns.length, 1);
	} finally { await f.close(); }
});
