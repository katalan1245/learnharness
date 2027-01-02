/**
 * The accounts front door (docs/accounts.md): the public HTTP server when
 * LearnHarness has accounts. It answers sign-in, invites and the admin's
 * account list itself, and forwards everything else to the signed-in
 * person's own LearnHarness process (children.ts).
 *
 * Requests without a session go to the admin's process WITHOUT the
 * front-door header, so that process treats them as signed out: it serves
 * the sign-in and invite pages and install files, and refuses the rest,
 * exactly as the single-user server did.
 */
import http from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";
import {
	ACCOUNT_ADMIN_HEADER,
	ACCOUNT_NAME_HEADER,
	ACCOUNT_OWNER_HEADER,
	FRONT_DOOR_HEADER,
	GATE_HEADER,
	SESSION_COOKIE,
	clearedSessionCookie,
	effectiveHost,
	effectiveOrigin,
	hashPassword,
	loginClientKey,
	LoginRateLimiter,
	requestIsHttps,
	safeNextPath,
	sessionCookie,
	sessionCookieValue,
	verifyPassword,
	verifySessionToken,
} from "../server/cloud-auth.ts";
import { browserHostAllowed } from "../server/desktop-access.ts";
import {
	ADMIN_ID,
	AccountsStore,
	MAX_PASSWORD_LENGTH,
	PASS_ACCOUNT_MIN_PASSWORD,
	accountFolder,
	checkNewPassword,
	checkUsername,
	maxAccounts,
	type Account,
} from "./accounts.ts";
import { ChildManager, accountsRoot, type ChildAccount } from "./children.ts";
import { diskUse, type OffsiteSync } from "./offsite.ts";
import { HARD_CEILING, SMALL_WRITE_BYTES, StorageMeter, storageLimitBytes } from "./storage.ts";
import { alwaysPublic, gatePage } from "./gate-page.ts";
import { GATE_COOKIE, cookieValue, createAccountGateToken, createAccountToken, createGateToken, gateCookie, passwordHashFor, verifyAccountGateToken, verifyAccountToken, verifyGateToken, type SignedIn } from "./session.ts";

type Env = Record<string, string | undefined>;
const MAX_BODY_BYTES = 8 * 1024;
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** A hash no password matches, so unknown usernames cost as much as known ones. */
let dummyHash: Promise<string> | null = null;

export interface FrontDoorOptions {
	env?: Env;
	store: AccountsStore;
	children: ChildManager;
	limiter?: LoginRateLimiter;
	storage?: StorageMeter;
	/** Sends every account's backups off-site (offsite.ts); the People page shows when. */
	offsite?: OffsiteSync;
}

class HttpError extends Error {
	constructor(readonly status: number, message: string) { super(message); }
}

/** The WHATWG view the cloud-auth helpers expect. */
function asRequest(req: http.IncomingMessage): Request {
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers)) {
		if (value === undefined) continue;
		headers.set(name, Array.isArray(value) ? value.join(", ") : value);
	}
	const host = req.headers.host ?? "localhost";
	let url = "http://localhost/";
	try { url = new URL(req.url ?? "/", `http://${host}`).href; } catch { /* keep the placeholder */ }
	return { url, method: req.method ?? "GET", headers } as unknown as Request;
}

function send(res: http.ServerResponse, status: number, body: object, headers: Record<string, string | string[]> = {}): void {
	if (res.headersSent) { res.end(); return; }
	const text = JSON.stringify(body);
	res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(text), ...headers });
	res.end(text);
}

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
	if ((req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() !== "application/json") {
		return Promise.reject(new HttpError(415, "Expected JSON."));
	}
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) { reject(new HttpError(413, "Request too large.")); req.destroy(); return; }
			chunks.push(chunk);
		});
		req.on("end", () => {
			try {
				const value = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as unknown;
				if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
				resolve(value as Record<string, unknown>);
			} catch { reject(new HttpError(400, "Invalid request.")); }
		});
		req.on("error", reject);
	});
}

