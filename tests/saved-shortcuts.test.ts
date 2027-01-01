/** Changed shortcuts survive desktop restarts: the desktop profile stores
 * them (electron/shortcuts-codec.cjs) and the keymap reads it first. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { parseHTML } from "linkedom";
import { bindingForAction, loadOverrides, resetDesktopKeymapCacheForTests, saveOverrides } from "../src/core/keyboard.ts";

const require = createRequire(import.meta.url);
const { desktopUIPreferences } = require("../electron/ui-preferences.cjs");
const { writeShortcuts } = require("../electron/shortcuts-codec.cjs");

function browser(desktop?: { read(key: string): string | null; write(key: string, raw: string): Promise<void> }) {
	const { window } = parseHTML("<html><body></body></html>");
	const store = new Map<string, string>();
	const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
	Object.defineProperty(window, "localStorage", { value: localStorage, configurable: true });
	if (desktop) Object.assign(window, { lh: { uiPreferences: desktop } });
	(globalThis as { window?: unknown }).window = window;
	return { store };
}

beforeEach(() => resetDesktopKeymapCacheForTests());

test("the codec keeps a string map and refuses anything else", () => {
	assert.equal(writeShortcuts(JSON.stringify({ "jump-graph": "/" })), '{"jump-graph":"/"}');
	assert.equal(writeShortcuts("{}"), "{}");
	for (const bad of ["[]", "null", "1", "nope", JSON.stringify({ "jump-graph": 3 }), JSON.stringify({ "": "g" })]) {
		assert.throws(() => writeShortcuts(bad), /Invalid UI preference value/);
	}
});

test("a rebind is saved to the profile file and read back after a restart", () => {
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lh-keymap-"));
	try {
		const first = desktopUIPreferences(profile);
		browser({ read: k => first.read(k), write: async (k, raw) => first.write(k, raw) });
		saveOverrides({ "jump-graph": "/" });
		// A new launch: a new store, a new (empty) localStorage.
		resetDesktopKeymapCacheForTests();
		const second = desktopUIPreferences(profile);
		browser({ read: k => second.read(k), write: async (k, raw) => second.write(k, raw) });
		assert.equal(bindingForAction("jump-graph"), "/");
		const file = JSON.parse(fs.readFileSync(path.join(profile, "ui-preferences.json"), "utf8"));
		assert.deepEqual(file.values["lh:keymap"], { "jump-graph": "/" });
	} finally { fs.rmSync(profile, { recursive: true, force: true }); }
});

test("the desktop falls back to an older localStorage save, and Reset all wins over it", () => {
	const writes: string[] = [];
	let saved: string | null = null;
	const { store } = browser({ read: () => saved, write: async (_k, raw) => { writes.push(raw); saved = raw; } });
	store.set("lh:keymap", JSON.stringify({ "new-session": "n" }));
	assert.deepEqual(loadOverrides(), { "new-session": "n" });
	saveOverrides({});
	assert.deepEqual(writes, ["{}"]);
	resetDesktopKeymapCacheForTests();
	store.set("lh:keymap", JSON.stringify({ "new-session": "n" }));
	assert.deepEqual(loadOverrides(), {}, "the profile's empty map is the learner's latest choice");
});

test("an unreadable profile leaves localStorage in charge", () => {
	const { store } = browser({ read: () => { throw new Error("UI preference profile unavailable."); }, write: async () => { throw new Error("no"); } });
	store.set("lh:keymap", JSON.stringify({ "jump-graph": "g" }));
	assert.equal(bindingForAction("jump-graph"), "g");
	saveOverrides({ "jump-graph": "h" });
	assert.equal(store.get("lh:keymap"), '{"jump-graph":"h"}');
});

test("the web app keeps using localStorage", () => {
	const { store } = browser();
	saveOverrides({ "jump-graph": "j" });
	assert.equal(store.get("lh:keymap"), '{"jump-graph":"j"}');
	assert.equal(bindingForAction("jump-graph"), "j");
});
