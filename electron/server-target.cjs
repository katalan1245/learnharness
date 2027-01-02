/**
 * Which server the desktop window talks to (Phase 7, docs/archive/cloud-sync-plan.md).
 *
 *   local  — the default and the original behavior: spawn the bundled server
 *            on 127.0.0.1 with this PC's data folder.
 *   remote — your own LearnHarness cloud server: no local server is spawned;
 *            the window loads that origin and you log in there once.
 *
 * Saved as userData/server.json ({ "mode": "remote", "url": "https://…" }).
 * A missing, unreadable or invalid file means local — the app always starts.
 * A packaged app with no file at all (a fresh install) first asks for the
 * address (main.cjs → first-run Connect dialog), so no site address is
 * built into this public repository or its installers.
 */

const fs = require("node:fs");
const path = require("node:path");

const FILE = "server.json";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Parse what the person typed into the Connect dialog. Returns the server's
 * origin (scheme + host + port; any path is dropped) or an error message.
 * HTTPS only — the password and session cookie must never cross the network
 * in the clear — except loopback addresses, for a server on this same PC.
 */
function parseServerUrl(input) {
	const text = String(input ?? "").trim();
	if (!text) return { error: "Enter your server's address." };
	let url;
	try {
		url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
	} catch {
		return { error: "That doesn't look like a web address." };
	}
	if (url.username || url.password) return { error: "Leave the user name and password out of the address." };
	if (url.protocol === "https:") return { origin: url.origin };
	if (url.protocol === "http:" && LOOPBACK.has(url.hostname)) return { origin: url.origin };
	if (url.protocol === "http:") return { error: "Use an https:// address, so your password is sent encrypted." };
	return { error: "Use an https:// address." };
}

/** The saved target; anything unexpected reads as local. */
function readServerTarget(userData, fsImpl = fs) {
	try {
		const saved = JSON.parse(fsImpl.readFileSync(path.join(userData, FILE), "utf8"));
		if (saved?.mode === "remote") {
			const parsed = parseServerUrl(saved.url);
			if (parsed.origin) return { mode: "remote", url: parsed.origin };
		}
	} catch {
		/* no file yet, or unreadable: local */
	}
	return { mode: "local" };
}

/** Whether a choice was ever saved (false on a fresh install). */
function hasSavedServerTarget(userData, fsImpl = fs) {
	try {
		fsImpl.accessSync(path.join(userData, FILE));
		return true;
	} catch {
		return false;
	}
}

/** Save the target for the next launch (written whole, then renamed). */
function writeServerTarget(userData, target, fsImpl = fs) {
	const file = path.join(userData, FILE);
	const value = target.mode === "remote" ? { mode: "remote", url: target.url } : { mode: "local" };
	fsImpl.mkdirSync(userData, { recursive: true });
	fsImpl.writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
	fsImpl.renameSync(`${file}.tmp`, file);
}

module.exports = { hasSavedServerTarget, parseServerUrl, readServerTarget, writeServerTarget };
