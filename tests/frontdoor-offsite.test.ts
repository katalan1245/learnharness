/** Off-site copies for every account, sent by the front door (src/frontdoor/offsite.ts),
 *  the copy an account makes before it pauses, and the disk numbers on the People page.
 *  Made-up data only. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { createSessionToken, hashPassword, SESSION_COOKIE } from "../src/server/cloud-auth.ts";
import { decryptFile } from "../src/server/backup-crypto.ts";
import { handleBackupCopies, handlePauseBackup, runBackup, readOffsiteReport } from "../src/server/backup-schedule.ts";
import { OffsiteSync, diskUse } from "../src/frontdoor/offsite.ts";
import { ADMIN_ID } from "../src/frontdoor/accounts.ts";
import { prepareFolders } from "../src/frontdoor/children.ts";
import { internalPath } from "../src/frontdoor/server.ts";

const FRIEND = "abcdef123456";
const cloud = { LH_CLOUD: "1", LH_PASSWORD_HASH: await hashPassword("pw for tests"), LH_SESSION_SECRET: "c".repeat(64), LH_ALLOWED_HOSTS: "lh.example.com" };
const cookie = `${SESSION_COOKIE}=${createSessionToken(cloud)}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-fd-offsite-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function write(file: string, text: string) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
}

/** A volume like Railway's: the owner at the top, one friend under users/. */
function volume(name: string) {
	const root = path.join(tmp, name);
	const owner = { data: path.join(root, "data"), authFile: path.join(root, "auth.json") };
	const friend = { data: path.join(root, "users", FRIEND, "data"), authFile: path.join(root, "users", FRIEND, "auth.json") };
	write(path.join(owner.data, "chats", "a.json"), JSON.stringify({ id: "a", messages: ["owner's made-up session"] }));
	write(owner.authFile, '{"ANTHROPIC_API_KEY":"sk-owner-made-up"}');
	write(path.join(friend.data, "chats", "b.json"), JSON.stringify({ id: "b", messages: ["friend's made-up session"] }));
	write(friend.authFile, '{"ANTHROPIC_API_KEY":"sk-friend-made-up"}');
	write(path.join(root, "accounts.json"), JSON.stringify({ accounts: [{ id: FRIEND, username: "dana" }] }));
	return { root, owner, friend, ownerBackups: path.join(root, "backups"), friendBackups: path.join(root, "users", FRIEND, "backups") };
}

