/** Cloud backup & restore: desktop → cloud migration and the owner's backups. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { zipSync } from "fflate";
import { unstable_doesMiddlewareMatch as unstable_doesProxyMatch } from "next/experimental/testing/server";
import { config } from "../proxy.ts";
import { createSessionToken, hashPassword, SESSION_COOKIE } from "../src/server/cloud-auth.ts";
import { backupEntries, handleBackupDownload, handleBackupRestore, restoreTarget, serverIsFresh, type BackupPaths } from "../src/server/backup.ts";

const env = { LH_CLOUD: "1", LH_PASSWORD_HASH: await hashPassword("pw for tests"), LH_SESSION_SECRET: "b".repeat(64), LH_ALLOWED_HOSTS: "lh.example.com" };
const cookie = `${SESSION_COOKIE}=${createSessionToken(env)}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-backup-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function serverPaths(name: string): BackupPaths {
	const root = path.join(tmp, name);
	fs.mkdirSync(path.join(root, "data"), { recursive: true });
	return { data: path.join(root, "data"), authFile: path.join(root, "auth.json") };
}

function write(file: string, text: string) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
}

function restoreRequest(body: BodyInit | null, headers: Record<string, string> = {}) {
	return new Request("http://lh.example.com/api/backup/restore", { method: "PUT", body, headers: { cookie, origin: "http://lh.example.com", ...headers }, duplex: "half" } as RequestInit);
}

/** A desktop userData folder, as electron/main.cjs lays it out. */
function desktopFolder(): string {
	const root = path.join(tmp, "desktop");
	write(path.join(root, "data", "chats", "abc.json"), JSON.stringify({ id: "abc", messages: ["hello"] }));
	write(path.join(root, "data", "graph", "nodes.jsonl"), '{"id":"n1"}\n');
	write(path.join(root, "data", "settings.json"), '{"version":1}');
	write(path.join(root, "data", "core-plugin-data", "flashcards", "decks.json"), "[1,2,3]");
	write(path.join(root, "data", "chats", "abc.json.tmp-1"), "partial write");
	write(path.join(root, "auth.json"), '{"ANTHROPIC_API_KEY":"sk-test"}');
	return root;
}

describe("archive names", () => {
	it("accept only the backup layout", () => {
		assert.deepEqual(restoreTarget("data/chats/a.json"), { kind: "data", relative: "chats/a.json" });
		assert.deepEqual(restoreTarget("auth.json"), { kind: "credential", relative: "auth.json" });
		assert.equal(restoreTarget("data/chats/"), "directory");
		for (const name of ["../x", "data/../auth.json", "data//x", "/etc/passwd", "C:/x", "data\\x", "other/x", "data/./x", "evil.json"]) {
			assert.equal(restoreTarget(name), null, name);
		}
	});
});

