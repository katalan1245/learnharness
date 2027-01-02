/** Daily backups: copies beside the data folder, retention, encrypted
 *  off-site upload, and restoring a copy over current data. Made-up data only. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { unzipSync } from "fflate";
import { unstable_doesMiddlewareMatch as unstable_doesProxyMatch } from "next/experimental/testing/server";
import { config } from "../proxy.ts";
import { createSessionToken, hashPassword, SESSION_COOKIE } from "../src/server/cloud-auth.ts";
import { handleBackupRestore, type BackupPaths } from "../src/server/backup.ts";
import { decryptFile, DecryptError, encryptFile } from "../src/server/backup-crypto.ts";
import { listOffsite, offsiteConfig, pruneOffsite, signV4, uploadOffsite, type OffsiteConfig } from "../src/server/backup-offsite.ts";
import {
	backupDir,
	backupDue,
	backupSettings,
	checkCopy,
	copyName,
	handleBackupCopies,
	handleBackupCopyDownload,
	handleBackupCopyRestore,
	listCopies,
	parseCopyName,
	pruneCopies,
	readStatus,
	runBackup,
} from "../src/server/backup-schedule.ts";

const env = { LH_CLOUD: "1", LH_PASSWORD_HASH: await hashPassword("pw for tests"), LH_SESSION_SECRET: "c".repeat(64), LH_ALLOWED_HOSTS: "lh.example.com" };
const cookie = `${SESSION_COOKIE}=${createSessionToken(env)}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-daily-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function write(file: string, text: string) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
}

/** A made-up learner: one session, a paper, a graph and a flashcard deck. */
function server(name: string): BackupPaths {
	const root = path.join(tmp, name);
	const paths = { data: path.join(root, "data"), authFile: path.join(root, "auth.json") };
	write(path.join(paths.data, "chats", "demo.json"), JSON.stringify({ id: "demo", messages: ["What is a monad?"] }));
	write(path.join(paths.data, "uploads", "paper.pdf"), "%PDF-1.4 made-up paper");
	write(path.join(paths.data, "graph", "nodes.jsonl"), '{"id":"monads"}\n');
	write(path.join(paths.data, "core-plugin-data", "flashcards", "decks.json"), '[{"front":"functor","back":"map"}]');
	write(paths.authFile, '{"ANTHROPIC_API_KEY":"sk-made-up"}');
	return paths;
}

const post = (url: string) => new Request(`http://lh.example.com${url}`, { method: "POST", headers: { cookie, origin: "http://lh.example.com" } });
const get = (url: string) => new Request(`http://lh.example.com${url}`, { headers: { cookie } });

describe("settings and names", () => {
	it("reads defaults and limits", () => {
		assert.deepEqual(backupSettings({}), { auto: true, everyHours: 24, keep: 7, maxBytes: 150 * 1024 * 1024, offsiteKeep: 14 });
		assert.equal(backupSettings({ LH_BACKUP: "off" }).auto, false);
		assert.equal(backupSettings({ LH_BACKUP_KEEP: "3", LH_BACKUP_MAX_MB: "x" }).keep, 3);
		assert.equal(backupSettings({ LH_BACKUP_MAX_MB: "-1" }).maxBytes, 150 * 1024 * 1024);
	});

	it("puts copies beside the data folder, one folder per account", () => {
		assert.equal(backupDir({ data: "/data/data", authFile: "/data/auth.json" }, {}), "/data/backups");
		assert.equal(backupDir({ data: "/data/users/u1/data", authFile: "/data/users/u1/auth.json" }, {}), "/data/users/u1/backups");
		assert.throws(() => backupDir({ data: "/data/data", authFile: "" }, { LH_BACKUP_DIR: "/data/data/backups" }));
	});

	it("names copies by time and kind", () => {
		const name = copyName(new Date("2027-01-02T03:04:05.678Z"), "daily");
		assert.equal(name, "learnharness-2027-01-02T03-04-05Z-daily.zip");
		assert.deepEqual(parseCopyName(name), { kind: "daily", createdAt: "2027-01-02T03:04:05Z" });
		for (const bad of ["../x.zip", "learnharness-2027-01-02T03-04-05Z-daily.zip.part", "status.json", "learnharness-x-daily.zip"]) assert.equal(parseCopyName(bad), null, bad);
	});

	it("is due a day after the last success, and an hour after a failure", () => {
		const s = backupSettings({});
		const t = Date.parse("2027-01-02T00:00:00Z");
		assert.equal(backupDue({}, s, t), true);
		assert.equal(backupDue({ lastSuccessAt: "2027-01-01T01:00:00Z", lastAttemptAt: "2027-01-01T01:00:00Z" }, s, t), false);
		assert.equal(backupDue({ lastSuccessAt: "2026-12-31T23:00:00Z", lastAttemptAt: "2026-12-31T23:00:00Z" }, s, t), true);
		assert.equal(backupDue({ lastSuccessAt: "2026-12-30T00:00:00Z", lastAttemptAt: "2027-01-01T23:30:00Z" }, s, t), false);
		assert.equal(backupDue({ lastSuccessAt: "2026-12-30T00:00:00Z", lastAttemptAt: "2027-01-01T22:30:00Z" }, s, t), true);
	});
});

