/**
 * Cloud mode (LH_CLOUD=1): one always-on server shared by the owner's devices
 * (phone PWA, browsers, the desktop app in remote mode). Single user, password
 * only. See docs/cloud-deploy.md.
 *
 * - The password is never stored in plain text: LH_PASSWORD_HASH holds a
 *   scrypt hash made by `npm run cloud:hash-password`.
 * - A successful login sets a stateless, HMAC-signed session cookie. The HMAC
 *   key mixes LH_SESSION_SECRET with the password hash, so rotating either one
 *   signs every device out.
 * - Verification of the cookie is synchronous so Proxy and the self-checking
 *   routes (which share apiRequestRefusal) can use it without awaiting.
 */
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";

type Env = Record<string, string | undefined>;

export const SESSION_COOKIE = "lh_session";
/** Owner decision: 90 days, fixed (not sliding). */
export const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
const MIN_SESSION_SECRET_LENGTH = 32;
const TOKEN_VERSION = "v1";

/** Child processes (CLI providers, browser helper) must never inherit these. */
export const CLOUD_SECRET_ENV = ["LH_SESSION_SECRET", "LH_PASSWORD_HASH", "LH_FRONT_DOOR_SECRET", "LH_VAPID_PRIVATE_KEY"] as const;

export function cloudMode(env: Env = process.env): boolean {
	return env.LH_CLOUD === "1";
}

// ─── Behind the accounts front door (docs/accounts.md) ─────────────────────
//
// With accounts, a small front door (src/frontdoor/) signs people in and runs
// one LearnHarness process per account. That process does not check passwords
// itself: the front door adds FRONT_DOOR_HEADER with the process's own random
// secret to every request it forwards, and strips the header from requests
// that come from outside.

export const FRONT_DOOR_HEADER = "x-lh-front-door";
/** Set by the front door beside FRONT_DOOR_HEADER: the signed-in username. */
export const ACCOUNT_NAME_HEADER = "x-lh-account";
/** "1" when the signed-in account is the admin. */
export const ACCOUNT_ADMIN_HEADER = "x-lh-account-admin";
/** "1" for the server's owner: the one admin who may install plugins. */
export const ACCOUNT_OWNER_HEADER = "x-lh-account-owner";
/** "1" when the browser has passed the site password but not signed in to an account yet. */
export const GATE_HEADER = "x-lh-gate";
const MIN_FRONT_DOOR_SECRET_LENGTH = 32;

/** True in a per-account process started by the front door. */
export function behindFrontDoor(env: Env = process.env): boolean {
	return (env.LH_FRONT_DOOR_SECRET ?? "").length >= MIN_FRONT_DOOR_SECRET_LENGTH;
}

function frontDoorAuthenticated(headers: Headers, env: Env): boolean {
	const supplied = headers.get(FRONT_DOOR_HEADER);
	if (!supplied) return false;
	const expected = Buffer.from(env.LH_FRONT_DOOR_SECRET!);
	const given = Buffer.from(supplied);
	return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Who is signed in, as the front door told this process; null without accounts or a session. */
export function requestAccount(request: Request, env: Env = process.env): { username: string; admin: boolean; owner: boolean } | null {
	if (!cloudMode(env) || !behindFrontDoor(env) || !frontDoorAuthenticated(request.headers, env)) return null;
	const username = request.headers.get(ACCOUNT_NAME_HEADER) ?? "";
	if (!username) return null;
	return { username, admin: request.headers.get(ACCOUNT_ADMIN_HEADER) === "1", owner: request.headers.get(ACCOUNT_OWNER_HEADER) === "1" };
}

/** With accounts: has this browser passed the site password (signed in or not)? */
export function requestGatePassed(request: Request, env: Env = process.env): boolean {
	if (!behindFrontDoor(env) || !frontDoorAuthenticated(request.headers, env)) return false;
	return request.headers.get(GATE_HEADER) === "1" || !!request.headers.get(ACCOUNT_NAME_HEADER);
}

/** Behind a TLS-terminating reverse proxy, trust its X-Forwarded-* headers. */
export function trustProxy(env: Env = process.env): boolean {
	return env.LH_TRUST_PROXY === "1";
}

// ─── Password hashing (scrypt) ──────────────────────────────────────────────

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keyLength: 32 } as const;
const HASH_PATTERN = /^scrypt:(\d+):(\d+):(\d+):([A-Za-z0-9+/=]+):([A-Za-z0-9+/=]+)$/;

