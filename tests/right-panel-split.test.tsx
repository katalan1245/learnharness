import React, { act, useRef } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { RightPanelRegion, RightPanelRevealButton } from "../components/right-panel";
import { SurfaceRegion, usePageSurfaceBoundary } from "../components/plugin-surfaces";
import { findCurrentSurfaceBoundary } from "../components/plugin-surface-targets";
import { PluginWidgets } from "../components/plugins";
import { rightPanelLayouts } from "../components/right-panel-layout";
import { closeFocusedRightPanel } from "../components/right-panel-state";
import type { PluginSidePanelRegistration } from "../src/core/plugins";
import { mountPluginChrome } from "./helpers/plugin-chrome";

const a = ["plugin", "fixture", "alpha"] as const;
const b = ["plugin", "fixture", "beta"] as const;
const c = ["plugin", "fixture", "gamma"] as const;

function Page({ view }: { view: string }) {
	const body = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), region = useRef<HTMLElement>(null);
	const target = usePageSurfaceBoundary({ active: true, viewKey: view, panelView: ["plugin-view", "fixture", view], bodyRef: body, frameRef: frame, panelRef: region });
	return <div ref={frame} data-page-frame=""><div><RightPanelRevealButton target={target} /><div ref={body} data-page-main-body=""><SurfaceRegion target={target} /></div></div><RightPanelRegion regionRef={region} /></div>;
}
const tree = (view = "first") => <><Page view={view} /><PluginWidgets /></>;

async function fixture(storage = new Map<string, string>()) {
	const panels: Record<string, PluginSidePanelRegistration> = {};
	const f = await mountPluginChrome({ activate(context) {
		for (const [id, title] of [["alpha", "Alpha"], ["beta", "Beta"], ["gamma", "Gamma"]] as const) panels[id] = context.registerSidePanel({ id, title, mount(root) {
			const input = root.ownerDocument.createElement("input"); input.dataset.input = id; root.append(input);
		} });
	} }, tree(), { prepareDom(dom) {
		Object.defineProperty(dom.window, "localStorage", { configurable: true, value: {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, raw: string) => { storage.set(key, raw); },
		} });
	} });
	return { ...f, panels, storage,
		panel() { const panel = findCurrentSurfaceBoundary(document)?.rightPanel; assert.ok(panel); return panel; },
		layout(view = "first") { return rightPanelLayouts(document).get(["plugin-view", "fixture", view]); },
		async enter(view = "first") { await f.render(tree(view)); },
		async open(id: string) { await act(async () => { panels[id]!.open(); }); },
		entry(identity: readonly string[]) { return this.panel().getSnapshot().entries.find(entry => JSON.stringify(entry.identity) === JSON.stringify(identity))!; },
		shown() { return this.panel().getSnapshot().entries.filter(entry => !entry.root.hidden).map(entry => entry.identity![2]); },
		columns() { return this.panel().getSnapshot().columns.map(column => column.entries.map(entry => entry.identity![2])); },
	};
}

it("a tab moved into a new panel shows beside the others, and the split is remembered for the view", async () => {
	const f = await fixture();
	try {
		await f.open("alpha"); await f.open("beta"); await f.open("gamma");
		assert.deepEqual(f.columns(), [["alpha", "beta", "gamma"]]);
		assert.deepEqual(f.shown(), ["gamma"]);
		await act(async () => { f.panel().setPreferredWidth(600); });
		await act(async () => { f.panel().moveToColumn(f.entry(b).id, { column: 0, side: "after" }); });
		assert.deepEqual(f.columns(), [["alpha", "gamma"], ["beta"]]);
		assert.deepEqual(f.shown().sort(), ["beta", "gamma"], "both panels show an entry");
		assert.equal(f.entry(b).root.style.gridColumn, "2");
		assert.equal(f.entry(c).root.style.gridColumn, "1");
		assert.deepEqual(f.layout().entries, [{ id: a }, { id: b, column: 1 }, { id: c }]);
		assert.equal(f.layout().width, 300); assert.deepEqual(f.layout().splitWidths, [300], "the new panel takes half");
		assert.equal(document.querySelectorAll("[data-right-panel-header]").length, 2);
		assert.ok(document.querySelector("[data-right-panel-split]"));
		// Selecting in one panel leaves the other panel's entry shown.
		await act(async () => { f.panel().select(f.entry(a).id); });
		assert.deepEqual(f.shown().sort(), ["alpha", "beta"]);
		// A new entry opens in the panel used last.
		await act(async () => { f.panel().select(f.entry(b).id); });
		await act(async () => { f.entry(c).close(); });
		await f.open("gamma");
		assert.deepEqual(f.columns(), [["alpha"], ["beta", "gamma"]]);
		// Leaving and returning restores the panels.
		await f.enter("second");
		assert.equal(f.panel().getSnapshot().entries.length, 0);
		await f.enter("first");
		assert.deepEqual(f.columns(), [["alpha"], ["beta", "gamma"]]);
		assert.deepEqual(f.shown().sort(), ["alpha", "gamma"]);
	} finally { await f.close(); }
});

