"use strict";
// The changed-shortcuts map ({actionId: binding}) kept in the desktop
// profile, so rebinding survives restarts even when the renderer's origin
// (and with it localStorage) changes. Overrides only; defaults live in
// src/core/keyboard.ts.
const SHORTCUTS_KEY = "lh:keymap";
const MAX_ENTRIES = 256;
const MAX_ID = 200;
const MAX_BINDING = 64;

function writeShortcuts(raw) {
	let value;
	try { value = JSON.parse(raw); } catch { value = undefined; }
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid UI preference value.");
	const entries = Object.entries(value);
	if (entries.length > MAX_ENTRIES) throw new Error("Invalid UI preference value.");
	for (const [id, binding] of entries) {
		if (!id || id.length > MAX_ID || typeof binding !== "string" || binding.length > MAX_BINDING) throw new Error("Invalid UI preference value.");
	}
	return JSON.stringify(Object.fromEntries(entries));
}

module.exports = { SHORTCUTS_KEY, writeShortcuts };
