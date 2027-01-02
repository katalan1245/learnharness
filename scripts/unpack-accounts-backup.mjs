/**
 * Put the front door's lists back from an off-site copy (docs/backups.md):
 * the accounts file and the study groups, from accounts/accounts-….json.lhbk
 * once `npm run backup:decrypt` has turned it into accounts-….json.
 *
 *   npm run backup:unpack-accounts -- accounts-….json <data folder, e.g. /data>
 *
 * Writes <folder>/accounts.json and <folder>/groups/*.json, readable by the
 * owner of the files only. Never overwrites a file that is already there.
 */
import fs from "node:fs";
import path from "node:path";

const [input, target] = process.argv.slice(2);
if (!input || !target) {
	console.error("Usage: npm run backup:unpack-accounts -- <accounts-….json> <data folder>");
	process.exit(1);
}
const bundle = JSON.parse(fs.readFileSync(input, "utf8"));
if (bundle?.format !== "learnharness-accounts-1" || typeof bundle.files !== "object") {
	console.error("Not a LearnHarness accounts backup.");
	process.exit(1);
}
const allowed = /^(accounts\.json|groups\/[A-Za-z0-9_-]{1,80}\.json)$/;
const names = Object.keys(bundle.files);
for (const name of names) {
	if (!allowed.test(name) || typeof bundle.files[name] !== "string") { console.error(`Unexpected entry "${name}"; nothing written.`); process.exit(1); }
	if (fs.existsSync(path.join(target, name))) { console.error(`${path.join(target, name)} already exists; nothing written.`); process.exit(1); }
}
for (const name of names) {
	const file = path.join(target, name);
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, bundle.files[name], { mode: 0o600, flag: "wx" });
	console.log(`Wrote ${file}`);
}
