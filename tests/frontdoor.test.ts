/**
 * Accounts (docs/accounts.md): the front door's accounts file, its sign-in
 * cookies, what each account's process may see, and the HTTP front door
 * itself with a stand-in account server (fixtures/frontdoor/echo-server.mjs).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { ACCOUNT_ADMIN_HEADER, ACCOUNT_NAME_HEADER, ACCOUNT_OWNER_HEADER, FRONT_DOOR_HEADER, GATE_HEADER, createSessionToken, hashPassword, pluginInstallRefusal, requestAccount, requestAuthenticated, requestGatePassed, cloudConfigError } from "../src/server/cloud-auth.ts";
import { ADMIN_ID, AccountsStore, INVITE_TTL_MS, checkUsername } from "../src/frontdoor/accounts.ts";
import { ChildManager, accountPaths, childEnv, prepareVolume } from "../src/frontdoor/children.ts";
import { createAccountToken, createGateToken, verifyAccountToken, verifyGateToken } from "../src/frontdoor/session.ts";
import { createFrontDoor } from "../src/frontdoor/server.ts";
import { StorageMeter } from "../src/frontdoor/storage.ts";
import { LoginRateLimiter } from "../src/server/cloud-auth.ts";

const SECRET = "s".repeat(40);
let adminHash = "";
let sitePasswordHash = "";
before(async () => { adminHash = await hashPassword("admin password"); sitePasswordHash = await hashPassword("site password"); });

function tempRoot(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "lh-frontdoor-"));
}

describe("accounts file", () => {
	it("makes an account from an invite once, and refuses taken names", async () => {
		const store = new AccountsStore(tempRoot(), {});
		const { token } = store.createLink("invite");
		assert.ok(store.findLink(token));
		const account = store.acceptInvite(token, "dana", "hash-1");
		assert.ok(!("error" in account));
		assert.equal(store.byUsername("DANA")?.id, account.id);
		assert.equal(store.findLink(token), undefined, "the link is used up");
		assert.deepEqual(store.acceptInvite(token, "lee", "hash-2"), { error: "This link has expired or was already used." });
		const second = store.createLink("invite").token;
		assert.deepEqual(store.acceptInvite(second, "dana", "hash-2"), { error: "That username is taken." });
		assert.deepEqual(store.acceptInvite(second, "admin", "hash-2"), { error: "That username is taken." });
		assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
		assert.ok(!fs.readFileSync(store.file, "utf-8").includes(token), "only the token's hash is stored");
	});

	it("expires links after 7 days", () => {
		let now = Date.parse("2027-01-01T00:00:00Z");
		const store = new AccountsStore(tempRoot(), {}, () => now);
		const { token } = store.createLink("invite");
		now += INVITE_TTL_MS + 1;
		assert.equal(store.findLink(token), undefined);
		assert.deepEqual(store.openLinks(), []);
	});

	it("caps the number of accounts", () => {
		const store = new AccountsStore(tempRoot(), { LH_MAX_ACCOUNTS: "1" });
		store.acceptInvite(store.createLink("invite").token, "one", "h");
		assert.deepEqual(store.acceptInvite(store.createLink("invite").token, "two", "h"), { error: "This server has no room for more accounts. Ask the admin." });
	});

	it("resets a password with a reset link", () => {
		const store = new AccountsStore(tempRoot(), {});
		const account = store.acceptInvite(store.createLink("invite").token, "dana", "old");
		assert.ok(!("error" in account));
		const { token } = store.createLink("reset", account.id);
		const updated = store.acceptReset(token, "new");
		assert.ok(!("error" in updated));
		assert.equal(store.byId(account.id)?.passwordHash, "new");
	});

	it("moves a removed account's folder aside instead of deleting it", () => {
		const root = tempRoot();
		const store = new AccountsStore(root, {});
		const account = store.acceptInvite(store.createLink("invite").token, "dana", "h");
		assert.ok(!("error" in account));
		const folder = path.join(root, "users", account.id, "data");
		fs.mkdirSync(folder, { recursive: true });
		fs.writeFileSync(path.join(folder, "note.txt"), "keep me");
		const result = store.remove(account.id);
		assert.ok(result.ok && result.movedTo);
		assert.equal(fs.readFileSync(path.join(result.movedTo!, "data", "note.txt"), "utf-8"), "keep me");
		assert.equal(store.byId(account.id), undefined);
	});

	it("refuses a corrupt file instead of treating it as empty", () => {
		const root = tempRoot();
		fs.writeFileSync(path.join(root, "accounts.json"), "{not json");
		assert.throws(() => new AccountsStore(root, {}).list());
	});

	it("checks usernames", () => {
		assert.deepEqual(checkUsername(" Dana "), { username: "dana" });
		assert.ok("error" in checkUsername("a"));
		assert.ok("error" in checkUsername("../x"));
	});
});

describe("sign-in cookies", () => {
	const env = { LH_SESSION_SECRET: SECRET, LH_PASSWORD_HASH: "", LH_CLOUD: "1" };

	it("signs a friend in until their password changes", () => {
		const store = new AccountsStore(tempRoot(), {});
		const account = store.acceptInvite(store.createLink("invite").token, "dana", "hash-1");
		assert.ok(!("error" in account));
		const token = createAccountToken(account.id, "hash-1", env);
		assert.deepEqual(verifyAccountToken(token, store, "admin", env), { id: account.id, username: "dana", admin: false, owner: false });
		store.setPassword(account.id, "hash-2");
		assert.equal(verifyAccountToken(token, store, "admin", env), null);
	});

	it("lets a cookie from before accounts in as the admin only until the admin has a password", () => {
		let now = Date.parse("2027-01-02T00:00:00Z");
		const store = new AccountsStore(tempRoot(), {}, () => now);
		const full = { ...env, LH_PASSWORD_HASH: adminHash };
		const old = createSessionToken(full, now - 1000);
		store.ensureStarted();
		assert.deepEqual(verifyAccountToken(old, store, "raz", full, now), { id: ADMIN_ID, username: "raz", admin: true, owner: true });
		assert.equal(verifyAccountToken(old.slice(0, -2) + "xx", store, "raz", full, now), null);
		// Made after accounts were switched on (by a rollback, say): never the admin.
		now += 60_000;
		assert.equal(verifyAccountToken(createSessionToken(full, now), store, "raz", full, now), null);
		store.setAdminPassword("admin-own-hash");
		assert.equal(verifyAccountToken(old, store, "raz", full, now), null);
		const fresh = createAccountToken(ADMIN_ID, "admin-own-hash", full, now);
		assert.deepEqual(verifyAccountToken(fresh, store, "raz", full, now), { id: ADMIN_ID, username: "raz", admin: true, owner: true });
	});

	it("signs gate cookies with the site password", () => {
		const full = { ...env, LH_PASSWORD_HASH: adminHash };
		const gate = createGateToken(full);
		assert.equal(verifyGateToken(gate, full), true);
		assert.equal(verifyGateToken(gate, { ...full, LH_PASSWORD_HASH: "other" }), false);
		assert.equal(verifyGateToken(gate.slice(0, -2) + "xx", full), false);
	});

	it("rejects a cookie for a removed account", () => {
		const store = new AccountsStore(tempRoot(), {});
		const account = store.acceptInvite(store.createLink("invite").token, "dana", "h");
		assert.ok(!("error" in account));
		const token = createAccountToken(account.id, "h", env);
		store.remove(account.id);
		assert.equal(verifyAccountToken(token, store, "admin", env), null);
	});
});

describe("an account's process", () => {
	const serverEnv = {
		PATH: "/usr/bin", LH_PASSWORD_HASH: "hash", LH_SESSION_SECRET: SECRET, CLAUDE_CODE_OAUTH_TOKEN: "claude-token",
		OPENROUTER_API_KEY: "raz-key", LH_ALLOWED_HOSTS: "learn.example.com", LH_BACKUP_S3_BUCKET: "b", LH_BACKUP_S3_SECRET_ACCESS_KEY: "s3-secret", LH_BACKUP_DIR: "/data/backups", LH_BACKUP_PASSPHRASE: "p", LH_BACKUP_KEEP: "2", LH_ADMIN_PASSWORD_HASH: "h",
		LH_DATA_DIR: "/data/data", LH_AUTH_FILE: "/data/auth.json", HOME: "/data/home", LH_ACCOUNTS_ROOT: "/data",
	};

	it("gives a friend only the shared settings and their own folders", () => {
		const env = childEnv({ id: "abcdef123456", username: "dana" }, 4100, "x".repeat(40), serverEnv);
		assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
		assert.equal(env.OPENROUTER_API_KEY, undefined);
		assert.equal(env.LH_PASSWORD_HASH, undefined);
		assert.equal(env.LH_SESSION_SECRET, undefined);
		assert.equal(env.LH_DATA_DIR, "/data/users/abcdef123456/data");
		assert.equal(env.LH_AUTH_FILE, "/data/users/abcdef123456/auth.json");
		assert.equal(env.HOME, "/data/users/abcdef123456/home");
		assert.equal(env.LH_BACKUP_PREFIX, undefined);
		assert.equal(env.LH_BACKUP_S3_BUCKET, undefined, "off-site keys stay in the front door");
		assert.equal(env.LH_BACKUP_OFFSITE, "front-door");
		assert.equal(env.LH_BACKUP_OFFSITE_REPORT, "/data/offsite-reports/abcdef123456.json");
		assert.equal(env.LH_BACKUP_PASSPHRASE, undefined);
		assert.equal(env.LH_BACKUP_KEEP, "2");
		assert.equal(env.LH_RESTORE_MAX_MB, "300");
		assert.equal(env.LH_BACKUP_DIR, undefined, "a friend's copies stay in their own folder");
		assert.equal(env.LH_SHARE_DIR, "/data/shares");
		assert.equal(env.LH_ACCOUNT_NAME, "dana");
		assert.equal(env.HOSTNAME, "127.0.0.1");
		assert.equal(env.LH_ALLOWED_HOSTS, "learn.example.com");
	});

	it("keeps the admin's data where it always was, with the Claude token", () => {
		const env = childEnv({ id: ADMIN_ID, username: "raz" }, 4100, "x".repeat(40), serverEnv);
		assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, "claude-token");
		assert.equal(env.OPENROUTER_API_KEY, "raz-key");
		assert.equal(env.LH_PASSWORD_HASH, undefined);
		assert.equal(env.LH_SESSION_SECRET, undefined);
		assert.deepEqual(accountPaths({ id: ADMIN_ID, username: "raz" }, serverEnv), { data: "/data/data", authFile: "/data/auth.json", home: "/data/home" });
		assert.equal(env.LH_BACKUP_PREFIX, undefined);
		assert.equal(env.LH_BACKUP_PASSPHRASE, undefined, "the owner's process is like any other: the front door sends its copies");
		assert.equal(env.LH_BACKUP_S3_SECRET_ACCESS_KEY, undefined);
		assert.equal(env.LH_BACKUP_OFFSITE, "front-door");
		assert.equal(env.LH_ADMIN_PASSWORD_HASH, undefined);
	});

	it("trusts only requests with its own secret", () => {
		const env = { LH_CLOUD: "1", LH_FRONT_DOOR_SECRET: "y".repeat(40) };
		assert.equal(cloudConfigError(env), null, "no password settings needed behind the front door");
		const signed = new Request("http://x/", { headers: { [FRONT_DOOR_HEADER]: "y".repeat(40), [ACCOUNT_NAME_HEADER]: "dana", [ACCOUNT_ADMIN_HEADER]: "0" } });
		assert.equal(requestAuthenticated(signed, env), true);
		assert.deepEqual(requestAccount(signed, env), { username: "dana", admin: false, owner: false });
		const gateOnly = new Request("http://x/", { headers: { [FRONT_DOOR_HEADER]: "y".repeat(40), [GATE_HEADER]: "1" } });
		assert.equal(requestAuthenticated(gateOnly, env), false, "the site password alone is not a sign-in");
		assert.equal(requestGatePassed(gateOnly, env), true);
		assert.equal(requestGatePassed(new Request("http://x/", { headers: { [GATE_HEADER]: "1" } }), env), false);
		assert.equal(requestAuthenticated(new Request("http://x/", { headers: { [FRONT_DOOR_HEADER]: "z".repeat(40), [ACCOUNT_NAME_HEADER]: "dana" } }), env), false);
		assert.ok(pluginInstallRefusal(signed, env), "friends can't install plugins");
		assert.ok(pluginInstallRefusal(new Request("http://x/", { headers: { [FRONT_DOOR_HEADER]: "y".repeat(40), [ACCOUNT_NAME_HEADER]: "dana", [ACCOUNT_ADMIN_HEADER]: "1" } }), env), "an admin who isn't the owner can't either");
		assert.equal(pluginInstallRefusal(new Request("http://x/", { headers: { [FRONT_DOOR_HEADER]: "y".repeat(40), [ACCOUNT_NAME_HEADER]: "raz", [ACCOUNT_ADMIN_HEADER]: "1", "x-lh-account-owner": "1" } }), env), null);
		assert.equal(pluginInstallRefusal(signed, {}), null, "single-user servers are unchanged");
		assert.equal(requestAuthenticated(new Request("http://x/"), env), false);
		const cookieOnly = new Request("http://x/", { headers: { cookie: `lh_session=${createSessionToken({ LH_CLOUD: "1", LH_SESSION_SECRET: SECRET, LH_PASSWORD_HASH: adminHash })}` } });
		assert.equal(requestAuthenticated(cookieOnly, env), false, "a cookie alone is not enough behind the front door");
	});
});

describe("the front door", () => {
	const root = tempRoot();
	let env: Record<string, string>;
	let store: AccountsStore;
	let children: ChildManager;
	let base = "";
	let server: ReturnType<typeof createFrontDoor>;
	const meter = new StorageMeter();

	before(async () => {
		env = {
			PATH: process.env.PATH ?? "", LH_PASSWORD_HASH: sitePasswordHash, LH_ACCOUNT_STORAGE_MB: "1", LH_SESSION_SECRET: SECRET, LH_ADMIN_USERNAME: "raz",
			CLAUDE_CODE_OAUTH_TOKEN: "claude-token", LH_ACCOUNTS_ROOT: root, LH_DATA_DIR: path.join(root, "data"),
			LH_AUTH_FILE: path.join(root, "auth.json"), HOME: path.join(root, "home"),
		};
		store = new AccountsStore(root, env);
		store.ensureStarted();
		prepareVolume(env);
		children = new ChildManager({ env, serverScript: path.resolve("tests/fixtures/frontdoor/echo-server.mjs"), log: (l) => { if (process.env.DEBUG_FD) console.error(l); } });
		server = createFrontDoor({ env, store, children, limiter: new LoginRateLimiter(), storage: meter });
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});
	after(async () => {
		server.close();
		await children.closeAll();
	});

	async function post(pathname: string, body: object, cookie?: string) {
		const response = await fetch(base + pathname, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
		return { response, body: await response.json() as Record<string, unknown>, cookie: response.headers.get("set-cookie")?.split(";")[0] };
	}
	let gate = "";
	async function signIn(username: string, password: string) {
		gate ||= (await post("/api/auth/login", { password: "site password" })).cookie!;
		const result = await post("/api/auth/login", { username, password }, gate);
		return result.cookie!;
	}

	it("asks for the site password before any personal sign-in", async () => {
		assert.equal((await post("/api/auth/login", { username: "raz", password: "admin own password" })).response.status, 401);
		assert.equal((await post("/api/auth/login", { password: "nope" })).response.status, 401);
		const site = await post("/api/auth/login", { password: "site password" });
		assert.equal(site.response.status, 200);
		assert.match(site.cookie ?? "", /^lh_gate=g1\./);
		// Past the site password, the admin still has no password of their own.
		const early = await post("/api/auth/login", { username: "raz", password: "site password" }, site.cookie);
		assert.equal(early.response.status, 409);
		// The admin's device from before accounts gets in and sets one.
		const oldCookie = `lh_session=${createSessionToken({ ...env, LH_CLOUD: "1" }, Date.now() - 60_000)}`;
		const me = await (await fetch(`${base}/api/accounts/me`, { headers: { cookie: oldCookie } })).json() as Record<string, unknown>;
		assert.deepEqual(me, { username: "raz", admin: true, owner: true, adminPasswordSet: false, adminPasswordFromEnv: false });
		const same = await post("/api/accounts/me/password", { next: "site password" }, oldCookie);
		assert.equal(same.response.status, 400, "not the site password again");
		const set = await post("/api/accounts/me/password", { next: "admin own password" }, oldCookie);
		assert.equal(set.response.status, 200);
		assert.equal((await fetch(`${base}/api/accounts/me`, { headers: { cookie: oldCookie } })).status, 401, "the old cookie no longer signs in as the admin");
		assert.equal((await post("/api/auth/login", { username: "raz", password: "site password" }, site.cookie)).response.status, 401, "the site password doesn't open the admin account");
		const named = await post("/api/auth/login", { username: "Raz", password: "admin own password" }, site.cookie);
		assert.equal(named.response.status, 200);
		assert.match(named.cookie ?? "", /^lh_session=v2\.admin\./);
	});

	it("keeps the invite page and its API behind the site password", async () => {
		assert.equal((await post("/api/auth/invite", { token: "x".repeat(32) })).response.status, 401);
	});

	it("invites a friend, who then reaches only their own process", async () => {
		const adminCookie = await signIn("raz", "admin own password");
		const invite = await post("/api/accounts/invites", {}, adminCookie);
		assert.equal(invite.response.status, 200);
		const token = String(invite.body.url).split("#")[1]!;
		const info = await post("/api/auth/invite", { token }, gate);
		assert.deepEqual(info.body, { kind: "invite", skipSitePassword: true });
		const short = await post("/api/auth/invite", { token, username: "dana", password: "short" }, gate);
		assert.equal(short.response.status, 400);
		const joined = await post("/api/auth/invite", { token, username: "dana", password: "dana password" }, gate);
		assert.equal(joined.response.status, 200);
		const friendCookie = joined.cookie!;

		// The friend's request carries their own process's secret and their name, and
		// nothing the browser sent pretending to be the front door.
		const page = await fetch(`${base}/settings`, { headers: { cookie: `${friendCookie}; theme=dark`, [FRONT_DOOR_HEADER]: "forged", [ACCOUNT_ADMIN_HEADER]: "1" } });
		const echoed = await page.json() as { headers: Record<string, string>; env: Record<string, string> };
		assert.equal(echoed.headers[ACCOUNT_NAME_HEADER], "dana");
		assert.equal(echoed.headers[ACCOUNT_ADMIN_HEADER], "0");
		assert.equal(echoed.headers[FRONT_DOOR_HEADER], echoed.env.LH_FRONT_DOOR_SECRET);
		assert.equal(echoed.headers.cookie, "theme=dark", "the session cookie stays at the front door");
		const withGate = await (await fetch(`${base}/settings`, { headers: { cookie: `${gate}; ${friendCookie}` } })).json() as { headers: Record<string, string> };
		assert.equal(withGate.headers.cookie, undefined, "so does the site-password cookie");
		const account = store.byUsername("dana")!;
		assert.equal(echoed.env.LH_DATA_DIR, path.join(root, "users", account.id, "data"));
		assert.equal(echoed.env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
		assert.equal(echoed.env.LH_PASSWORD_HASH, undefined);

		const adminPage = await (await fetch(`${base}/settings`, { headers: { cookie: adminCookie } })).json() as { headers: Record<string, string>; env: Record<string, string> };
		assert.equal(adminPage.headers[ACCOUNT_ADMIN_HEADER], "1");
		assert.equal(adminPage.env.LH_DATA_DIR, path.join(root, "data"));
		assert.notEqual(adminPage.env.LH_FRONT_DOOR_SECRET, echoed.env.LH_FRONT_DOOR_SECRET, "each process has its own secret");

		// Friends can't manage accounts.
		assert.equal((await fetch(`${base}/api/accounts`, { headers: { cookie: friendCookie } })).status, 403);
		const list = await (await fetch(`${base}/api/accounts`, { headers: { cookie: adminCookie } })).json() as { accounts: { username: string; offsite: object }[]; disk: { totalMB: number; freeMB: number; warn: boolean } | null; offsite: { state: string } };
		assert.deepEqual(list.accounts.map((a) => a.username), ["dana"]);
		assert.ok(list.disk && list.disk.totalMB > 0 && typeof list.disk.warn === "boolean", "the People page shows the disk");
		assert.equal(list.offsite.state, "not-set-up");
		assert.deepEqual(list.accounts[0]!.offsite, {});
	});

	it("shows only the site-password page without the site password, at every address", async () => {
		for (const pathname of ["/", "/login", "/invite", "/settings", "/_next/static/chunks/app.js"]) {
			const page = await fetch(base + pathname, { headers: { [FRONT_DOOR_HEADER]: "forged", [GATE_HEADER]: "1" } });
			assert.equal(page.status, 200);
			assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
			const html = await page.text();
			assert.match(html, /Site password/);
			assert.doesNotMatch(html, /"url"/, `${pathname} never reaches an account's process`);
		}
		assert.equal((await fetch(`${base}/api/chats`)).status, 401);
		assert.equal((await fetch(`${base}/api/uploads`, { method: "PUT", body: "x" })).status, 401);
		// Install files stay public: the iPhone fetches them without cookies.
		const manifest = await (await fetch(`${base}/manifest.webmanifest`)).json() as { headers: Record<string, string> };
		assert.equal(manifest.headers[FRONT_DOOR_HEADER], undefined);
	});

	it("takes the site password from its form and returns to the invite link, #token included", async () => {
		const wrong = await fetch(`${base}/api/auth/site`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "password=nope&next=/invite&hash=%23abc" });
		assert.equal(wrong.status, 401);
		const wrongPage = await wrong.text();
		assert.match(wrongPage, /Wrong password/);
		assert.match(wrongPage, /name="next" value="\/invite"/, "trying again still goes back to the invite link");
		assert.match(wrongPage, /name="hash" value="#abc"/);
		assert.equal(wrong.headers.get("referrer-policy"), "same-origin", "no-referrer would make the form send Origin: null");
		const right = await fetch(`${base}/api/auth/site`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "password=site+password&next=/invite&hash=%23abc_DEF-1" });
		assert.equal(right.status, 303);
		assert.equal(right.headers.get("location"), "/invite#abc_DEF-1");
		assert.match(right.headers.get("set-cookie") ?? "", /^lh_gate=g1\./);
		const evil = await fetch(`${base}/api/auth/site`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "password=site+password&next=//evil.example/&hash=%23%22%3E" });
		assert.equal(evil.headers.get("location"), "/");
	});

	it("sends requests past the site password on without an account", async () => {
		const gated = await (await fetch(`${base}/login`, { headers: { cookie: gate, [ACCOUNT_NAME_HEADER]: "raz", [ACCOUNT_ADMIN_HEADER]: "1" } })).json() as { headers: Record<string, string>; env: Record<string, string> };
		assert.equal(gated.headers[GATE_HEADER], "1");
		assert.equal(gated.headers[FRONT_DOOR_HEADER], gated.env.LH_FRONT_DOOR_SECRET);
		assert.equal(gated.headers[ACCOUNT_NAME_HEADER], undefined, "forged account headers are dropped");
		assert.equal(gated.headers[ACCOUNT_ADMIN_HEADER], undefined);
	});

	it("keeps a friend within their storage limit", async () => {
		const dana = store.byUsername("dana")!;
		const folder = path.join(root, "users", dana.id, "data");
		fs.mkdirSync(folder, { recursive: true });
		const cookie = await signIn("dana", "dana password");
		const put = (body: Buffer) => fetch(`${base}/api/uploads`, { method: "PUT", headers: { cookie, "Content-Type": "application/octet-stream" }, body: new Uint8Array(body) });
		// Just over the 1 MB limit: small writes still go, big ones don't.
		fs.writeFileSync(path.join(folder, "big.bin"), Buffer.alloc(1100 * 1024));
		assert.equal((await put(Buffer.alloc(300 * 1024))).status, 507);
		assert.equal((await put(Buffer.alloc(1024))).status, 200);
		// 20% over: nothing but deletes.
		fs.writeFileSync(path.join(folder, "big.bin"), Buffer.alloc(1300 * 1024));
		assert.equal((await put(Buffer.alloc(1024))).status, 507);
		assert.equal((await fetch(`${base}/api/uploads/x`, { method: "DELETE", headers: { cookie } })).status, 200);
		// Under the limit, a body without a length is counted as it streams and cut off.
		fs.writeFileSync(path.join(folder, "big.bin"), Buffer.alloc(500 * 1024));
		const streamed = await new Promise<number>((resolve, reject) => {
			const url = new URL(base);
			const req = http.request({ host: url.hostname, port: url.port, path: "/api/uploads", method: "PUT", headers: { cookie, "Content-Type": "application/octet-stream", "Transfer-Encoding": "chunked" } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
			req.on("error", (error) => (error as NodeJS.ErrnoException).code === "EPIPE" || (error as NodeJS.ErrnoException).code === "ECONNRESET" ? resolve(-1) : reject(error));
			for (let i = 0; i < 12; i++) req.write(Buffer.alloc(64 * 1024));
			req.end();
		});
		assert.equal(streamed, 507);
		// Writes at the same time share the room that's left.
		const url = new URL(base);
		const first = http.request({ host: url.hostname, port: url.port, path: "/api/uploads", method: "PUT", headers: { cookie, "Content-Type": "application/octet-stream", "Transfer-Encoding": "chunked" } });
		const firstDone = new Promise<number>((resolve) => { first.on("response", (res) => { res.resume(); resolve(res.statusCode ?? 0); }); first.on("error", () => resolve(-1)); });
		for (let i = 0; i < 6; i++) first.write(Buffer.alloc(64 * 1024));
		await new Promise((resolve) => setTimeout(resolve, 200));
		assert.equal((await put(Buffer.alloc(300 * 1024))).status, 507, "the room the first write is using is taken");
		first.end();
		assert.equal(await firstDone, 200);
		assert.equal((await put(Buffer.alloc(300 * 1024))).status, 200, "the room is back once the first write ends");
		fs.rmSync(path.join(folder, "big.bin"));
	});

	it("never forwards the internal routes from outside", async () => {
		const adminCookie = await signIn("raz", "admin own password");
		assert.equal((await fetch(`${base}/api/internal/busy`, { headers: { cookie: adminCookie } })).status, 404);
	});

	it("accepts the site password form from a page that sent Origin: null, but only same-origin", async () => {
		const form = { "Content-Type": "application/x-www-form-urlencoded" };
		const body = "password=site+password&next=/invite&hash=%23abc";
		const same = await fetch(`${base}/api/auth/site`, { method: "POST", redirect: "manual", headers: { ...form, origin: "null", "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate" }, body });
		assert.equal(same.status, 303);
		const unknown = await fetch(`${base}/api/auth/site`, { method: "POST", redirect: "manual", headers: { ...form, origin: "null" }, body });
		assert.equal(unknown.status, 403);
		// fetch() sets its own Sec-Fetch-Mode, so send the browser's form with node:http.
		const cross = await new Promise<{ status: number; type: string; cookie: unknown; text: string }>((resolve, reject) => {
			const url = new URL(base);
			const req = http.request({ host: url.hostname, port: url.port, path: "/api/auth/site", method: "POST", headers: { ...form, origin: "https://evil.example", "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" } }, (res) => {
				let text = "";
				res.on("data", (chunk: Buffer) => { text += chunk.toString(); });
				res.on("end", () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"]), cookie: res.headers["set-cookie"], text }));
			});
			req.on("error", reject);
			req.end(body);
		});
		assert.equal(cross.status, 403);
		assert.match(cross.type, /text\/html/, "a person sees a page, not JSON");
		assert.match(cross.text, /Enter the site password here/);
		assert.equal(cross.cookie, undefined);
	});

	it("refuses cross-site writes and unknown hosts", async () => {
		const cross = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", origin: "https://evil.example" }, body: "{}" });
		assert.equal(cross.status, 403);
		// fetch() can't set Host, so ask with node:http.
		const status = await new Promise<number>((resolve, reject) => {
			const url = new URL(base);
			http.get({ host: url.hostname, port: url.port, path: "/", headers: { host: "evil.example" } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).on("error", reject);
		});
		assert.equal(status, 403);
	});

	it("lets a friend change their password, which signs old cookies out", async () => {
		const adminCookie = await signIn("raz", "admin own password");
		const token = String((await post("/api/accounts/invites", {}, adminCookie)).body.url).split("#")[1]!;
		const first = (await post("/api/auth/invite", { token, username: "lee", password: "lee password" }, gate)).cookie!;
		const wrong = await post("/api/accounts/me/password", { current: "nope", next: "new lee password" }, first);
		assert.equal(wrong.response.status, 403);
		const changed = await post("/api/accounts/me/password", { current: "lee password", next: "new lee password" }, first);
		assert.equal(changed.response.status, 200);
		assert.equal((await fetch(`${base}/api/accounts/me`, { headers: { cookie: first } })).status, 401);
		assert.equal((await fetch(`${base}/api/accounts/me`, { headers: { cookie: changed.cookie! } })).status, 200);
	});

	it("lets the owner choose their own username and keep their account", async () => {
		const adminCookie = await signIn("raz", "admin own password");
		const put = (username: string, cookie: string) => fetch(`${base}/api/accounts/me/username`, { method: "PUT", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ username }) });
		assert.equal((await put("dana", adminCookie)).status, 400, "a friend's name is taken");
		assert.equal((await put("no spaces", adminCookie)).status, 400);
		const friend = await signIn("dana", "dana password");
		assert.equal((await put("dana2", friend)).status, 403, "only the owner renames themself");
		assert.equal((await put("Razk", adminCookie)).status, 200);
		const me = await (await fetch(`${base}/api/accounts/me`, { headers: { cookie: adminCookie } })).json() as Record<string, unknown>;
		assert.equal(me.username, "razk", "the same sign-in is still the owner, under the new name");
		assert.equal(me.owner, true);
		assert.equal((await post("/api/auth/login", { username: "raz", password: "admin own password" }, gate)).response.status, 401);
		const renamed = await signIn("razk", "admin own password");
		const home = await (await fetch(`${base}/`, { headers: { cookie: renamed } })).json() as { headers: Record<string, string>; env: Record<string, string> };
		assert.equal(home.headers[ACCOUNT_NAME_HEADER], "razk");
		assert.equal(home.headers[ACCOUNT_OWNER_HEADER], "1");
		assert.equal(home.env.LH_DATA_DIR, path.join(root, "data"), "still the owner's own data");
		// An invite can't take the owner's new name.
		const token = String((await post("/api/accounts/invites", {}, renamed)).body.url).split("#")[1]!;
		assert.equal((await post("/api/auth/invite", { token, username: "razk", password: "some password" }, gate)).response.status, 409);
		assert.equal((await put("raz", renamed)).status, 200);
	});

	it("makes every invite a one-time link that skips the site password, tied to the new account", async () => {
		const owner = await signIn("raz", "admin own password");
		const noGate = (body: object) => post("/api/auth/invite", body);
		// Admins make them too; a regular account can't.
		const dana = store.byUsername("dana")!;
		const danaCookie = await signIn("dana", "dana password");
		assert.equal((await post("/api/accounts/invites", {}, danaCookie)).response.status, 403);
		store.setAdmin(dana.id, true);
		assert.equal((await post("/api/accounts/invites", {}, danaCookie)).response.status, 200);
		store.setAdmin(dana.id, false);
		const made = await post("/api/accounts/invites", {}, owner);
		assert.equal(made.response.status, 200);
		const link = made.body.link as { createdAt: string; expiresAt: string; skipSitePassword: boolean };
		assert.equal(link.skipSitePassword, true);
		assert.equal(Date.parse(link.expiresAt) - Date.parse(link.createdAt), 24 * 60 * 60 * 1000);
		const token = String(made.body.url).split("#")[1]!;
		// An older invite (sent before every invite skipped it), or a made-up token, still needs the site password; they look the same.
		const normal = store.createLink("invite").token;
		assert.equal((await noGate({ token: normal })).response.status, 401);
		assert.equal((await noGate({ token: "x".repeat(32) })).response.status, 401);
		// A chat app's preview only loads the page: nothing is used, no cookie is set.
		const preview = await fetch(`${base}/invite`);
		assert.match(await preview.text(), /Site password/);
		assert.equal(preview.headers.get("set-cookie"), null);
		const info = await noGate({ token });
		assert.equal(info.response.status, 200);
		assert.equal(info.body.skipSitePassword, true);
		assert.equal(info.cookie, undefined, "asking what the link is sets nothing");
		assert.equal((await noGate({ token, username: "noa", password: "short" })).response.status, 400, "8 characters or more");
		// Joining gives this device the account and a pass tied to it.
		const joined = await fetch(`${base}/api/auth/invite`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, username: "noa", password: "noa password" }) });
		assert.equal(joined.status, 200);
		const cookies = joined.headers.getSetCookie().map((c) => c.split(";")[0]!);
		const pass = cookies.find((c) => c.startsWith("lh_gate=ga1."))!;
		assert.ok(pass);
		assert.ok(cookies.some((c) => c.startsWith("lh_session=v2.")));
		assert.equal((await noGate({ token, username: "noa2", password: "noa password" })).response.status, 401, "the link works once");
		// After signing out, the pass still opens the site on this device, but not anyone's account.
		const page = await (await fetch(`${base}/login`, { headers: { cookie: pass } })).json() as { headers: Record<string, string> };
		assert.equal(page.headers[GATE_HEADER], "1");
		assert.equal(page.headers[ACCOUNT_NAME_HEADER], undefined, "the pass alone is not a sign-in");
		// On a new device (or the iPhone Home Screen) noa signs in on the site password page.
		const form = { "Content-Type": "application/x-www-form-urlencoded" };
		const own = await fetch(`${base}/api/auth/site`, { method: "POST", redirect: "manual", headers: form, body: "username=noa&password=noa+password&next=/" });
		assert.equal(own.status, 303);
		assert.ok(own.headers.getSetCookie().some((c) => c.startsWith("lh_gate=ga1.")));
		const wrong = await fetch(`${base}/api/auth/site`, { method: "POST", redirect: "manual", headers: form, body: "username=noa&password=nope+nope+nope&next=/" });
		assert.equal(wrong.status, 401);
		// Accounts from older invites keep needing the site password.
		assert.equal((await post("/api/auth/invite", { token: normal, username: "old", password: "old password" }, gate)).response.status, 200);
		const regular = await fetch(`${base}/api/auth/site`, { method: "POST", redirect: "manual", headers: form, body: "username=old&password=old+password&next=/" });
		assert.equal(regular.status, 401, "accounts from older invites still need the site password");
		// Removing the account ends the pass.
		const noa = store.byUsername("noa")!;
		assert.equal((await fetch(`${base}/api/accounts/${noa.id}`, { method: "DELETE", headers: { cookie: owner } })).status, 200);
		assert.match(await (await fetch(`${base}/login`, { headers: { cookie: pass } })).text(), /Site password/);
	});

	it("runs each friend's process as its own system user when it can", async (t) => {
		if (process.getuid?.() !== 0) { t.skip("needs root"); return; }
		const danaCookie = await signIn("dana", "dana password");
		const owner = await signIn("raz", "admin own password");
		const friend = await (await fetch(`${base}/settings`, { headers: { cookie: danaCookie } })).json() as { uid: number };
		const mine = await (await fetch(`${base}/settings`, { headers: { cookie: owner } })).json() as { uid: number };
		assert.equal(mine.uid, 1000);
		assert.ok(friend.uid >= 20001, `friend uid ${friend.uid}`);
		const dana = store.byUsername("dana")!;
		const folder = path.join(root, "users", dana.id);
		assert.equal(fs.statSync(folder).uid, friend.uid);
		assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
		assert.equal(fs.statSync(path.join(root, "data")).mode & 0o777, 0o700, "the owner's data is closed to friends");
	});

	it("lets admins manage regular accounts, and only the owner manage admins", async () => {
		const owner = await signIn("raz", "admin own password");
		const dana = store.byUsername("dana")!;
		const lee = store.byUsername("lee")!;
		const call = (pathname: string, method: string, cookie: string, body?: object) => fetch(base + pathname, { method, headers: { cookie, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }).then((r) => r.status);
		// A regular account manages nothing.
		const leeCookie = await signIn("lee", "new lee password");
		assert.equal(await call("/api/accounts", "GET", leeCookie), 403);
		assert.equal(await call("/api/accounts/invites", "POST", leeCookie, {}), 403);
		assert.equal(await call(`/api/accounts/${dana.id}/admin`, "PUT", leeCookie, { admin: true }), 403);
		// The owner makes dana an admin; dana then sees everyone and can invite.
		assert.equal(await call(`/api/accounts/${dana.id}/admin`, "PUT", owner, { admin: true }), 200);
		const danaCookie = await signIn("dana", "dana password");
		const seen = await (await fetch(`${base}/settings`, { headers: { cookie: danaCookie } })).json() as { headers: Record<string, string> };
		assert.equal(seen.headers[ACCOUNT_ADMIN_HEADER], "1");
		assert.equal(seen.headers["x-lh-account-owner"], "0");
		const list = await (await fetch(`${base}/api/accounts`, { headers: { cookie: danaCookie } })).json() as { accounts: { username: string }[]; owner: { username: string }; you: { owner: boolean } };
		assert.ok(list.accounts.some((a) => a.username === "lee"));
		assert.equal(list.owner.username, "raz");
		assert.equal(list.you.owner, false);
		assert.equal(await call("/api/accounts/invites", "POST", danaCookie, {}), 200);
		// Any admin may promote; once lee is an admin, only the owner can touch lee.
		assert.equal(await call(`/api/accounts/${lee.id}/admin`, "PUT", danaCookie, { admin: true }), 200);
		assert.equal(await call(`/api/accounts/${lee.id}/admin`, "PUT", danaCookie, { admin: false }), 403, "only the owner demotes an admin");
		assert.equal(await call(`/api/accounts/${lee.id}/reset`, "POST", danaCookie, {}), 403, "only the owner resets passwords");
		assert.equal(await call(`/api/accounts/${lee.id}`, "DELETE", danaCookie), 403, "only the owner removes an admin");
		assert.equal(await call(`/api/accounts/${dana.id}/admin`, "PUT", danaCookie, { admin: false }), 409, "not your own role");
		assert.equal(await call(`/api/accounts/${dana.id}`, "DELETE", danaCookie), 409, "not your own account");
		// Nobody touches the owner.
		assert.equal(await call("/api/accounts/admin/admin", "PUT", danaCookie, { admin: false }), 403);
		assert.equal(await call("/api/accounts/admin/reset", "POST", danaCookie, {}), 403);
		assert.equal(await call("/api/accounts/admin", "DELETE", danaCookie), 403);
		assert.equal(await call("/api/accounts/admin", "DELETE", owner), 409, "nobody removes the owner");
		// The owner demotes lee. A reset link opens the account, so even for a regular account only the owner makes one.
		assert.equal(await call(`/api/accounts/${lee.id}/admin`, "PUT", owner, { admin: false }), 200);
		assert.equal(await call(`/api/accounts/${lee.id}/reset`, "POST", danaCookie, {}), 403);
		assert.equal(await call(`/api/accounts/${lee.id}/reset`, "POST", owner, {}), 200);
		// Losing the role takes effect at once, on the same cookie.
		assert.equal(await call(`/api/accounts/${dana.id}/admin`, "PUT", owner, { admin: false }), 200);
		assert.equal(store.byId(dana.id)?.admin, undefined);
		assert.equal(await call("/api/accounts", "GET", danaCookie), 403);
	});

	it("pauses an idle friend's process but never the admin's", async (t) => {
		const dana = store.byUsername("dana")!;
		assert.ok(children.running(dana.id));
		const printed: string[] = [];
		const write = process.stdout.write.bind(process.stdout);
		t.mock.method(process.stdout, "write", (chunk: string | Uint8Array, ...rest: unknown[]) => { printed.push(String(chunk)); return (write as (...a: unknown[]) => boolean)(chunk, ...rest); });
		const stopped = await children.sweep(Date.now() + 21 * 60_000);
		assert.ok(stopped.includes(dana.id));
		assert.ok(!stopped.includes(ADMIN_ID));
		assert.equal(children.running(dana.id), false);
		// It asked for a copy first, signed in as dana (handlePauseBackup decides whether one is due).
		assert.ok(printed.some((line) => line.includes("[dana] pause backup for dana")), printed.join(""));
	});
});
