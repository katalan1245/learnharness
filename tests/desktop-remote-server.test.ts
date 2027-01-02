import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const { hasSavedServerTarget, parseServerUrl, readServerTarget, writeServerTarget } = require("../electron/server-target.cjs");
const { UPDATES_ENABLED, installModeFor, releasePageUrl, RELEASES_URL } = require("../electron/update-policy.cjs");

describe("Connect to Server: address parsing", () => {
	it("keeps only the origin of an https address", () => {
		assert.deepEqual(parseServerUrl("https://learn.example.com/chat/abc?x=1"), { origin: "https://learn.example.com" });
		assert.deepEqual(parseServerUrl("  https://learn.example.com:8443  "), { origin: "https://learn.example.com:8443" });
	});
	it("assumes https when no scheme is typed", () => {
		assert.deepEqual(parseServerUrl("learn.example.com"), { origin: "https://learn.example.com" });
	});
	it("refuses plain http except on this PC", () => {
		assert.ok(parseServerUrl("http://learn.example.com").error);
		assert.deepEqual(parseServerUrl("http://localhost:3000"), { origin: "http://localhost:3000" });
		assert.deepEqual(parseServerUrl("http://127.0.0.1:3000"), { origin: "http://127.0.0.1:3000" });
	});
	it("refuses empty input, other schemes and embedded credentials", () => {
		assert.ok(parseServerUrl("").error);
		assert.ok(parseServerUrl("file:///etc/passwd").error);
		assert.ok(parseServerUrl("javascript:alert(1)").error);
		assert.ok(parseServerUrl("https://me:secret@learn.example.com").error);
	});
});

describe("Connect to Server: the saved target", () => {
	const dir = () => mkdtempSync(path.join(tmpdir(), "lh-target-"));
	it("is local when nothing is saved, or the file is broken or invalid", () => {
		const d = dir();
		try {
			assert.deepEqual(readServerTarget(d), { mode: "local" });
			writeFileSync(path.join(d, "server.json"), "{ not json");
			assert.deepEqual(readServerTarget(d), { mode: "local" });
			writeFileSync(path.join(d, "server.json"), JSON.stringify({ mode: "remote", url: "http://evil.example.com" }));
			assert.deepEqual(readServerTarget(d), { mode: "local" });
		} finally { rmSync(d, { recursive: true, force: true }); }
	});
	it("knows whether a choice was ever saved, and keeps upstream feeds off", () => {
		const d = dir();
		try {
			assert.equal(hasSavedServerTarget(d), false);
			writeServerTarget(d, { mode: "local" });
			assert.equal(hasSavedServerTarget(d), true);
		} finally { rmSync(d, { recursive: true, force: true }); }
		assert.equal(require("../electron/startup-messages.cjs").STARTUP_MESSAGES_ENABLED, false);
		assert.match(RELEASES_URL, /github\.com\/katalan1245\/learnharness/);
	});
	it("no site address is built into the desktop shell", () => {
		for (const file of readdirSync(new URL("../electron/", import.meta.url))) {
			assert.doesNotMatch(readFileSync(new URL(`../electron/${file}`, import.meta.url), "utf8"), /\.up\.railway\.app/, file);
		}
	});
	it("round-trips remote and back to local", () => {
		const d = dir();
		try {
			writeServerTarget(d, { mode: "remote", url: "https://learn.example.com" });
			assert.deepEqual(readServerTarget(d), { mode: "remote", url: "https://learn.example.com" });
			writeServerTarget(d, { mode: "local" });
			assert.deepEqual(JSON.parse(readFileSync(path.join(d, "server.json"), "utf8")), { mode: "local" });
			assert.deepEqual(readServerTarget(d), { mode: "local" });
		} finally { rmSync(d, { recursive: true, force: true }); }
	});
});

describe("remote-mode preload", () => {
	function bridge(argv: string[]) {
		let surface: Record<string, unknown> = {};
		const electron = {
			contextBridge: { exposeInMainWorld(_name: string, value: Record<string, unknown>) { surface = value; } },
			webUtils: { getPathForFile: () => "/local/path" },
			ipcRenderer: { on() {}, removeListener() {}, send() {}, invoke: () => Promise.resolve() },
		};
		runInNewContext(readFileSync(new URL("../electron/preload.cjs", import.meta.url), "utf8"), {
			process: { platform: "win32", argv }, require: () => electron,
		});
		return surface;
	}
	const LOCAL_ONLY = ["getPathForFile", "chooseAttachmentFolder", "openPluginsFolder", "chatgpt", "subscriptions"];
	it("a remote page gets none of this PC's local powers", () => {
		const remote = bridge(["--lh-remote"]);
		for (const key of LOCAL_ONLY) assert.equal(key in remote, false, key);
		for (const key of ["platform", "uiPreferences", "expandWindow", "setAppearance", "onZoom", "getZoom", "onOpenSettings"]) assert.ok(key in remote, key);
	});
	it("the local app keeps them all", () => {
		const local = bridge([]);
		for (const key of LOCAL_ONLY) assert.ok(key in local, key);
	});
});

describe("remote-mode main process", () => {
	const main = readFileSync(new URL("../electron/main.cjs", import.meta.url), "utf8");
	it("spawns no server and installs the desktop secret header only for the local server", () => {
		const remoteBranch = main.slice(main.indexOf("	if (remote) {"), main.indexOf("	} else if (!devUrl) {"));
		assert.doesNotMatch(remoteBranch, /startServer|onBeforeSendHeaders|desktopAPISecret =/);
		const localBranch = main.slice(main.indexOf("	} else if (!devUrl) {"));
		assert.match(localBranch, /desktopAPISecret = randomBytes/);
		assert.match(localBranch, /onBeforeSendHeaders/);
	});
	it("refuses local folder requests from a remote page", () => {
		assert.match(main, /"lh:attachment:pick", \(event, mode\) => remote \? null :/);
		assert.match(main, /"lh:plugins:open-folder", async \(event\) => \{\s*\/\/[^\n]*\n\s*if \(remote\) throw/);
	});
	it("View → Reload on the can't-reach page retries the server, not the error page", () => {
		assert.match(main, /if \(serverTarget\.mode === "remote" && win\.webContents\.getURL\(\)\.startsWith\("data:"\)\) void win\.loadURL\(serverTarget\.url\);\s*else win\.webContents\.reload\(\);/);
	});
});

it("fork desktop builds update from this fork's releases; the Mac build only notifies", () => {
	assert.equal(UPDATES_ENABLED, true);
	assert.equal(RELEASES_URL, "https://github.com/katalan1245/learnharness/releases");
	assert.equal(installModeFor("darwin"), "manual");
	assert.equal(installModeFor("win32"), "auto");
	assert.equal(installModeFor("linux"), "auto");
	assert.equal(releasePageUrl("0.9.3"), `${RELEASES_URL}/tag/v0.9.3`);
	assert.equal(releasePageUrl("1.0.0-beta.2"), `${RELEASES_URL}/tag/v1.0.0-beta.2`);
	for (const bad of [null, undefined, "", "../x", "0.9", "0.9.3/../../evil"]) assert.equal(releasePageUrl(bad), `${RELEASES_URL}/latest`);
});
