/** One-key shortcuts: a learner can bind a single key such as "/", but not
 * a reserved key or one another action already uses. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { appRebindProblem } from "../components/settings/keyboard-section.tsx";
import { isOneKeyBinding, resolvePluginShortcuts, type PluginShortcutCandidate } from "../src/core/plugin-shortcuts.ts";

test("an app action takes a single key", () => {
	assert.equal(appRebindProblem("jump-graph", "/", {}), null);
	assert.equal(appRebindProblem("new-session", "n", {}), null);
});

test("an action may keep its own default", () => {
	assert.equal(appRebindProblem("cycle-thinking", "shift+tab", {}), null);
});

test("two app actions can't share a key, counting changed keys", () => {
	assert.match(appRebindProblem("jump-graph", "mod+n", {})!, /already used by New session/);
	assert.match(appRebindProblem("jump-graph", "/", { "new-session": "/" })!, /already used by New session/);
	assert.equal(appRebindProblem("jump-graph", "mod+n", { "new-session": "mod+shift+n" }), null, "a moved key is free");
});

const candidate = (binding?: string): PluginShortcutCandidate => ({
	id: "plugin:cards:review", pluginId: "cards", actionId: "review", pluginName: "Cards", name: "Review",
	shortcut: { scope: "app", ...(binding ? { defaultBinding: binding } : {}) },
});

test("plugin actions take a one-key rebind from the learner, never as a default", () => {
	assert.equal(isOneKeyBinding("r"), true);
	assert.equal(isOneKeyBinding("R"), false);
	assert.equal(isOneKeyBinding("enter"), false);
	const [user] = resolvePluginShortcuts([candidate()], { "plugin:cards:review": "r" }, new Map());
	assert.equal(user!.status, "active");
	const [fallback] = resolvePluginShortcuts([candidate("r")], {}, new Map());
	assert.equal(fallback!.status, "invalid");
});