/** A tiny in-memory S3: PUT, DELETE, and ListObjectsV2 with prefix and delimiter. */
async function fakeStorage(status = 200) {
	const objects = new Map<string, Buffer>();
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (c: Buffer) => chunks.push(c));
		req.on("end", () => {
			if (status !== 200) { res.writeHead(status).end("<Error><Code>AccessDenied</Code></Error>"); return; }
			const url = new URL(req.url!, "http://x");
			const key = decodeURIComponent(url.pathname.slice("/lh/".length));
			if (req.method === "PUT") { objects.set(key, Buffer.concat(chunks)); res.writeHead(200).end(); return; }
			if (req.method === "DELETE") { objects.delete(key); res.writeHead(204).end(); return; }
			const prefix = url.searchParams.get("prefix") ?? "";
			const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/")).sort();
			res.writeHead(200, { "content-type": "application/xml" }).end(`<ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { objects, server, endpoint: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

const keys = (endpoint: string, root: string) => ({
	LH_ACCOUNTS_ROOT: root, LH_ACCOUNT_USERS: "off", LH_BACKUP_S3_ENDPOINT: endpoint, LH_BACKUP_S3_BUCKET: "lh", LH_BACKUP_S3_ACCESS_KEY_ID: "id",
	LH_BACKUP_S3_SECRET_ACCESS_KEY: "secret", LH_BACKUP_PASSPHRASE: "pp", LH_BACKUP_OFFSITE_KEEP: "2",
});
/** What each account's process sees: no keys, the front door sends and reports. */
const childEnv = { ...cloud, LH_BACKUP_OFFSITE: "front-door" };
const envOf = (root: string, id: string) => ({ ...childEnv, LH_BACKUP_OFFSITE_REPORT: OffsiteSync.reportFile(root, id) });
const accounts = () => [{ id: FRIEND, username: "dana" }];
const quiet = () => {};
const get = () => new Request("http://lh.example.com/api/backup/copies", { headers: { cookie } });

describe("off-site copies from the front door", () => {
	it("sends every account's newest copy, encrypted, each under its own folder", async () => {
		const storage = await fakeStorage();
		try {
			const v = volume("every");
			const ownerCopy = await runBackup({ paths: v.owner, env: envOf(v.root, "admin"), now: new Date("2027-01-02T04:00:00Z") });
			const friendCopy = await runBackup({ paths: v.friend, env: envOf(v.root, FRIEND), now: new Date("2027-01-02T04:00:01Z") });
			assert.equal(ownerCopy.offsite, "not-set-up", "no account's process uploads");

			const sync = new OffsiteSync({ env: keys(storage.endpoint, v.root), accounts, log: quiet });
			await sync.sync();
			const sent = [...storage.objects.keys()].sort();
			assert.equal(sent.length, 3, sent.join(", "));
			assert.ok(sent.includes(`users/admin/${ownerCopy.copy.name}.lhbk`));
			assert.ok(sent.includes(`users/${FRIEND}/${friendCopy.copy.name}.lhbk`));
			assert.match(sent.find((k) => k.startsWith("accounts/"))!, /^accounts\/accounts-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.json\.lhbk$/);

			const opened: Record<string, Buffer> = {};
			for (const key of [`users/${FRIEND}/${friendCopy.copy.name}.lhbk`, sent.find((k) => k.startsWith("accounts/"))!]) {
				const body = storage.objects.get(key)!;
				assert.ok(!body.includes(Buffer.from("sk-friend-made-up")) && !body.includes(Buffer.from("dana")), "nothing leaves in the clear");
				const enc = path.join(tmp, `got-${path.basename(key)}`);
				fs.writeFileSync(enc, body);
				await decryptFile(enc, `${enc}.plain`, "pp");
				opened[key.split("/")[0]!] = fs.readFileSync(`${enc}.plain`);
			}
			assert.deepEqual(opened.users, fs.readFileSync(path.join(v.friendBackups, friendCopy.copy.name)));
			// No groups folder yet: the accounts file alone.
			assert.deepEqual(JSON.parse(opened.accounts!.toString("utf8")), { format: "learnharness-accounts-1", files: { "accounts.json": fs.readFileSync(path.join(v.root, "accounts.json"), "utf8") } });
			assert.deepEqual(fs.readdirSync(sync.workDir).filter((n) => n !== "state.json"), [], "no encrypted leftovers");

			// Each account's Settings → Data hears about it.
			const report = readOffsiteReport(envOf(v.root, FRIEND))!;
			assert.equal(report.state, "set-up");
			assert.equal(report.lastName, friendCopy.copy.name);
			const view = await (await handleBackupCopies(get(), { env: envOf(v.root, FRIEND), paths: v.friend })).json() as { offsite: { state: string; bucket: string }; offsitePending: boolean; offsiteKeep: number; status: { offsite?: { lastAt?: string } } };
			assert.deepEqual([view.offsite.state, view.offsite.bucket, view.offsitePending, view.offsiteKeep], ["set-up", "lh", false, 2]);
			assert.ok(view.status.offsite?.lastAt);

			// Nothing new: nothing is sent again.
			await sync.sync();
			assert.equal(storage.objects.size, 3);

			// A new copy is pending until the next pass, then sent; old ones beyond the limit go.
			const later = await runBackup({ paths: v.friend, env: envOf(v.root, FRIEND), kind: "manual", now: new Date("2027-01-03T04:00:00Z") });
			assert.equal(later.offsite, "queued");
			const pending = await (await handleBackupCopies(get(), { env: envOf(v.root, FRIEND), paths: v.friend })).json() as { offsitePending: boolean };
			assert.equal(pending.offsitePending, true);
			await runBackup({ paths: v.friend, env: envOf(v.root, FRIEND), now: new Date("2027-01-04T04:00:00Z") });
			await sync.sync();
			await runBackup({ paths: v.friend, env: envOf(v.root, FRIEND), now: new Date("2027-01-05T04:00:00Z") });
			await sync.sync();
			const friendKeys = [...storage.objects.keys()].filter((k) => k.startsWith(`users/${FRIEND}/`)).sort();
			assert.deepEqual(friendKeys, [
				`users/${FRIEND}/learnharness-2027-01-04T04-00-00Z-daily.zip.lhbk`,
				`users/${FRIEND}/learnharness-2027-01-05T04-00-00Z-daily.zip.lhbk`,
			]);
			assert.ok(storage.objects.has(`users/admin/${ownerCopy.copy.name}.lhbk`), "pruning one account never touches another");
		} finally {
			storage.server.close();
		}
	});

	it("sends the study groups with the accounts file, and puts both back", async () => {
		const storage = await fakeStorage();
		try {
			const v = volume("groups");
			write(path.join(v.root, "groups", "g1.json"), '{"name":"Made-up reading group"}');
			fs.symlinkSync(v.owner.authFile, path.join(v.root, "groups", "linked.json"));
			write(path.join(v.root, "groups", "notes.txt"), "not a group");
			const sync = new OffsiteSync({ env: keys(storage.endpoint, v.root), accounts, log: quiet });
			const bundle = sync.lists()!;
			assert.deepEqual(Object.keys(bundle.files).sort(), ["accounts.json", "groups/g1.json"], "no links, no other files");
			await sync.sync();
			const key = [...storage.objects.keys()].find((k) => k.startsWith("accounts/"))!;
			const enc = path.join(tmp, "groups-bundle.json.lhbk");
			fs.writeFileSync(enc, storage.objects.get(key)!);
			execFileSync(process.execPath, ["scripts/decrypt-backup.mjs", enc], { env: { ...process.env, LH_BACKUP_PASSPHRASE: "pp" } });
			const fresh = path.join(tmp, "fresh-volume");
			execFileSync(process.execPath, ["scripts/unpack-accounts-backup.mjs", path.join(tmp, "groups-bundle.json"), fresh]);
			assert.equal(fs.readFileSync(path.join(fresh, "accounts.json"), "utf8"), fs.readFileSync(path.join(v.root, "accounts.json"), "utf8"));
			assert.equal(fs.readFileSync(path.join(fresh, "groups", "g1.json"), "utf8"), '{"name":"Made-up reading group"}');
			assert.throws(() => execFileSync(process.execPath, ["scripts/unpack-accounts-backup.mjs", path.join(tmp, "groups-bundle.json"), fresh], { stdio: "pipe" }), "never overwrites");
			// A change to a group goes on a later pass (at most hourly).
			write(path.join(v.root, "groups", "g1.json"), '{"name":"Renamed"}');
			await new OffsiteSync({ env: keys(storage.endpoint, v.root), accounts, log: quiet, now: () => new Date(Date.now() + 2 * 3_600_000) }).sync();
			assert.equal([...storage.objects.keys()].filter((k) => k.startsWith("accounts/")).length, 2);
		} finally {
			storage.server.close();
		}
	});

	it("never sends a before-restore safety copy", async () => {
		const storage = await fakeStorage();
		try {
			const v = volume("before-restore");
			await runBackup({ paths: v.owner, env: envOf(v.root, "admin"), kind: "before-restore", now: new Date("2027-01-02T04:00:00Z") });
			await new OffsiteSync({ env: keys(storage.endpoint, v.root), accounts: () => [], log: quiet }).sync();
			assert.deepEqual([...storage.objects.keys()].filter((k) => k.startsWith("users/")), []);
		} finally {
			storage.server.close();
		}
	});

	it("records a failed upload, tells the account, and waits before trying again", async () => {
		const storage = await fakeStorage(403);
		try {
			const v = volume("failing");
			await runBackup({ paths: v.friend, env: envOf(v.root, FRIEND), now: new Date("2027-01-02T04:00:00Z") });
			let now = new Date("2027-01-02T05:00:00Z");
			let puts = 0;
			const sync = new OffsiteSync({ env: keys(storage.endpoint, v.root), accounts, now: () => now, log: quiet, upload: async (...args) => { puts++; const { uploadOffsite } = await import("../src/server/backup-offsite.ts"); return uploadOffsite(...args); } });
			await sync.sync();
			assert.match(readOffsiteReport(envOf(v.root, FRIEND))!.lastError!, /403 \(AccessDenied\)/);
			assert.match(sync.status(FRIEND).lastError!, /AccessDenied/);
			const view = await (await handleBackupCopies(get(), { env: envOf(v.root, FRIEND), paths: v.friend })).json() as { status: { offsite?: { lastError?: string } } };
			assert.match(view.status.offsite?.lastError ?? "", /AccessDenied/);
			const first = puts;
			now = new Date("2027-01-02T05:10:00Z");
			await sync.sync();
			assert.equal(puts, first, "no retry within 30 minutes");
			now = new Date("2027-01-02T05:31:00Z");
			await sync.sync();
			assert.ok(puts > first, "tries again after 30 minutes");
		} finally {
			storage.server.close();
		}
	});

	it("says when off-site storage is not set up, or half set up", async () => {
		const v = volume("unset");
		await runBackup({ paths: v.friend, env: envOf(v.root, FRIEND), now: new Date("2027-01-02T04:00:00Z") });
		await new OffsiteSync({ env: { LH_ACCOUNTS_ROOT: v.root, LH_ACCOUNT_USERS: "off" }, accounts, log: quiet }).sync();
		assert.equal(readOffsiteReport(envOf(v.root, FRIEND))!.state, "not-set-up");
		const view = await (await handleBackupCopies(get(), { env: envOf(v.root, FRIEND), paths: v.friend })).json() as { offsite: { state: string } };
		assert.equal(view.offsite.state, "not-set-up");
		await new OffsiteSync({ env: { LH_ACCOUNTS_ROOT: v.root, LH_ACCOUNT_USERS: "off", LH_BACKUP_S3_BUCKET: "lh" }, accounts, log: quiet }).sync();
		const half = await (await handleBackupCopies(get(), { env: envOf(v.root, FRIEND), paths: v.friend })).json() as { offsite: { state: string; error: string } };
		assert.equal(half.offsite.state, "misconfigured");
		assert.match(half.offsite.error, /LH_BACKUP_PASSPHRASE/);
	});

	it("skips account ids that aren't folder ids", async () => {
		const v = volume("bad-id");
		await new OffsiteSync({ env: { LH_ACCOUNTS_ROOT: v.root, LH_ACCOUNT_USERS: "off" }, accounts: () => [{ id: "../../etc", username: "x" }], log: quiet }).sync();
		assert.deepEqual(fs.readdirSync(path.join(v.root, "offsite-reports")), ["admin.json"], "only the owner's report");
	});

	it("never follows a link planted in an account's backups folder", async () => {
		const storage = await fakeStorage();
		try {
			const v = volume("planted-link");
			fs.mkdirSync(v.friendBackups, { recursive: true });
			// The friend's process points a "copy" at the owner's keys.
			fs.symlinkSync(v.owner.authFile, path.join(v.friendBackups, "learnharness-2027-01-09T00-00-00Z-daily.zip"));
			await new OffsiteSync({ env: keys(storage.endpoint, v.root), accounts, log: quiet }).sync();
			assert.deepEqual([...storage.objects.keys()].filter((k) => k.startsWith("users/")), []);
			assert.match(readOffsiteReport(envOf(v.root, FRIEND))!.lastError!, /ELOOP|plain file/);
		} finally {
			storage.server.close();
		}
	});
});

describe("as root, with a system user per account", { skip: process.getuid?.() !== 0 }, () => {
	it("sends only copies the account's own user owns", async () => {
		const storage = await fakeStorage();
		try {
			const v = volume("other-owner");
			await runBackup({ paths: v.friend, env: envOf(v.root, FRIEND), now: new Date("2027-01-02T04:00:00Z") });
			// Root wrote this copy, not the friend's system user: it might not be theirs.
			const env = { ...keys(storage.endpoint, v.root), LH_ACCOUNT_USERS: undefined };
			await new OffsiteSync({ env, accounts: () => [{ id: FRIEND, username: "dana", uid: 20555 }], log: quiet }).sync();
			assert.deepEqual([...storage.objects.keys()].filter((k) => k.startsWith(`users/${FRIEND}/`)), []);
			const reportFile = OffsiteSync.reportFile(v.root, FRIEND);
			assert.equal(fs.statSync(reportFile).uid, 20555, "the report belongs to the account");
			assert.equal(fs.statSync(reportFile).mode & 0o777, 0o600);
			assert.equal(fs.statSync(path.dirname(reportFile)).mode & 0o777, 0o711);
			fs.chownSync(path.join(v.friendBackups, fs.readdirSync(v.friendBackups).find((n) => n.endsWith(".zip"))!), 20555, 20555);
			await new OffsiteSync({ env, accounts: () => [{ id: FRIEND, username: "dana", uid: 20555 }], log: quiet, now: () => new Date(Date.now() + 3_600_000) }).sync();
			assert.equal([...storage.objects.keys()].filter((k) => k.startsWith(`users/${FRIEND}/`)).length, 1);
		} finally {
			storage.server.close();
		}
	});
});

describe("the volume's top folder, as root", { skip: process.getuid?.() !== 0 }, () => {
	it("lets the owner's process replace its own files but not root's", () => {
		const root = path.join(tmp, "top-folder");
		fs.chmodSync(tmp, 0o755); // so uid 1000 can reach it, as it reaches /data
		write(path.join(root, "accounts.json"), "{}");
		fs.mkdirSync(path.join(root, "offsite-reports"), { recursive: true });
		write(path.join(root, "auth.json"), "{}");
		const env = { LH_ACCOUNTS_ROOT: root, LH_DATA_DIR: path.join(root, "data"), LH_AUTH_FILE: path.join(root, "auth.json"), HOME: path.join(root, "home"), LH_ADMIN_UID: "1000" };
		prepareFolders({ id: ADMIN_ID, username: "raz" }, env);
		const top = fs.statSync(root);
		assert.deepEqual([top.uid, top.gid, top.mode & 0o7777], [0, 1000, 0o1775]);
		const as1000 = (code: string) => spawnSync(process.execPath, ["-e", code], { uid: 1000, gid: 1000, encoding: "utf8" });
		const own = as1000(`const fs=require("fs");fs.writeFileSync(${JSON.stringify(path.join(root, "auth.json.tmp-1"))},'{"k":1}');fs.renameSync(${JSON.stringify(path.join(root, "auth.json.tmp-1"))},${JSON.stringify(path.join(root, "auth.json"))});`);
		assert.equal(own.status, 0, own.stderr);
		assert.equal(fs.readFileSync(path.join(root, "auth.json"), "utf8"), '{"k":1}');
		for (const name of ["accounts.json", "offsite-reports"]) {
			const swap = as1000(`require("fs").renameSync(${JSON.stringify(path.join(root, name))},${JSON.stringify(path.join(root, name + ".moved"))})`);
			assert.notEqual(swap.status, 0, `${name} can't be moved by the owner's process`);
			assert.ok(fs.existsSync(path.join(root, name)));
		}
	});
});

describe("internal routes from outside", () => {
	it("are found however the path is written", () => {
		for (const url of ["/api/internal/backup", "/api/%69nternal/backup", "/api/%2569nternal/busy", "//api//internal/busy", "/api/./internal/backup", "/x/../api/internal", "/api\\internal/backup", "/API/Internal/busy?x=1", "/api/internal/", "/api/%zz"]) {
			assert.equal(internalPath(url), true, url);
		}
		for (const url of ["/api/backup/copies", "/api/internals", "/internal", "/api/chats/internal"]) assert.equal(internalPath(url), false, url);
	});
});

describe("a copy before an account pauses", () => {
	const post = () => new Request("http://lh.example.com/api/internal/backup", { method: "POST", headers: { cookie } });

	it("makes one unless a copy is less than 6 hours old", async (t) => {
		t.mock.method(console, "log", () => {});
		const v = volume("pause");
		const first = await (await handlePauseBackup(post(), { env: childEnv, paths: v.friend })).json() as { copy?: string };
		assert.match(first.copy ?? "", /-daily\.zip$/);
		const second = await (await handlePauseBackup(post(), { env: childEnv, paths: v.friend })).json() as { skipped?: string };
		assert.equal(second.skipped, "recent copy");
		const off = await (await handlePauseBackup(post(), { env: { ...childEnv, LH_BACKUP: "off" }, paths: v.friend })).json() as { skipped?: string };
		assert.equal(off.skipped, "automatic backups are off");
	});

	it("needs a signed-in request", async () => {
		const v = volume("pause-auth");
		assert.equal((await handlePauseBackup(new Request("http://lh.example.com/api/internal/backup", { method: "POST" }), { env: childEnv, paths: v.friend })).status, 401);
	});
});

describe("disk use", () => {
	it("reads the volume's size and free room", () => {
		const disk = diskUse(tmp)!;
		assert.ok(disk.totalBytes > 0 && disk.freeBytes >= 0 && disk.usedBytes >= 0);
		assert.equal(typeof disk.warn, "boolean");
		assert.equal(diskUse(path.join(tmp, "missing")), null);
	});
});