/** The site-password form posts application/x-www-form-urlencoded. */
function readForm(req: http.IncomingMessage): Promise<URLSearchParams> {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) { reject(new HttpError(413, "Request too large.")); req.destroy(); return; }
			chunks.push(chunk);
		});
		req.on("end", () => resolve(new URLSearchParams(Buffer.concat(chunks).toString("utf-8"))));
		req.on("error", reject);
	});
}

const PAGE_HEADERS = {
	"Content-Type": "text/html; charset=utf-8",
	"Cache-Control": "no-store",
	"Content-Security-Policy": "default-src 'none'; connect-src 'self'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; manifest-src 'self'",
	"X-Frame-Options": "DENY",
	// Not no-referrer: with it, browsers send "Origin: null" on the page's own form, which the
	// cross-site check below must refuse.
	"Referrer-Policy": "same-origin",
};

const CROSS_SITE = "Cross-site requests are not allowed.";

/** The browser is opening a page (a link or a form), not calling the API from a script. */
function wantsPage(req: http.IncomingMessage): boolean {
	const mode = req.headers["sec-fetch-mode"];
	if (typeof mode === "string") return mode === "navigate";
	return (req.headers["accept"] ?? "").includes("text/html");
}

function sendPage(res: http.ServerResponse, status: number, html: string, headers: Record<string, string> = {}): void {
	res.writeHead(status, { ...PAGE_HEADERS, "Content-Length": Buffer.byteLength(html), ...headers });
	res.end(html);
}

