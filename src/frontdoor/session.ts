/**
 * Front-door cookies (docs/accounts.md). Two steps, two cookies:
 *
 * 1. The site password (LH_PASSWORD_HASH), shared with friends, opens the
 *    site: cookie `lh_gate` = g1.<expires>.<random>.<hmac>.
 * 2. A personal sign-in picks the account: cookie `lh_session` =
 *    v2.<accountId>.<expires>.<random>.<hmac>. Its HMAC key mixes
 *    LH_SESSION_SECRET with that account's own password hash, so a new
 *    password signs the account out everywhere.
 *
 * Cookies from before accounts (lh_session = v1…, made with the site
 * password) pass the first step. Until the admin has a password of their
 * own, one made BEFORE accounts were switched on also signs in as the admin:
 * only the admin's devices can hold one, so that is how the admin gets in to
 * set their password without being locked out.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { SESSION_MAX_AGE_SECONDS, verifySessionToken } from "../server/cloud-auth.ts";
import { ADMIN_ID, type AccountsStore } from "./accounts.ts";

type Env = Record<string, string | undefined>;
const TOKEN_VERSION = "v2";
const GATE_VERSION = "g1";
export const GATE_COOKIE = "lh_gate";

export interface SignedIn {
	id: string;
	username: string;
	/** The owner, or an account the owner made an admin: sees admin-only settings. */
	admin: boolean;
	/** The server's owner (LH_ADMIN_USERNAME): the only one who manages accounts and
	 *  roles and installs plugins. Not in the account list, so nobody can remove it. */
	owner: boolean;
}

function hmacKey(env: Env, purpose: string): Buffer {
	return createHmac("sha256", env.LH_SESSION_SECRET!).update(purpose).digest();
}

function sign(payload: string, key: Buffer): string {
	return createHmac("sha256", key).update(payload).digest("base64url");
}

function matches(expected: string, supplied: string): boolean {
	const a = Buffer.from(expected), b = Buffer.from(supplied);
	return a.length === b.length && timingSafeEqual(a, b);
}

function accountKey(env: Env, accountId: string, passwordHash: string): Buffer {
	return hmacKey(env, `account:${accountId}:${passwordHash.trim()}`);
}

export function passwordHashFor(accountId: string, store: AccountsStore): string | undefined {
	if (accountId === ADMIN_ID) return store.adminPasswordHash();
	return store.byId(accountId)?.passwordHash;
}

export function createAccountToken(accountId: string, passwordHash: string, env: Env = process.env, now: number = Date.now()): string {
	const expires = Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS;
	const payload = `${TOKEN_VERSION}.${accountId}.${expires}.${randomBytes(9).toString("base64url")}`;
	return `${payload}.${sign(payload, accountKey(env, accountId, passwordHash))}`;
}

/** The signed-in account for an lh_session value, or null. */
export function verifyAccountToken(token: string | undefined | null, store: AccountsStore, adminName: string, env: Env = process.env, now: number = Date.now()): SignedIn | null {
	if (!token || token.length > 512) return null;
	if (token.startsWith("v1.")) {
		// Before accounts: the admin's own device, while the admin has no password yet.
		if (store.adminPasswordHash() || !verifySessionToken(token, env, now)) return null;
		const started = store.startedAt();
		const issued = (Number(token.split(".")[1]) - SESSION_MAX_AGE_SECONDS) * 1000;
		return started !== null && issued < started ? { id: ADMIN_ID, username: adminName, admin: true, owner: true } : null;
	}
	const parts = token.split(".");
	if (parts.length !== 5 || parts[0] !== TOKEN_VERSION) return null;
	const [, accountId, expiresText] = parts as [string, string, string, string, string];
	const expires = Number(expiresText);
	if (!Number.isSafeInteger(expires) || expires * 1000 <= now) return null;
	const hash = passwordHashFor(accountId, store);
	if (!hash) return null;
	if (!matches(sign(parts.slice(0, 4).join("."), accountKey(env, accountId, hash)), parts[4]!)) return null;
	if (accountId === ADMIN_ID) return { id: ADMIN_ID, username: adminName, admin: true, owner: true };
	const account = store.byId(accountId);
	return account ? { id: account.id, username: account.username, admin: account.admin === true, owner: false } : null;
}

/** The site-password cookie. Changing LH_PASSWORD_HASH closes the site to every device. */
export function createGateToken(env: Env = process.env, now: number = Date.now()): string {
	const expires = Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS;
	const payload = `${GATE_VERSION}.${expires}.${randomBytes(9).toString("base64url")}`;
	return `${payload}.${sign(payload, hmacKey(env, `gate:${(env.LH_PASSWORD_HASH ?? "").trim()}`))}`;
}

export function verifyGateToken(token: string | undefined | null, env: Env = process.env, now: number = Date.now()): boolean {
	if (!token || token.length > 512) return false;
	const parts = token.split(".");
	if (parts.length !== 4 || parts[0] !== GATE_VERSION) return false;
	const expires = Number(parts[1]);
	if (!Number.isSafeInteger(expires) || expires * 1000 <= now) return false;
	return matches(sign(parts.slice(0, 3).join("."), hmacKey(env, `gate:${(env.LH_PASSWORD_HASH ?? "").trim()}`)), parts[3]!);
}

const ACCOUNT_GATE_VERSION = "ga1";

/** The site password pass for a device of an account that joined with a pass link. It is
 *  tied to that account: removing the account (or the flag) ends it. */
export function createAccountGateToken(account: { id: string; createdAt: string }, env: Env = process.env, now: number = Date.now()): string {
	const expires = Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS;
	const payload = `${ACCOUNT_GATE_VERSION}.${account.id}.${expires}.${randomBytes(9).toString("base64url")}`;
	return `${payload}.${sign(payload, hmacKey(env, `gate-account:${account.id}:${account.createdAt}`))}`;
}

export function verifyAccountGateToken(token: string | undefined | null, store: AccountsStore, env: Env = process.env, now: number = Date.now()): boolean {
	if (!token || token.length > 512) return false;
	const parts = token.split(".");
	if (parts.length !== 5 || parts[0] !== ACCOUNT_GATE_VERSION) return false;
	const expires = Number(parts[2]);
	if (!Number.isSafeInteger(expires) || expires * 1000 <= now) return false;
	const account = store.byId(parts[1]!);
	if (!account || account.skipsSitePassword !== true) return false;
	return matches(sign(parts.slice(0, 4).join("."), hmacKey(env, `gate-account:${account.id}:${account.createdAt}`)), parts[4]!);
}

export function gateCookie(token: string, secure: boolean): string {
	return `${GATE_COOKIE}=${token}; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function cookieValue(cookieHeader: string | null, name: string): string | undefined {
	if (!cookieHeader) return;
	for (const part of cookieHeader.split(";")) {
		const index = part.indexOf("=");
		if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
	}
}