describe("making copies", () => {
	it("writes a restorable zip of sessions, papers, graph, cards and keys", async () => {
		const paths = server("make");
		const result = await runBackup({ paths, env: {}, now: new Date("2027-01-02T04:00:00Z") });
		assert.equal(result.offsite, "not-set-up");
		const dir = backupDir(paths, {});
		assert.deepEqual(listCopies(dir).map((c) => c.name), ["learnharness-2027-01-02T04-00-00Z-daily.zip"]);
		const files = unzipSync(fs.readFileSync(path.join(dir, result.copy.name)));
		for (const name of ["learnharness-backup.json", "data/chats/demo.json", "data/uploads/paper.pdf", "data/graph/nodes.jsonl", "data/core-plugin-data/flashcards/decks.json", "auth.json"]) assert.ok(files[name], name);
		assert.equal(readStatus(dir).lastSuccessAt, "2027-01-02T04:00:00.000Z");
		assert.equal(fs.statSync(path.join(dir, result.copy.name)).mode & 0o777, 0o600);
		assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith(".part")), []);
	});

	it("reads every copy back, and catches a damaged one", async () => {
		const paths = server("check");
		const result = await runBackup({ paths, env: {} });
		assert.deepEqual({ files: result.check.files, sessions: result.check.sessions }, { files: 5, sessions: 1 });
		assert.equal(readStatus(backupDir(paths, {})).lastCheck?.name, result.copy.name);
		const file = path.join(backupDir(paths, {}), result.copy.name);
		const bytes = fs.readFileSync(file);
		const at = bytes.indexOf(Buffer.from("data/uploads/paper.pdf")) + 40;
		bytes[at] = bytes[at]! ^ 0xff;
		const damaged = path.join(tmp, "damaged.zip");
		fs.writeFileSync(damaged, bytes);
		await assert.rejects(checkCopy(damaged), /checksum|unpack|damaged/);
		fs.writeFileSync(damaged, bytes.subarray(0, bytes.length - 30));
		await assert.rejects(checkCopy(damaged), /damaged/);
	});

	it("keeps the newest copies within the count and size limits", () => {
		const dir = path.join(tmp, "prune");
		fs.mkdirSync(dir);
		for (let day = 1; day <= 5; day++) fs.writeFileSync(path.join(dir, copyName(new Date(`2027-01-0${day}T04:00:00Z`), "daily")), Buffer.alloc(100));
		assert.equal(pruneCopies(dir, { keep: 3, maxBytes: 10_000 }).length, 2);
		assert.deepEqual(listCopies(dir).map((c) => c.createdAt.slice(0, 10)), ["2027-01-05", "2027-01-04", "2027-01-03"]);
		pruneCopies(dir, { keep: 10, maxBytes: 150 });
		assert.equal(listCopies(dir).length, 1, "the size limit keeps fewer");
		pruneCopies(dir, { keep: 10, maxBytes: 1 });
		assert.equal(listCopies(dir).length, 1, "the newest copy always stays");
	});
});