function normalizedPath(url: string | undefined): string {
	const pathname = (url ?? "/").split("?")[0]!.split("#")[0]!;
	return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

/** Whether the app would route this URL to one of its internal routes, the
 *  way Next reads the path: percent-decoded (again, against double encoding),
 *  backslashes as slashes, repeated slashes and dot segments collapsed. A path
 *  that doesn't decode counts as internal, so it is refused. */
export function internalPath(url: string | undefined): boolean {
	let pathname = (url ?? "/").split("?")[0]!.split("#")[0]!;
	for (let i = 0; i < 3; i++) {
		let decoded: string;
		try { decoded = decodeURIComponent(pathname); } catch { return true; }
		if (decoded === pathname) break;
		pathname = decoded;
	}
	const collapsed = path.posix.normalize(`/${pathname.replace(/\\/g, "/")}`).replace(/\/+$/, "").toLowerCase();
	return collapsed === "/api/internal" || collapsed.startsWith("/api/internal/");
}

export function createFrontDoor(options: FrontDoorOptions): http.Server {
	const env = options.env ?? process.env;
	const { store, children } = options;
	const limiter = options.limiter ?? new LoginRateLimiter();
	const admin = (): ChildAccount => ({ id: ADMIN_ID, username: store.ownerUsername() });
	const storage = options.storage ?? new StorageMeter();
	// Bytes of a friend's writes still streaming, so parallel writes share one room.
	const inFlight = new Map<string, number>();
	const addInFlight = (id: string, bytes: number) => {
		const next = (inFlight.get(id) ?? 0) + bytes;
		if (next > 0) inFlight.set(id, next); else inFlight.delete(id);
	};
	const folderOf = (id: string) => accountFolder(accountsRoot(env), id);
	const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

	function signedIn(request: Request): SignedIn | null {
		try {
			return verifyAccountToken(sessionCookieValue(request.headers.get("cookie")), store, store.ownerUsername(), env);
		} catch (error) {
			console.error("[front door] Could not read the accounts file:", error);
			return null;
		}
	}

	/** Passed the site password: the gate cookie, a cookie from before accounts, or a signed-in account. */
	function gatePassed(request: Request, who: SignedIn | null = signedIn(request)): boolean {
		if (who) return true;
		const cookies = request.headers.get("cookie");
		const gate = cookieValue(cookies, GATE_COOKIE);
		if (verifyGateToken(gate, env)) return true;
		// A device of a friend who joined with a link that skips the site password.
		if (verifyAccountGateToken(gate, store, env)) return true;
		const old = sessionCookieValue(cookies);
		return !!old && old.startsWith("v1.") && verifySessionToken(old, env);
	}

	/** Host check on everything, cross-site check on writes (as the app's own API does). */
	function refusal(request: Request): string | undefined {
		if (!browserHostAllowed(effectiveHost(request, env), env)) return "This host name is not allowed. Add it to LH_ALLOWED_HOSTS.";
		if (!READ_METHODS.has(request.method.toUpperCase())) {
			const site = request.headers.get("sec-fetch-site");
			const origin = request.headers.get("origin");
			// "null" is what a browser sends for a form on a page with a strict referrer policy (an
			// older copy of the site password page); it counts only when the browser also says same-origin.
			const originOk = origin === null || origin === effectiveOrigin(request, env) || (origin === "null" && site === "same-origin");
			if ((site !== null && site !== "same-origin") || !originOk) {
				return CROSS_SITE;
			}
		}
	}

	function cookieFor(request: Request, accountId: string, passwordHash: string): string {
		return sessionCookie(createAccountToken(accountId, passwordHash, env), requestIsHttps(request, env));
	}

	async function checkPassword(password: string, hash: string | undefined): Promise<boolean> {
		if (!hash) {
			dummyHash ??= hashPassword("not a password");
			await verifyPassword(password, await dummyHash);
			return false;
		}
		return verifyPassword(password, hash);
	}

	// ─── Sign-in ──────────────────────────────────────────────────────────

	async function login(req: http.IncomingMessage, res: http.ServerResponse, request: Request): Promise<void> {
		const key = loginClientKey(request, env);
		const wait = limiter.retryAfter(key);
		if (wait > 0) return send(res, 429, { error: "Too many attempts. Try again later." }, { "Retry-After": String(wait) });
		const body = await readJson(req);
		const password = body.password;
		if (typeof password !== "string" || !password || password.length > MAX_PASSWORD_LENGTH) {
			limiter.recordFailure(key);
			return send(res, 401, { error: "Wrong password." });
		}
		// Step 1, no username: the site password. It opens the site, not an account.
		if (typeof body.username !== "string" || !body.username.trim()) {
			if (!(await checkPassword(password, env.LH_PASSWORD_HASH))) {
				limiter.recordFailure(key);
				return send(res, 401, { error: "Wrong password." });
			}
			limiter.recordSuccess(key);
			return send(res, 200, { ok: true, step: "site" }, { "Set-Cookie": gateCookie(createGateToken(env), requestIsHttps(request, env)) });
		}
		// Step 2: a personal sign-in, only after the site password.
		if (!gatePassed(request)) return send(res, 401, { error: "Enter the site password first." });
		const username = body.username.trim().toLowerCase();
		if (username.length > 64) {
			limiter.recordFailure(key);
			return send(res, 401, { error: "Wrong username or password." });
		}
		const isAdmin = username === store.ownerUsername();
		if (isAdmin && !store.adminPasswordHash()) {
			return send(res, 409, { error: "The admin password isn't set yet. Open Settings → Account on a device that was signed in before accounts, or set LH_ADMIN_PASSWORD_HASH on the server." });
		}
		const account: { id: string; hash: string | undefined } = isAdmin
			? { id: ADMIN_ID, hash: store.adminPasswordHash() }
			: (() => { const found = store.byUsername(username); return { id: found?.id ?? "", hash: found?.passwordHash }; })();
		if (!(await checkPassword(password, account.hash))) {
			limiter.recordFailure(key);
			return send(res, 401, { error: "Wrong username or password." });
		}
		limiter.recordSuccess(key);
		send(res, 200, { ok: true, step: "account" }, { "Set-Cookie": cookieFor(request, account.id, account.hash!) });
	}

	/** Signs out of the account; the site password stays remembered on this device. */
	function logout(res: http.ServerResponse, request: Request): void {
		send(res, 200, { ok: true }, { "Set-Cookie": clearedSessionCookie(requestIsHttps(request, env)) });
	}

	/** The site-password page's form: sets the gate cookie and goes back where the person was. */
	async function siteForm(req: http.IncomingMessage, res: http.ServerResponse, request: Request): Promise<void> {
		const key = loginClientKey(request, env);
		const wait = limiter.retryAfter(key);
		if (wait > 0) { req.resume(); return sendPage(res, 429, gatePage("Too many attempts. Try again later."), { "Retry-After": String(wait) }); }
		const form = await readForm(req);
		const password = form.get("password") ?? "";
		const username = (form.get("username") ?? "").trim().toLowerCase();
		const rawHash = form.get("hash") ?? "";
		const hash = /^#[A-Za-z0-9_-]{1,128}$/.test(rawHash) ? rawHash : "";
		const path = safeNextPath(form.get("next"));
		const nextPath = path.startsWith("/api/") ? "/" : path;
		if (username) {
			// Friends who joined with a pass link sign in here with their own password.
			const account = store.byUsername(username);
			const ok = !!password && password.length <= MAX_PASSWORD_LENGTH && await checkPassword(password, account?.skipsSitePassword ? account.passwordHash : undefined);
			if (!ok || !account) {
				limiter.recordFailure(key);
				return sendPage(res, 401, gatePage("Wrong username or password.", { next: nextPath, hash, own: true }));
			}
			limiter.recordSuccess(key);
			const secure = requestIsHttps(request, env);
			res.writeHead(303, { Location: nextPath + hash, "Cache-Control": "no-store", "Set-Cookie": [cookieFor(request, account.id, account.passwordHash), gateCookie(createAccountGateToken(account, env), secure)] });
			res.end();
			return;
		}
		if (!password || password.length > MAX_PASSWORD_LENGTH || !(await checkPassword(password, env.LH_PASSWORD_HASH))) {
			limiter.recordFailure(key);
			return sendPage(res, 401, gatePage("Wrong password.", { next: nextPath, hash }));
		}
		limiter.recordSuccess(key);
		const next = nextPath + hash;
		res.writeHead(303, { Location: next, "Cache-Control": "no-store", "Set-Cookie": gateCookie(createGateToken(env), requestIsHttps(request, env)) });
		res.end();
	}

	// ─── Invite and reset links ───────────────────────────────────────────

	async function invite(req: http.IncomingMessage, res: http.ServerResponse, request: Request): Promise<void> {
		const passed = gatePassed(request);
		const key = `invite:${loginClientKey(request, env)}`;
		const wait = limiter.retryAfter(key);
		if (wait > 0) { req.resume(); return send(res, 429, { error: "Too many attempts. Try again later." }, { "Retry-After": String(wait) }); }
		const body = await readJson(req);
		const link = store.findLink(body.token);
		// Without the site password, only a pass invite works; anything else looks the same.
		if (!passed && !(link?.kind === "invite" && link.skipSitePassword === true)) {
			if (!link) limiter.recordFailure(key);
			return send(res, 401, { error: "Enter the site password first." });
		}
		if (!link) {
			limiter.recordFailure(key);
			return send(res, 404, { error: "This link has expired or was already used. Ask for a new one." });
		}
		const username = link.kind === "reset" ? store.byId(link.accountId ?? "")?.username : undefined;
		// Without a password this is the page asking what the link is for.
		if (body.password === undefined) return send(res, 200, { kind: link.kind, ...(username ? { username } : {}), ...(link.skipSitePassword ? { skipSitePassword: true } : {}) });
		const password = checkNewPassword(body.password);
		if ("error" in password) return send(res, 400, { error: password.error });
		// These accounts can be signed in to without the site password, so they get a longer one.
		if (link.skipSitePassword && password.password.length < PASS_ACCOUNT_MIN_PASSWORD) return send(res, 400, { error: `Use at least ${PASS_ACCOUNT_MIN_PASSWORD} characters.` });
		const hash = await hashPassword(password.password);
		let account: Account | { error: string };
		if (link.kind === "invite") {
			const name = checkUsername(body.username);
			if ("error" in name) return send(res, 400, { error: name.error });
			account = store.acceptInvite(body.token as string, name.username, hash);
		} else {
			account = store.acceptReset(body.token as string, hash);
		}
		if ("error" in account) return send(res, 409, { error: account.error });
		limiter.recordSuccess(key);
		console.log(`[front door] ${link.kind === "invite" ? "New account" : "New password for"} ${account.username}.`);
		const cookies = [cookieFor(request, account.id, account.passwordHash)];
		// This device keeps skipping the site password, for as long as the account exists.
		if (account.skipsSitePassword) cookies.push(gateCookie(createAccountGateToken(account, env), requestIsHttps(request, env)));
		send(res, 200, { ok: true, username: account.username }, { "Set-Cookie": cookies });
	}

	// ─── Accounts API ─────────────────────────────────────────────────────

	function linkUrl(request: Request, token: string): string {
		return `${effectiveOrigin(request, env) ?? ""}/invite#${token}`;
	}

	async function accountsApi(req: http.IncomingMessage, res: http.ServerResponse, request: Request, pathname: string): Promise<void> {
		const who = signedIn(request);
		if (!who) return send(res, 401, { error: "Sign in to continue." });
		const method = (req.method ?? "GET").toUpperCase();
		const parts = pathname.split("/").slice(3); // after /api/accounts

		if (parts[0] === "me") {
			if (parts.length === 1 && method === "GET") {
				return send(res, 200, {
					username: who.username,
					admin: who.admin,
					owner: who.owner,
					...(who.owner ? { adminPasswordSet: !!store.adminPasswordHash(), adminPasswordFromEnv: store.adminPasswordFromEnv() } : {}),
				});
			}
			if (parts[1] === "username" && parts.length === 2 && method === "PUT") {
				if (!who.owner) return send(res, 403, { error: "Ask the owner to change your username." });
				const body = await readJson(req);
				const renamed = store.setOwnerUsername(body.username);
				if ("error" in renamed) return send(res, 400, { error: renamed.error });
				return send(res, 200, { username: renamed.username });
			}
			if (parts[1] === "password" && parts.length === 2 && method === "POST") {
				if (who.owner && store.adminPasswordFromEnv()) return send(res, 409, { error: "Your password is LH_ADMIN_PASSWORD_HASH on the server. Change it there (npm run cloud:hash-password)." });
				const body = await readJson(req);
				const key = `password:${who.id}`;
				const wait = limiter.retryAfter(key);
				if (wait > 0) return send(res, 429, { error: "Too many attempts. Try again later." }, { "Retry-After": String(wait) });
				const current = typeof body.current === "string" ? body.current : "";
				const currentHash = passwordHashFor(who.id, store);
				// The admin's very first password needs no current one: only the admin's own devices get here.
				const firstAdminPassword = who.owner && !currentHash;
				if (!firstAdminPassword && !(await checkPassword(current, currentHash))) {
					limiter.recordFailure(key);
					return send(res, 403, { error: "The current password is wrong." });
				}
				const next = checkNewPassword(body.next);
				if ("error" in next) return send(res, 400, { error: next.error });
				if (await verifyPassword(next.password, env.LH_PASSWORD_HASH!)) return send(res, 400, { error: "Use a different password from the site password: your friends know that one." });
				// The owner's first password can come with the username they'll sign in with.
				if (firstAdminPassword && body.username !== undefined) {
					const renamed = store.setOwnerUsername(body.username);
					if ("error" in renamed) return send(res, 400, { error: renamed.error });
				}
				const hash = await hashPassword(next.password);
				if (who.owner) store.setAdminPassword(hash); else store.setPassword(who.id, hash);
				limiter.recordSuccess(key);
				// The new hash signs every other device out; this one gets a fresh cookie.
				return send(res, 200, { ok: true }, { "Set-Cookie": cookieFor(request, who.id, hash) });
			}
			return send(res, 404, { error: "Not found." });
		}

		// Admins manage people: they see everyone, invite, and remove or promote regular accounts.
		// Only the owner resets passwords or removes or demotes an admin, and nobody touches the owner.
		if (!who.admin) return send(res, 403, { error: "Only admins manage accounts." });
		const ownerOnlyFor = (id: string): string | undefined => {
			if (id === ADMIN_ID) return "Nobody can change the owner's account.";
			if (store.byId(id)?.admin === true && !who.owner) return "Only the owner can change another admin's account.";
		};

		if (parts.length === 0 && method === "GET") {
			const disk = diskUse(accountsRoot(env));
			const sentOffsite = (id: string) => options.offsite?.status(id) ?? {};
			return send(res, 200, {
				disk: disk && { totalMB: mb(disk.totalBytes), usedMB: mb(disk.usedBytes), freeMB: mb(disk.freeBytes), warn: disk.warn },
				offsite: (() => { const config = options.offsite?.config(); return config ? (typeof config === "string" ? { state: "misconfigured", error: config } : { state: "set-up", bucket: config.bucket }) : { state: "not-set-up" }; })(),
				ownerOffsite: sentOffsite(ADMIN_ID),
				admin: { username: store.ownerUsername() },
				owner: { username: store.ownerUsername() },
				you: { id: who.id, owner: who.owner },
				maxAccounts: maxAccounts(env),
				storageLimitMB: mb(storageLimitBytes(env)),
				accounts: store.list().map((account) => ({ id: account.id, username: account.username, createdAt: account.createdAt, admin: account.admin === true, running: children.running(account.id), storageMB: mb(storage.used(folderOf(account.id))), offsite: sentOffsite(account.id) })),
				links: store.openLinks().map((link) => ({ ...link, username: link.accountId ? store.byId(link.accountId)?.username : undefined })),
			});
		}
		if (parts.length === 1 && parts[0] === "invites" && method === "POST") {
			const body = await readJson(req);
			const skipSitePassword = body.skipSitePassword === true;
			if (skipSitePassword && !who.owner) return send(res, 403, { error: "Only the owner can make a link that skips the site password." });
			if (store.list().length >= maxAccounts(env)) return send(res, 409, { error: `This server allows ${maxAccounts(env)} accounts besides yours (LH_MAX_ACCOUNTS).` });
			const { token, link } = store.createLink("invite", undefined, { skipSitePassword });
			return send(res, 200, { link, url: linkUrl(request, token) });
		}
		if (parts.length === 2 && parts[0] === "links" && method === "DELETE") {
			return store.revokeLink(parts[1]!) ? send(res, 200, { ok: true }) : send(res, 404, { error: "No such link." });
		}
		if (parts.length === 2 && parts[1] === "reset" && method === "POST") {
			if (parts[0] === ADMIN_ID) return send(res, 403, { error: "Nobody can change the owner's account." });
			if (!store.byId(parts[0]!)) return send(res, 404, { error: "No such account." });
			if (parts[0] === who.id) return send(res, 409, { error: "Change your own password under Password." });
			// A reset link opens the account it resets, so only the owner makes them.
			if (!who.owner) return send(res, 403, { error: "Only the owner can reset a password." });
			const { token, link } = store.createLink("reset", parts[0]);
			return send(res, 200, { link, url: linkUrl(request, token) });
		}
		if (parts.length === 2 && parts[1] === "admin" && method === "PUT") {
			const id = parts[0]!;
			if (id === who.id) return send(res, 409, { error: "You can't change your own admin role." });
			const body = await readJson(req);
			if (typeof body.admin !== "boolean") return send(res, 400, { error: "Expected {admin: true or false}." });
			if (id === ADMIN_ID) return send(res, 403, { error: "Nobody can change the owner's account." });
			if (!store.byId(id)) return send(res, 404, { error: "No such account." });
			// Any admin may promote; taking the role away is the owner's call.
			const refused = body.admin ? (id === ADMIN_ID ? "Nobody can change the owner's account." : undefined) : ownerOnlyFor(id);
			if (refused) return send(res, 403, { error: refused });
			if (!store.setAdmin(id, body.admin)) return send(res, 404, { error: "No such account." });
			console.log(`[front door] ${who.username} ${body.admin ? "made" : "removed"} ${store.byId(id)?.username ?? id} ${body.admin ? "an admin" : "as admin"}.`);
			return send(res, 200, { ok: true });
		}
		if (parts.length === 1 && method === "DELETE") {
			const id = parts[0]!;
			if (id === who.id) return send(res, 409, { error: "You can't remove your own account." });
			if (id === ADMIN_ID) return send(res, 403, { error: "Nobody can change the owner's account." });
			if (!store.byId(id)) return send(res, 404, { error: "No such account." });
			const refused = ownerOnlyFor(id);
			if (refused) return send(res, 403, { error: refused });
			await children.stop(id);
			const result = store.remove(id);
			if (!result.ok) return send(res, 404, { error: "No such account." });
			console.log(`[front door] ${who.username} removed account ${id}; its folder is kept in ${result.movedTo ?? "(none)"}.`);
			return send(res, 200, { ok: true });
		}
		send(res, 404, { error: "Not found." });
	}

	// ─── Forwarding ───────────────────────────────────────────────────────

	function forwardHeaders(req: http.IncomingMessage, request: Request): http.OutgoingHttpHeaders {
		const headers: http.OutgoingHttpHeaders = {};
		for (const [name, value] of Object.entries(req.headers)) {
			if (value === undefined || name.startsWith("x-lh-") || name.startsWith("x-forwarded-") || name === "x-real-ip") continue;
			headers[name] = value;
		}
		// The account's process never needs the front door's cookies.
		const cookie = req.headers.cookie;
		if (cookie) {
			const kept = cookie.split(";").map((part) => part.trim()).filter((part) => part && ![SESSION_COOKIE, GATE_COOKIE].includes(part.split("=")[0]!.trim()));
			if (kept.length) headers.cookie = kept.join("; "); else delete headers.cookie;
		}
		const origin = effectiveOrigin(request, env);
		if (origin) {
			const url = new URL(origin);
			headers["x-forwarded-proto"] = url.protocol.slice(0, -1);
			headers["x-forwarded-host"] = url.host;
		}
		headers["x-forwarded-for"] = loginClientKey(request, env);
		return headers;
	}

	async function forward(req: http.IncomingMessage, res: http.ServerResponse, request: Request, who: SignedIn | null, gate: boolean): Promise<void> {
		const account: ChildAccount = who ? { id: who.id, username: who.username, uid: who.owner ? undefined : store.byId(who.id)?.uid } : admin();
		// A friend's writes are measured and counted as they stream (storage.ts).
		const limit = storageLimitBytes(env);
		const method = (req.method ?? "GET").toUpperCase();
		let budget = Infinity;
		let full = "";
		let ceiling = Infinity;
		let disk = 0;
		let counted = 0;
		let cut = false; // stopped or finished: later chunks are not counted
		const friendId = who?.id ?? "";
		if (who && !who.owner && limit > 0 && !READ_METHODS.has(method) && method !== "DELETE") {
			const folder = folderOf(who.id);
			storage.forget(folder);
			disk = storage.used(folder);
			const used = disk + (inFlight.get(who.id) ?? 0);
			ceiling = limit * HARD_CEILING;
			const length = Number(req.headers["content-length"] ?? 0) || 0;
			full = `Your storage is full (${mb(used)} of ${mb(limit)} MB). Delete papers or sessions you don't need, or ask the owner for more room.`;
			budget = used >= limit * HARD_CEILING ? 0 : Math.max(limit - used, SMALL_WRITE_BYTES);
			if (length > budget || budget === 0) {
				req.resume();
				return send(res, 507, { error: full });
			}
			res.on("close", () => { cut = true; addInFlight(who.id, -counted); counted = 0; storage.forget(folder); });
		}
		const child = await children.ensure(account);
		const headers = forwardHeaders(req, request);
		if (who) {
			headers[FRONT_DOOR_HEADER] = child.secret;
			headers[ACCOUNT_NAME_HEADER] = who.username;
			headers[ACCOUNT_ADMIN_HEADER] = who.admin ? "1" : "0";
			headers[ACCOUNT_OWNER_HEADER] = who.owner ? "1" : "0";
		} else if (gate) {
			// Past the site password, not signed in: the personal sign-in and invite pages.
			headers[FRONT_DOOR_HEADER] = child.secret;
			headers[GATE_HEADER] = "1";
		}
		const release = who ? children.hold(who.id) : () => {};
		await new Promise<void>((resolve) => {
			const upstream = http.request({ host: "127.0.0.1", port: child.port, method: req.method, path: req.url, headers }, (answer) => {
				res.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.headers);
				answer.pipe(res);
				answer.on("error", () => res.destroy());
			});
			upstream.on("error", (error) => {
				// The browser went away first (a closed tab, a cancelled stream): nothing to report.
				if (res.destroyed || res.writableEnded) { resolve(); return; }
				console.error(`[front door] Forwarding to ${account.username}'s process failed:`, error.message);
				if (!res.headersSent) send(res, 502, { error: "LearnHarness is restarting. Try again in a moment." });
				else res.destroy();
				resolve();
			});
			res.on("close", () => {
				release();
				if (!upstream.writableEnded || !res.writableFinished) upstream.destroy();
				resolve();
			});
			if (budget === Infinity) { req.pipe(upstream); return; }
			let sent = 0;
			req.on("data", (chunk: Buffer) => {
				if (cut) return;
				sent += chunk.length;
				counted += chunk.length;
				addInFlight(friendId, chunk.length);
				if (sent > budget || disk + (inFlight.get(friendId) ?? 0) > ceiling) {
					// Over the limit mid-stream: stop before the rest reaches the disk.
					cut = true;
					req.unpipe(upstream);
					upstream.destroy();
					if (!res.headersSent) send(res, 507, { error: full }); else res.destroy();
					req.resume();
					return;
				}
				if (!upstream.write(chunk)) { req.pause(); upstream.once("drain", () => req.resume()); }
			});
			req.on("end", () => { if (!upstream.destroyed) upstream.end(); });
		});
	}

	async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
		const request = asRequest(req);
		const method = (req.method ?? "GET").toUpperCase();
		const pathname = normalizedPath(req.url);
		const refused = refusal(request);
		if (refused) {
			// A page, not JSON, when the browser is opening a page (a form sent from the site password page).
			if (wantsPage(req)) { req.resume(); return sendPage(res, 403, gatePage(refused === CROSS_SITE ? "That didn't come from this site. Enter the site password here." : refused)); }
			return send(res, 403, { error: refused });
		}
		if (pathname === "/api/auth/site" && method === "POST") return siteForm(req, res, request);
		if (pathname === "/api/auth/login" && method === "POST") return login(req, res, request);
		// Checks the site password itself: a link that skips it works without.
		if (pathname === "/api/auth/invite" && method === "POST") return invite(req, res, request);
		// Everything else waits for the site password: pages, scripts, the sign-in page, the API.
		const who = signedIn(request);
		const gate = gatePassed(request, who);
		if (!gate && !alwaysPublic(pathname)) {
			req.resume();
			if (pathname === "/api" || pathname.startsWith("/api/")) return send(res, 401, { error: "Enter the site password first." });
			if (method === "GET" || method === "HEAD") return sendPage(res, 200, gatePage());
			return send(res, 401, { error: "Enter the site password first." });
		}
		if (pathname === "/api/auth/logout" && method === "POST") return logout(res, request);
		if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) return send(res, 404, { error: "Not found." });
		if (pathname === "/api/accounts" || pathname.startsWith("/api/accounts/")) return accountsApi(req, res, request, pathname);
		// Only the front door talks to these (children.ts).
		if (internalPath(req.url)) return send(res, 404, { error: "Not found." });
		return forward(req, res, request, who, gate);
	}

	const server = http.createServer((req, res) => {
		handle(req, res).catch((error: unknown) => {
			if (error instanceof HttpError) return send(res, error.status, { error: error.message });
			console.error("[front door]", error);
			send(res, 503, { error: "LearnHarness could not answer. Try again in a moment." });
		});
	});
	// Uploads from a phone can take minutes, and the app's own streams stay open.
	server.requestTimeout = 0;
	server.keepAliveTimeout = 65_000;
	server.on("upgrade", (_req, socket: Duplex) => socket.destroy());
	return server;
}