describe("desktop → cloud migration", () => {
	const desktop = desktopFolder();
	const cwd = fs.mkdtempSync(path.join(tmp, "cwd-"));
	execFileSync(process.execPath, [path.resolve("scripts/backup-local.mjs"), "--from", desktop], { cwd, stdio: "pipe" });
	const archive = path.join(cwd, fs.readdirSync(cwd).find((name) => name.endsWith(".zip"))!);

	it("restores everything onto a fresh server and restarts it", async () => {
		const paths = serverPaths("fresh");
		write(path.join(paths.data, "settings.json"), '{"version":1,"claudeCode":{"enabled":true}}');
		assert.equal(serverIsFresh(paths), true, "settings alone do not count as work");
		let restarts = 0;
		const response = await handleBackupRestore(restoreRequest(fs.readFileSync(archive)), { env, paths, restart: () => { restarts++; } });
		assert.equal(response.status, 200, await response.clone().text());
		assert.equal(restarts, 1);
		assert.equal(fs.readFileSync(path.join(paths.data, "chats", "abc.json"), "utf8"), JSON.stringify({ id: "abc", messages: ["hello"] }));
		assert.equal(fs.readFileSync(path.join(paths.data, "graph", "nodes.jsonl"), "utf8"), '{"id":"n1"}\n');
		assert.equal(fs.readFileSync(path.join(paths.data, "core-plugin-data", "flashcards", "decks.json"), "utf8"), "[1,2,3]");
		assert.equal(fs.readFileSync(path.join(paths.data, "settings.json"), "utf8"), '{"version":1}', "the backup's settings win");
		assert.equal(fs.readFileSync(paths.authFile, "utf8"), '{"ANTHROPIC_API_KEY":"sk-test"}');
		assert.equal(fs.existsSync(path.join(paths.data, "chats", "abc.json.tmp-1")), false, "temporaries are not backed up");
		assert.deepEqual(fs.readdirSync(path.dirname(paths.data)).filter((name) => name.startsWith(".lh-restore")), [], "staging is cleaned up");
		assert.equal(serverIsFresh(paths), false);
	});

	it("never overwrites a server that already has work", async () => {
		const paths = serverPaths("busy");
		write(path.join(paths.data, "chats", "mine.json"), "{}");
		const response = await handleBackupRestore(restoreRequest(fs.readFileSync(archive)), { env, paths, restart: () => assert.fail("no restart") });
		assert.equal(response.status, 409);
		assert.equal(fs.readFileSync(path.join(paths.data, "chats", "mine.json"), "utf8"), "{}");
	});

	it("a cloud download restores to the same content (round trip)", async () => {
		const source = serverPaths("fresh");
		const download = handleBackupDownload(new Request("http://lh.example.com/api/backup", { headers: { cookie } }), env, source);
		assert.equal(download.status, 200);
		assert.match(download.headers.get("content-disposition")!, /learnharness-backup-\d{4}-\d{2}-\d{2}\.zip/);
		const bytes = Buffer.from(await download.arrayBuffer());
		const target = serverPaths("second");
		const response = await handleBackupRestore(restoreRequest(bytes), { env, paths: target, restart: () => {} });
		assert.equal(response.status, 200, await response.clone().text());
		const names = (paths: BackupPaths) => backupEntries(paths).map(([name]) => name).sort();
		assert.deepEqual(names(target), names(source));
		for (const [name, file] of backupEntries(source)) {
			const twin = name === "auth.json" ? target.authFile : path.join(target.data, name.slice("data/".length));
			assert.deepEqual(fs.readFileSync(twin), fs.readFileSync(file), name);
		}
	});
});

describe("restore refusals", () => {
	it("refuses archives that are not backups or that escape the data folder, changing nothing", async () => {
		for (const files of <Record<string, Uint8Array>[]>[
			{ "data/chats/a.json": new Uint8Array([1]) },
			{ "learnharness-backup.json": new TextEncoder().encode('{"format":1}'), "data/../../evil": new Uint8Array([1]) },
			{ "learnharness-backup.json": new TextEncoder().encode('{"format":99}') },
		]) {
			const paths = serverPaths(`refuse-${Math.random().toString(36).slice(2)}`);
			const response = await handleBackupRestore(restoreRequest(Buffer.from(zipSync(files))), { env, paths, restart: () => assert.fail("no restart") });
			assert.equal(response.status, 400, await response.clone().text());
			assert.deepEqual(fs.readdirSync(paths.data), []);
			assert.equal(fs.existsSync(paths.authFile), false);
		}
		const paths = serverPaths("junk");
		assert.equal((await handleBackupRestore(restoreRequest("not a zip at all"), { env, paths, restart: () => assert.fail() })).status, 400);
	});

	it("refuses oversize uploads", async () => {
		const paths = serverPaths("big");
		const response = await handleBackupRestore(restoreRequest(new Uint8Array(4096)), { env, paths, maxBytes: 1024, restart: () => assert.fail() });
		assert.equal(response.status, 413);
	});

	it("requires a signed-in same-origin request and cloud mode", async () => {
		const paths = serverPaths("auth");
		const anonymous = new Request("http://lh.example.com/api/backup/restore", { method: "PUT", body: "x" });
		assert.equal((await handleBackupRestore(anonymous, { env, paths })).status, 401);
		assert.equal((await handleBackupRestore(restoreRequest("x", { origin: "https://evil.example" }), { env, paths })).status, 403);
		assert.equal((await handleBackupRestore(restoreRequest("x"), { env: {}, paths })).status, 404);
		assert.equal(handleBackupDownload(new Request("http://lh.example.com/api/backup"), env, paths).status, 401);
	});

	it("restore is outside Proxy (large bodies); download stays behind it", () => {
		const matches = (pathname: string) => unstable_doesProxyMatch({ config, nextConfig: {}, url: "http://lh.example.com" + pathname });
		assert.equal(matches("/api/backup/restore"), false);
		assert.equal(matches("/api/backup"), true);
	});
});