function scrypt(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		scryptCallback(password, salt, keyLength, options, (error, key) => error ? reject(error) : resolve(key));
	});
}

function scryptOptions(N: number, r: number, p: number): ScryptOptions {
	// Node's default maxmem (32 MiB) is too small for N=2^15, r=8 (needs 32 MiB + overhead).
	return { N, r, p, maxmem: 128 * N * r * 2 };
}

/** Format: scrypt:N:r:p:saltBase64:hashBase64 (no `$`, so .env files,
 *  docker compose and hosting dashboards never try to interpolate it). */
export async function hashPassword(password: string): Promise<string> {
	if (!password) throw new Error("Password must not be empty.");
	const salt = randomBytes(16);
	const key = await scrypt(password, salt, SCRYPT.keyLength, scryptOptions(SCRYPT.N, SCRYPT.r, SCRYPT.p));
	return `scrypt:${SCRYPT.N}:${SCRYPT.r}:${SCRYPT.p}:${salt.toString("base64")}:${key.toString("base64")}`;
}

function parseHash(stored: string) {
	const match = HASH_PATTERN.exec(stored.trim());
	if (!match) return null;
	const [, n, r, p, salt, key] = match;
	const N = Number(n), R = Number(r), P = Number(p);
	// Bounds keep a malformed env value from turning login into a CPU/memory sink.
	if (!Number.isSafeInteger(N) || N < 2 || N > 1 << 20 || (N & (N - 1)) !== 0) return null;
	if (!Number.isSafeInteger(R) || R < 1 || R > 32 || !Number.isSafeInteger(P) || P < 1 || P > 16) return null;
	const saltBytes = Buffer.from(salt!, "base64");
	const keyBytes = Buffer.from(key!, "base64");
	if (saltBytes.length < 8 || keyBytes.length < 16 || keyBytes.length > 64) return null;
	return { N, r: R, p: P, salt: saltBytes, key: keyBytes };
}

export function isPasswordHash(stored: string | undefined): boolean {
	return !!stored && parseHash(stored) !== null;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
	const parsed = parseHash(stored);
	if (!parsed || typeof password !== "string") return false;
	const key = await scrypt(password, parsed.salt, parsed.key.length, scryptOptions(parsed.N, parsed.r, parsed.p));
	return timingSafeEqual(key, parsed.key);
}

// ─── Configuration ──────────────────────────────────────────────────────────

/** Why cloud mode cannot run safely, or null when it can (or is off). */
export function cloudConfigError(env: Env = process.env): string | null {
	if (!cloudMode(env)) return null;
	if (env.LH_DESKTOP_SERVER === "1" || env.LH_DESKTOP_API_SECRET) {
		return "LH_CLOUD=1 cannot be combined with the desktop shell's local server.";
	}
	// The front door checks passwords; this process only checks its secret.
	if (behindFrontDoor(env)) return null;
	if (!isPasswordHash(env.LH_PASSWORD_HASH)) {
		return "LH_CLOUD=1 needs LH_PASSWORD_HASH (create it with `npm run cloud:hash-password`).";
	}
	if ((env.LH_SESSION_SECRET ?? "").length < MIN_SESSION_SECRET_LENGTH) {
		return `LH_CLOUD=1 needs LH_SESSION_SECRET with at least ${MIN_SESSION_SECRET_LENGTH} characters (for example \`openssl rand -hex 32\`).`;
	}
	return null;
}

// ─── Session tokens ─────────────────────────────────────────────────────────

function signingKey(env: Env): Buffer | null {
	if (cloudConfigError(env) || behindFrontDoor(env)) return null;
	return createHmac("sha256", env.LH_SESSION_SECRET!).update(env.LH_PASSWORD_HASH!.trim()).digest();
}

