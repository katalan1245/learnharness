/**
 * Back up a local (desktop) LearnHarness install into the archive format the
 * cloud server's Settings → Data → Restore backup accepts (src/server/backup.ts).
 *
 *   npm run backup:local                     # the desktop app's data folder
 *   npm run backup:local -- --from <folder>  # any folder holding data/ and auth.json
 *
 * Quit the desktop app first so nothing changes while it is copied.
 * The archive contains your provider keys: keep it private.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Zip, ZipDeflate } from "fflate";

const CREDENTIAL_FILES = ["chatgpt-credentials.json", "github-copilot-credentials.json", "xai-credentials.json"];

/** Electron's userData for productName "LearnHarness" (electron/main.cjs). */
function desktopFolder() {
	const home = os.homedir();
	if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "LearnHarness");
	if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "LearnHarness");
	return path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "LearnHarness");
}

const args = process.argv.slice(2);
const fromIndex = args.indexOf("--from");
const source = path.resolve(fromIndex >= 0 && args[fromIndex + 1] ? args[fromIndex + 1] : desktopFolder());
const dataDir = path.join(source, "data");
if (!fs.existsSync(dataDir)) {
	console.error(`No LearnHarness data folder at ${dataDir}.`);
	console.error("Pass the folder that contains data/ and auth.json with: npm run backup:local -- --from <folder>");
	process.exit(1);
}

const entries = [];
(function walk(directory, prefix) {
	for (const child of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
		const full = path.join(directory, child.name);
		if (child.isDirectory()) walk(full, `${prefix}/${child.name}`);
		else if (child.isFile() && !child.name.endsWith(".part") && !/\.tmp(-|$)/.test(child.name)) entries.push([`${prefix}/${child.name}`, full]);
	}
})(dataDir, "data");
for (const name of ["auth.json", ...CREDENTIAL_FILES]) {
	const full = path.join(source, name);
	if (fs.existsSync(full) && fs.lstatSync(full).isFile()) entries.push([name, full]);
}

const outFile = path.resolve(`learnharness-backup-${new Date().toISOString().slice(0, 10)}.zip`);
const out = fs.createWriteStream(outFile, { mode: 0o600 });
const done = new Promise((resolve, reject) => { out.on("finish", resolve); out.on("error", reject); });
const zip = new Zip((error, chunk, final) => {
	if (error) throw error;
	out.write(chunk);
	if (final) out.end();
});
const manifest = new ZipDeflate("learnharness-backup.json", { level: 6 });
zip.add(manifest);
manifest.push(new TextEncoder().encode(JSON.stringify({ format: 1, createdAt: new Date().toISOString(), source: "desktop" }, null, "\t")), true);
let bytes = 0;
for (const [name, full] of entries) {
	const file = new ZipDeflate(name, { level: 6 });
	zip.add(file);
	for await (const chunk of fs.createReadStream(full, { highWaterMark: 256 * 1024 })) { bytes += chunk.length; file.push(chunk); }
	file.push(new Uint8Array(0), true);
}
zip.end();
await done;

const sessions = entries.filter(([name]) => /^data\/chats\/[^/]+\.json$/.test(name)).length;
console.log(`Backed up ${entries.length} files (${(bytes / 1024 / 1024).toFixed(1)} MB, ${sessions} sessions) from ${source}`);
console.log(`→ ${outFile}`);
console.log("It contains your provider keys: keep it private. On the cloud server: Settings → Data → Restore backup.");
