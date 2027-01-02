/**
 * Turn an encrypted off-site backup (.lhbk, src/server/backup-crypto.ts) back
 * into the zip that Settings → Data → Restore backup accepts.
 *
 *   npm run backup:decrypt -- learnharness-….zip.lhbk
 *   LH_BACKUP_PASSPHRASE=… npm run backup:decrypt -- <file> [--out <file.zip>]
 *
 * Without LH_BACKUP_PASSPHRASE it asks for the passphrase. The zip contains
 * your provider keys: keep it private.
 */
import { createDecipheriv, scrypt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { pipeline } from "node:stream/promises";

const MAGIC = Buffer.from("LHBK1\n", "ascii");
const SALT = 16, IV = 12, TAG = 16, HEADER = MAGIC.length + SALT + IV;

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outArg = outIndex >= 0 ? args[outIndex + 1] : undefined;
const input = args.find((arg, index) => !arg.startsWith("--") && !(outIndex >= 0 && index === outIndex + 1));
if (!input) {
	console.error("Usage: npm run backup:decrypt -- <backup.zip.lhbk> [--out <backup.zip>]");
	process.exit(1);
}
const from = path.resolve(input);
const to = path.resolve(outArg ?? (from.endsWith(".lhbk") ? from.slice(0, -".lhbk".length) : `${from}.zip`));
if (fs.existsSync(to)) { console.error(`${to} already exists.`); process.exit(1); }

async function askPassphrase() {
	if (process.env.LH_BACKUP_PASSPHRASE) return process.env.LH_BACKUP_PASSPHRASE;
	const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
	rl._writeToOutput = (text) => { if (text.startsWith("Passphrase")) process.stderr.write(text); };
	const answer = await new Promise((resolve) => rl.question("Passphrase: ", resolve));
	rl.close();
	process.stderr.write("\n");
	return answer;
}

const size = fs.statSync(from).size;
const fd = fs.openSync(from, "r");
const header = Buffer.alloc(HEADER), tag = Buffer.alloc(TAG);
fs.readSync(fd, header, 0, HEADER, 0);
fs.readSync(fd, tag, 0, TAG, size - TAG);
fs.closeSync(fd);
if (size < HEADER + TAG || !header.subarray(0, MAGIC.length).equals(MAGIC)) {
	console.error("Not an encrypted LearnHarness backup.");
	process.exit(1);
}
const passphrase = await askPassphrase();
const key = await new Promise((resolve, reject) => scrypt(passphrase, header.subarray(MAGIC.length, MAGIC.length + SALT), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? reject(e) : resolve(k)));
const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(MAGIC.length + SALT));
decipher.setAuthTag(tag);
try {
	await pipeline(fs.createReadStream(from, { start: HEADER, end: size - TAG - 1 }), decipher, fs.createWriteStream(to, { flags: "wx", mode: 0o600 }));
} catch {
	fs.rmSync(to, { force: true });
	console.error("Wrong passphrase, or the file is damaged. Nothing was written.");
	process.exit(1);
}
console.log(`→ ${to}`);
console.log("Restore it on a fresh server with Settings → Data → Restore backup. It contains your provider keys: keep it private.");