describe("encryption", () => {
	it("round-trips, and refuses a wrong passphrase or a changed byte", async () => {
		const plain = path.join(tmp, "plain.bin");
		fs.writeFileSync(plain, Buffer.from("made-up backup ".repeat(50_000)));
		const enc = path.join(tmp, "plain.bin.lhbk");
		await encryptFile(plain, enc, "correct horse");
		assert.ok(!fs.readFileSync(enc).includes(Buffer.from("made-up backup")), "no plaintext in the file");
		await decryptFile(enc, path.join(tmp, "back.bin"), "correct horse");
		assert.deepEqual(fs.readFileSync(path.join(tmp, "back.bin")), fs.readFileSync(plain));
		await assert.rejects(decryptFile(enc, path.join(tmp, "wrong.bin"), "wrong"), DecryptError);
		assert.equal(fs.existsSync(path.join(tmp, "wrong.bin")), false);
		const bytes = fs.readFileSync(enc);
		bytes[1000] = bytes[1000]! ^ 1;
		fs.writeFileSync(path.join(tmp, "tampered.lhbk"), bytes);
		await assert.rejects(decryptFile(path.join(tmp, "tampered.lhbk"), path.join(tmp, "t.bin"), "correct horse"), DecryptError);
	});

	it("the standalone decrypt script reads the same format", async () => {
		const paths = server("script");
		const copy = (await runBackup({ paths, env: {} })).copy;
		const zip = path.join(backupDir(paths, {}), copy.name);
		const enc = path.join(tmp, "script.zip.lhbk");
		await encryptFile(zip, enc, "script pass");
		execFileSync(process.execPath, [path.resolve("scripts/decrypt-backup.mjs"), enc], { env: { ...process.env, LH_BACKUP_PASSPHRASE: "script pass" }, stdio: "pipe" });
		assert.deepEqual(fs.readFileSync(path.join(tmp, "script.zip")), fs.readFileSync(zip));
	});
});