function sign(payload: string, key: Buffer): string {
	return createHmac("sha256", key).update(payload).digest("base64url");
}

export function createSessionToken(env: Env = process.env, now: number = Date.now()): string {
	const key = signingKey(env);
	if (!key) throw new Error("Cloud mode is not configured.");
	const expires = Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS;
	const payload = `${TOKEN_VERSION}.${expires}.${randomBytes(9).toString("base64url")}`;
	return `${payload}.${sign(payload, key)}`;
}

export function verifySessionToken(token: string | undefined | null, env: Env = process.env, now: number = Date.now()): boolean {
	if (!token || token.length > 512) return false;
	const key = signingKey(env);
	if (!key) return false;
	const parts = token.split(".");
	if (parts.length !== 4 || parts[0] !== TOKEN_VERSION) return false;
	const expires = Number(parts[1]);
	if (!Number.isSafeInteger(expires) || expires * 1000 <= now) return false;
	const expected = Buffer.from(sign(parts.slice(0, 3).join("."), key));
	const supplied = Buffer.from(parts[3]!);
	return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

/** Reads only the session cookie; tolerant of other cookies and spacing. */
export function sessionCookieValue(cookieHeader: string | null): string | undefined {
	if (!cookieHeader) return;
	for (const part of cookieHeader.split(";")) {
		const index = part.indexOf("=");
		if (index < 0) continue;
		if (part.slice(0, index).trim() === SESSION_COOKIE) return part.slice(index + 1).trim();
	}
}

export function requestAuthenticated(request: Request, env: Env = process.env): boolean {
	if (behindFrontDoor(env)) return requestAccount(request, { ...env, LH_CLOUD: "1" }) !== null;
	return verifySessionToken(sessionCookieValue(request.headers.get("cookie")), env);
}

// ─── Request origin (reverse-proxy aware) ───────────────────────────────────

function firstHeaderValue(value: string | null): string | undefined {
	const first = value?.split(",")[0]?.trim();
	return first || undefined;
}

/** The scheme+host the browser actually used. Forwarded headers count only
 *  with LH_TRUST_PROXY=1, because any client can send them. */
export function effectiveOrigin(request: Request, env: Env = process.env): string | undefined {
	try {
		const url = new URL(request.url);
		let protocol = url.protocol;
		let host = request.headers.get("host") ?? url.host;
		if (trustProxy(env)) {
			const proto = firstHeaderValue(request.headers.get("x-forwarded-proto"))?.toLowerCase();
			if (proto === "https" || proto === "http") protocol = `${proto}:`;
			host = firstHeaderValue(request.headers.get("x-forwarded-host")) ?? host;
		}
		const addressed = new URL(`${protocol}//${host}`);
		if (!["http:", "https:"].includes(addressed.protocol) || addressed.username || addressed.password || addressed.pathname !== "/" || addressed.search || addressed.hash) return;
		return addressed.origin;
	} catch { return; }
}

export function effectiveHost(request: Request, env: Env = process.env): string | null {
	if (trustProxy(env)) {
		const forwarded = firstHeaderValue(request.headers.get("x-forwarded-host"));
		if (forwarded) return forwarded;
	}
	return request.headers.get("host") ?? (() => { try { return new URL(request.url).host; } catch { return null; } })();
}

export function requestIsHttps(request: Request, env: Env = process.env): boolean {
	return effectiveOrigin(request, env)?.startsWith("https:") ?? false;
}

// ─── Session cookie headers ─────────────────────────────────────────────────

export function sessionCookie(token: string, secure: boolean): string {
	return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function clearedSessionCookie(secure: boolean): string {
	return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

// ─── Login rate limiting ────────────────────────────────────────────────────

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES_PER_CLIENT = 5;
/** Caps total guessing even if a client rotates addresses. */
export const LOGIN_MAX_FAILURES_GLOBAL = 50;

/** Without a trusted proxy every request looks the same, so all share one bucket. */
export function loginClientKey(request: Request, env: Env = process.env): string {
	if (!trustProxy(env)) return "direct";
	// The trusted proxy appends the real peer last; earlier entries are client-supplied.
	const entries = (request.headers.get("x-forwarded-for") ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
	return entries.at(-1) ?? request.headers.get("x-real-ip")?.trim() ?? "unknown";
}

export class LoginRateLimiter {
	private failures = new Map<string, number[]>();
	private global: number[] = [];

	constructor(private readonly now: () => number = Date.now) {}

	private prune(list: number[]): number[] {
		const cutoff = this.now() - LOGIN_WINDOW_MS;
		return list.filter((time) => time > cutoff);
	}

	/** Seconds until another attempt is allowed, or 0. */
	retryAfter(key: string): number {
		const own = this.prune(this.failures.get(key) ?? []);
		this.global = this.prune(this.global);
		if (own.length) this.failures.set(key, own); else this.failures.delete(key);
		const blocking = own.length >= LOGIN_MAX_FAILURES_PER_CLIENT ? own : this.global.length >= LOGIN_MAX_FAILURES_GLOBAL ? this.global : null;
		if (!blocking) return 0;
		const oldest = blocking[blocking.length - (blocking === own ? LOGIN_MAX_FAILURES_PER_CLIENT : LOGIN_MAX_FAILURES_GLOBAL)]!;
		return Math.max(1, Math.ceil((oldest + LOGIN_WINDOW_MS - this.now()) / 1000));
	}

	recordFailure(key: string): void {
		const time = this.now();
		this.failures.set(key, [...this.prune(this.failures.get(key) ?? []), time]);
		this.global = [...this.prune(this.global), time];
	}

	recordSuccess(key: string): void {
		this.failures.delete(key);
	}
}

const LIMITER_KEY = Symbol.for("lh.cloudLoginLimiter");
/** One limiter per process, surviving dev module reloads. */
export function loginRateLimiter(): LoginRateLimiter {
	const g = globalThis as Record<symbol, LoginRateLimiter | undefined>;
	return g[LIMITER_KEY] ??= new LoginRateLimiter();
}

// ─── Public (unauthenticated) paths in cloud mode ───────────────────────────

/** Exact paths reachable without a session: the login page and its API, plus
 *  install metadata iOS fetches without cookies, and the push-only service
 *  worker (its update checks may come without a session). With accounts, the
 *  invite page and its API are public too (the front door answers the API).
 *  Everything else is gated. */
const PUBLIC_PATHS = new Set(["/login", "/invite", "/api/auth/invite", "/api/auth/login", "/api/auth/logout", "/manifest.webmanifest", "/icon.svg", "/apple-icon.png", "/favicon.ico", "/sw.js"]);

export function cloudPublicPath(pathname: string): boolean {
	const normalized = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
	// Bundled font files (public/fonts) so the login page renders in the app's type.
	return PUBLIC_PATHS.has(normalized) || /^\/fonts\/[^/]+$/.test(normalized);
}

/** Only same-site relative paths survive as a post-login destination. */
export function safeNextPath(value: string | null | undefined): string {
	if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || value.includes("\0")) return "/";
	try {
		const url = new URL(value, "http://lh.invalid");
		if (url.origin !== "http://lh.invalid") return "/";
		if (url.pathname === "/login") return "/";
		const result = url.pathname + url.search + url.hash;
		// Dot segments collapse while parsing ("/.//x" → "//x"): check the result too.
		return result.startsWith("//") || result.startsWith("/\\") ? "/" : result;
	} catch { return "/"; }
}

/** With accounts, community plugins run code that can reach every account's
 *  folder on the server, so only the owner may install or update them. */
export function pluginInstallRefusal(request: Request, env: Env = process.env): Response | null {
	if (!behindFrontDoor(env)) return null;
	if (requestAccount(request, { ...env, LH_CLOUD: "1" })?.owner) return null;
	return Response.json({ error: "Only the server's owner can install community plugins on this server: a plugin runs code that can reach everyone's data." }, { status: 403, headers: { "Cache-Control": "no-store" } });
}