it("closing a panel's last tab gives its width back, and Mod+W closes the focused panel's tab", async () => {
	const f = await fixture();
	try {
		await f.open("alpha"); await f.open("beta");
		await act(async () => { f.panel().setPreferredWidth(500); });
		await act(async () => { f.panel().moveToColumn(f.entry(b).id, { column: 0, side: "before" }); });
		assert.deepEqual(f.columns(), [["beta"], ["alpha"]]);
		assert.deepEqual(f.layout().entries, [{ id: a, column: 1 }, { id: b }]);
		// Focus in the first panel (beta); Mod+W closes beta, not the selected alpha.
		await act(async () => { f.panel().select(f.entry(a).id); });
		const input = f.entry(b).root.querySelector<HTMLInputElement>("[data-input=beta]")!;
		await act(async () => { closeFocusedRightPanel(input); });
		assert.deepEqual(f.columns(), [["alpha"]]);
		assert.deepEqual(f.layout().entries, [{ id: a }]);
		assert.equal(f.layout().width, 500, "the panels keep their width together");
		assert.equal(f.layout().splitWidths, undefined);
		assert.equal(document.querySelectorAll("[data-right-panel-header]").length, 1);
	} finally { await f.close(); }
});

it("the phone shows one panel holding every tab; a tab can join another panel", async () => {
	const f = await fixture();
	try {
		await f.open("alpha"); await f.open("beta"); await f.open("gamma");
		await f.resize(1400);
		await act(async () => { f.panel().moveToColumn(f.entry(c).id, { column: 0, side: "after" }); });
		await act(async () => { f.panel().moveToColumn(f.entry(b).id, { column: 1, side: "after" }); });
		assert.deepEqual(f.columns(), [["alpha"], ["gamma"], ["beta"]]);
		await act(async () => { f.panel().setMaxColumns(1); });
		assert.deepEqual(f.columns(), [["alpha", "beta", "gamma"]]);
		assert.deepEqual(f.shown(), ["beta"]);
		assert.equal(f.panel().canSplit(), false);
		await act(async () => { f.panel().setMaxColumns(Infinity); });
		assert.equal(f.columns().length, 3, "the split returns with room");
		// Too narrow a frame shows the last panels as tabs of the one before.
		await f.resize(860); // two panels fit (the last keeps the window-controls clearance), not three
		assert.deepEqual(f.columns(), [["alpha"], ["beta", "gamma"]]);
		await f.resize(1400);
		await act(async () => { f.panel().moveToColumn(f.entry(b).id, { column: 0, side: "into" }); });
		assert.deepEqual(f.columns(), [["alpha", "beta"], ["gamma"]]);
		assert.deepEqual(f.layout().entries.map(entry => entry.column ?? 0), [0, 0, 1]);
	} finally { await f.close(); }
});

it("moving a lone tab beside its own panel is not a split", async () => {
	const f = await fixture();
	try {
		await f.open("alpha"); await f.open("beta"); await f.open("gamma");
		await f.resize(1400);
		await act(async () => { f.panel().moveToColumn(f.entry(b).id, { column: 0, side: "after" }); });
		await act(async () => { f.panel().moveToColumn(f.entry(c).id, { column: 1, side: "after" }); });
		assert.equal(f.columns().length, 3);
		await act(async () => { f.panel().moveToColumn(f.entry(c).id, { column: 2, side: "after" }); });
		assert.equal(f.columns().length, 3);
		assert.equal(f.panel().canSplit(), true);
		await f.resize(1000);
		assert.equal(f.panel().canSplit(), false, "no room for a fourth panel");
	} finally { await f.close(); }
});