describe("off-site", () => {
	const full = { LH_BACKUP_S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com", LH_BACKUP_S3_BUCKET: "lh", LH_BACKUP_S3_ACCESS_KEY_ID: "id", LH_BACKUP_S3_SECRET_ACCESS_KEY: "secret", LH_BACKUP_PASSPHRASE: "pp" };

	it("is off until set, and names what is missing", () => {
		assert.equal(offsiteConfig({}), null);
		assert.match(offsiteConfig({ ...full, LH_BACKUP_PASSPHRASE: "" }) as string, /LH_BACKUP_PASSPHRASE/);
		assert.match(offsiteConfig({ ...full, LH_BACKUP_S3_ENDPOINT: "http://example.com" }) as string, /https/);
		const c = offsiteConfig({ ...full, LH_BACKUP_PREFIX: "/users/u1" }) as OffsiteConfig;
		assert.equal(c.prefix, "users/u1/");
		assert.equal(c.region, "auto");
		assert.match(offsiteConfig({ ...full, LH_BACKUP_PREFIX: "../x" }) as string, /\.\./);
		assert.equal((offsiteConfig({ ...full, LH_BACKUP_S3_ENDPOINT: "https://s3.us-west-004.backblazeb2.com" }) as OffsiteConfig).region, "us-west-004");
		assert.equal((offsiteConfig({ ...full, LH_BACKUP_S3_ENDPOINT: "https://s3.us-west-004.backblazeb2.com", LH_BACKUP_S3_REGION: "x" }) as OffsiteConfig).region, "x");
	});

	it("signs like AWS's published Signature V4 example", () => {
		// docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html, "GET Object".
		const authorization = signV4({
			method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/test.txt",
			headers: { range: "bytes=0-9", "x-amz-content-sha256": createHash("sha256").update("").digest("hex"), "x-amz-date": "20130524T000000Z" },
			payloadHash: createHash("sha256").update("").digest("hex"),
			accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
			region: "us-east-1", amzDate: "20130524T000000Z",
		});
		assert.equal(authorization, "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
	});

	/** A tiny in-memory S3: PUT, DELETE, and ListObjectsV2 with prefix and delimiter. */
	async function fakeStorage() {
		const objects = new Map<string, Buffer>();
		const log: { method: string; url: string; auth: string }[] = [];
		const server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const url = new URL(req.url!, "http://x");
				log.push({ method: req.method!, url: req.url!, auth: String(req.headers.authorization) });
				const key = decodeURIComponent(url.pathname.slice("/lh/".length));
				if (req.method === "PUT") { objects.set(key, Buffer.concat(chunks)); res.writeHead(200).end(); return; }
				if (req.method === "DELETE") { objects.delete(key); res.writeHead(204).end(); return; }
				const prefix = url.searchParams.get("prefix") ?? "";
				const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/")).sort();
				res.writeHead(200, { "content-type": "application/xml" }).end(`<ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key><Size>1</Size></Contents>`).join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`);
			});
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as { port: number }).port;
		return { objects, log, server, endpoint: `http://127.0.0.1:${port}` };
	}

	it("uploads an encrypted copy that decrypts to the same zip", async () => {
		const storage = await fakeStorage();
		try {
			const offEnv = { ...full, LH_BACKUP_S3_ENDPOINT: storage.endpoint, LH_BACKUP_PREFIX: "users/u1" };
			const paths = server("upload");
			const result = await runBackup({ paths, env: offEnv });
			assert.equal(result.offsite, "uploaded", result.offsiteError);
			const put = storage.log.filter((r) => r.method === "PUT");
			assert.equal(put.length, 1);
			assert.equal(put[0]!.url, `/lh/users/u1/${result.copy.name}.lhbk`);
			assert.match(put[0]!.auth, /^AWS4-HMAC-SHA256 Credential=id\/\d{8}\/auto\/s3\/aws4_request/);
			const body = storage.objects.get(`users/u1/${result.copy.name}.lhbk`)!;
			assert.ok(!body.includes(Buffer.from("sk-made-up")), "keys never leave in the clear");
			const enc = path.join(tmp, "received.lhbk");
			fs.writeFileSync(enc, body);
			await decryptFile(enc, path.join(tmp, "received.zip"), "pp");
			assert.deepEqual(fs.readFileSync(path.join(tmp, "received.zip")), fs.readFileSync(path.join(backupDir(paths, {}), result.copy.name)));
			assert.equal(readStatus(backupDir(paths, {})).offsite?.lastKey, `users/u1/${result.copy.name}.lhbk`);
			assert.deepEqual(fs.readdirSync(backupDir(paths, {})).filter((n) => n.includes(".lhbk")), [], "no encrypted leftovers");
		} finally {
			storage.server.close();
		}
	});

	it("keeps only the newest off-site copies, and never another account's", async () => {
		const storage = await fakeStorage();
		try {
			const c = offsiteConfig({ ...full, LH_BACKUP_S3_ENDPOINT: storage.endpoint }) as OffsiteConfig;
			for (let day = 1; day <= 5; day++) storage.objects.set(`${copyName(new Date(`2027-01-0${day}T04:00:00Z`), "daily")}.lhbk`, Buffer.from("x"));
			storage.objects.set(`users/u1/${copyName(new Date("2026-01-01T04:00:00Z"), "daily")}.lhbk`, Buffer.from("friend"));
			storage.objects.set("notes.txt", Buffer.from("not ours"));
			assert.equal((await listOffsite(c)).length, 5);
			assert.equal((await pruneOffsite(c, 2)).length, 3);
			assert.deepEqual([...storage.objects.keys()].sort(), [
				"learnharness-2027-01-04T04-00-00Z-daily.zip.lhbk",
				"learnharness-2027-01-05T04-00-00Z-daily.zip.lhbk",
				"notes.txt",
				"users/u1/learnharness-2026-01-01T04-00-00Z-daily.zip.lhbk",
			]);
			const list = storage.log.find((r) => r.method === "GET")!;
			assert.match(list.url, /\?delimiter=%2F&list-type=2&prefix=$/);
		} finally {
			storage.server.close();
		}
	});

	it("a failed upload keeps the local copy and records the error", async (t) => {
		t.mock.method(console, "warn", () => {});
		const paths = server("upload-fail");
		const result = await runBackup({ paths, env: full, upload: async () => { throw new Error("Storage answered 403 (AccessDenied)."); } });
		assert.equal(result.offsite, "failed");
		assert.equal(listCopies(backupDir(paths, {})).length, 1);
		assert.match(readStatus(backupDir(paths, {})).offsite?.lastError ?? "", /AccessDenied/);
	});

	it("never uploads when half set up", async (t) => {
		t.mock.method(console, "warn", () => {});
		const paths = server("half");
		const result = await runBackup({ paths, env: { ...full, LH_BACKUP_PASSPHRASE: "" }, upload: async () => assert.fail("no upload") });
		assert.equal(result.offsite, "failed");
		assert.match(result.offsiteError!, /LH_BACKUP_PASSPHRASE/);
	});

	it("reports an error answer from storage", async () => {
		const storage = http.createServer((_req, res) => { res.writeHead(403).end("<Error><Code>SignatureDoesNotMatch</Code></Error>"); });
		await new Promise<void>((resolve) => storage.listen(0, "127.0.0.1", resolve));
		try {
			const port = (storage.address() as { port: number }).port;
			const c = offsiteConfig({ ...full, LH_BACKUP_S3_ENDPOINT: `http://127.0.0.1:${port}` }) as OffsiteConfig;
			const file = path.join(tmp, "x.bin");
			fs.writeFileSync(file, "x");
			await assert.rejects(uploadOffsite(c, file, "x.bin"), /403 \(SignatureDoesNotMatch\)/);
		} finally {
			storage.close();
		}
	});
});

describe("restoring a copy", () => {
	it("puts yesterday's state back, saving today's first", async () => {
		const paths = server("restore");
		const yesterday = (await runBackup({ paths, env: {}, now: new Date("2027-01-01T04:00:00Z") })).copy;
		// Today: a new session, a deleted deck, a changed key.
		write(path.join(paths.data, "chats", "today.json"), "{}");
		fs.rmSync(path.join(paths.data, "core-plugin-data"), { recursive: true });
		write(paths.authFile, '{"ANTHROPIC_API_KEY":"sk-new"}');
		let restarts = 0;
		const response = await handleBackupCopyRestore(post(`/api/backup/copies/${yesterday.name}/restore`), yesterday.name, { env, paths, restart: () => { restarts++; } });
		const body = await response.json() as { ok: boolean; safetyCopy: string };
		assert.equal(response.status, 200, JSON.stringify(body));
		assert.equal(restarts, 1);
		assert.equal(fs.existsSync(path.join(paths.data, "chats", "today.json")), false);
		assert.equal(fs.readFileSync(path.join(paths.data, "core-plugin-data", "flashcards", "decks.json"), "utf8"), '[{"front":"functor","back":"map"}]');
		assert.equal(fs.readFileSync(path.join(paths.data, "uploads", "paper.pdf"), "utf8"), "%PDF-1.4 made-up paper");
		assert.equal(fs.readFileSync(paths.authFile, "utf8"), '{"ANTHROPIC_API_KEY":"sk-made-up"}');
		assert.match(body.safetyCopy, /-before-restore\.zip$/);
		assert.deepEqual(fs.readdirSync(path.dirname(paths.data)).filter((n) => n.startsWith(".lh-restore")), []);

		// And the restore can be undone with the safety copy.
		const undo = await handleBackupCopyRestore(post("/x"), body.safetyCopy, { env, paths, restart: () => {} });
		assert.equal(undo.status, 200);
		assert.equal(fs.readFileSync(path.join(paths.data, "chats", "today.json"), "utf8"), "{}");
		assert.equal(fs.readFileSync(paths.authFile, "utf8"), '{"ANTHROPIC_API_KEY":"sk-new"}');
	});

	it("a downloaded copy restores onto a fresh server (new volume)", async () => {
		const paths = server("source");
		const copy = (await runBackup({ paths, env: {} })).copy;
		const download = handleBackupCopyDownload(get(`/api/backup/copies/${copy.name}`), copy.name, { env, paths });
		assert.equal(download.status, 200);
		const bytes = Buffer.from(await download.arrayBuffer());
		const root = path.join(tmp, "new-volume");
		const fresh = { data: path.join(root, "data"), authFile: path.join(root, "auth.json") };
		fs.mkdirSync(fresh.data, { recursive: true });
		const restored = await handleBackupRestore(new Request("http://lh.example.com/api/backup/restore", { method: "PUT", body: bytes, headers: { cookie, origin: "http://lh.example.com" } }), { env, paths: fresh, restart: () => {} });
		assert.equal(restored.status, 200, await restored.clone().text());
		assert.equal(fs.readFileSync(path.join(fresh.data, "chats", "demo.json"), "utf8"), fs.readFileSync(path.join(paths.data, "chats", "demo.json"), "utf8"));
	});

	it("refuses names that are not copies, changing nothing", async () => {
		const paths = server("refuse");
		for (const name of ["../auth.json", "status.json", "learnharness-2027-01-02T03-04-05Z-daily.zip"]) {
			const response = await handleBackupCopyRestore(post("/x"), name, { env, paths, restart: () => assert.fail() });
			assert.equal(response.status, 404, name);
			assert.equal(handleBackupCopyDownload(get("/x"), name, { env, paths }).status, 404);
		}
		assert.ok(fs.existsSync(path.join(paths.data, "chats", "demo.json")));
	});

	it("refuses a damaged copy before touching anything", async () => {
		const paths = server("damaged");
		const dir = backupDir(paths, {});
		fs.mkdirSync(dir, { recursive: true });
		const name = copyName(new Date(), "manual");
		fs.writeFileSync(path.join(dir, name), "not a zip");
		const response = await handleBackupCopyRestore(post("/x"), name, { env, paths, restart: () => assert.fail() });
		assert.equal(response.status, 400);
		assert.ok(fs.existsSync(path.join(paths.data, "chats", "demo.json")));
		assert.equal(listCopies(dir).length, 1, "no safety copy for a refused restore");
	});
});

describe("HTTP", () => {
	it("lists copies and backs up now", async () => {
		const paths = server("http");
		const made = await handleBackupCopies(post("/api/backup/copies"), { env, paths });
		assert.equal(made.status, 200, await made.clone().text());
		const listed = await (await handleBackupCopies(get("/api/backup/copies"), { env, paths })).json() as { copies: { kind: string }[]; offsite: { state: string } };
		assert.equal(listed.copies.length, 1);
		assert.equal(listed.copies[0]!.kind, "manual");
		assert.equal(listed.offsite.state, "not-set-up");
	});

	it("needs a signed-in same-origin request in cloud mode", async () => {
		const paths = server("http-auth");
		assert.equal((await handleBackupCopies(new Request("http://lh.example.com/api/backup/copies"), { env, paths })).status, 401);
		assert.equal((await handleBackupCopies(new Request("http://lh.example.com/api/backup/copies", { method: "POST", headers: { cookie, origin: "https://evil.example" } }), { env, paths })).status, 403);
		assert.equal((await handleBackupCopies(get("/api/backup/copies"), { env: {}, paths })).status, 404);
		assert.equal((await handleBackupCopyRestore(new Request("http://lh.example.com/x", { method: "POST" }), "x", { env, paths })).status, 401);
	});

	it("the copy routes stay behind Proxy", () => {
		const matches = (pathname: string) => unstable_doesProxyMatch({ config, nextConfig: {}, url: "http://lh.example.com" + pathname });
		assert.equal(matches("/api/backup/copies"), true);
		assert.equal(matches("/api/backup/copies/learnharness-2027-01-02T03-04-05Z-daily.zip/restore"), true);
	});
});
