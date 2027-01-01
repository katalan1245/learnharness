/** A broken stdout pipe must not loop: once stdout fails (thrown or as an
 * async "error" event), main.cjs stops mirroring log lines to it. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { after, describe, it } from "node:test";

const mainFile = fileURLToPath(new URL("../electron/main.cjs", import.meta.url));
const mainSource = readFileSync(mainFile, "utf8");
const mainRequire = createRequire(mainFile);
const dirs: string[] = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function boot() {
	const userData = mkdtempSync(join(tmpdir(), "lh-log-")); dirs.push(userData);
	const stdout = new EventEmitter();
	let writes = 0;
	let throwOnWrite = false;
	const electron = {
		app: { setName() {}, getPath: () => userData, setPath() {}, requestSingleInstanceLock: () => false, quit() {} },
		BrowserWindow: class {},
		nativeTheme: { shouldUseDarkColors: true, themeSource: "system", on() {} },
		session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
	};
	const context = {
		require: (id: string) => id === "electron" ? electron : mainRequire(id),
		process: { platform: "linux", argv: [], env: {}, on() {}, stdout },
		console: { log() { writes++; if (throwOnWrite) throw Object.assign(new Error("write EPIPE"), { code: "EPIPE" }); }, error() {}, warn() {} },
		__dirname: dirname(mainFile),
	};
	runInNewContext(mainSource, context, { filename: mainFile });
	const log = (line: string) => runInNewContext(`log(${JSON.stringify(line)})`, context);
	const file = () => readFileSync(join(userData, "logs", "main.log"), "utf8");
	return { stdout, log, file, writes: () => writes, breakWrites: () => { throwOnWrite = true; } };
}

describe("main log with a broken stdout", () => {
	it("stops writing to stdout after an async EPIPE, and keeps the file", () => {
		const t = boot();
		t.log("one");
		const before = t.writes();
		t.stdout.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
		t.log("two"); t.log("three");
		assert.equal(t.writes(), before, "no more stdout writes");
		assert.match(t.file(), /two\n.*three\n$/s);
		assert.doesNotMatch(t.file(), /stdout failed/, "EPIPE itself is normal and not logged");
	});
	it("stops after a thrown write too", () => {
		const t = boot();
		t.breakWrites();
		t.log("a");
		const after = t.writes();
		t.log("b");
		assert.equal(t.writes(), after);
		assert.match(t.file(), /b\n$/);
	});
	it("records other stdout errors in the file", () => {
		const t = boot();
		t.log("x");
		t.stdout.emit("error", Object.assign(new Error("EBADF fixture"), { code: "EBADF" }));
		assert.match(t.file(), /stdout failed: .*EBADF fixture/);
	});
});
