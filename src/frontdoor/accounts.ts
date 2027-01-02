/**
 * The accounts file of the front door (docs/accounts.md): who may sign in,
 * and the one-time links the admin hands out. It lives at
 * <LH_ACCOUNTS_ROOT>/accounts.json (the volume's root, /data in Docker),
 * beside the account folders, and is never read by an account's process.
 *
 * The admin is not in the account list: its username is LH_ADMIN_USERNAME
 * (default "admin"). Its password is its own, separate from the site
 * password (LH_PASSWORD_HASH) that friends also know: LH_ADMIN_PASSWORD_HASH
 * when set, otherwise the hash the admin saved in Settings → Account
 * (adminPasswordHash here). `startedAt` is when accounts were first switched
 * on; sign-ins from before that moment can only be the admin's own devices.
 *
 * Links are stored as SHA-256 hashes only; the plain token is shown once.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { writeFileAtomicSync } from "../store/atomic-write.ts";

export const ADMIN_ID = "admin";
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** A link that also skips the site password lasts a day. */
export const PASS_INVITE_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_ACCOUNTS = 10;
/** Friends' processes run as system users from here up (children.ts). */
export const FIRST_ACCOUNT_UID = 20001;
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const ID_PATTERN = /^[a-z0-9]{12}$/;

export interface Account {
	id: string;
	username: string;
	passwordHash: string;
	createdAt: string;
	/** Made an admin by the owner: sees admin-only settings (such as sending a test
	 *  reminder). Only the owner manages accounts; no admin reads others' data. */
	admin?: boolean;
	/** The system user the account's process runs as, when the front door runs as root. */
	uid?: number;
	/** Joined with a link that skips the site password: their devices get a pass tied to
	 *  this account, and they may sign in on the site password page with their own password. */
	skipsSitePassword?: boolean;
}

/** kind "invite" makes a new account; kind "reset" sets a new password on `accountId`. */
export interface AccountLink {
	id: string;
	kind: "invite" | "reset";
	tokenHash: string;
	accountId?: string;
	/** An invite made by the owner that works without the site password (24 hours). */
	skipSitePassword?: boolean;
	createdAt: string;
	expiresAt: string;
}

export interface AccountsFile {
	version: 1;
	accounts: Account[];
	links: AccountLink[];
	startedAt?: string;
	adminPasswordHash?: string;
	/** The owner's username, chosen in Settings → Account (else LH_ADMIN_USERNAME, else "admin"). */
	ownerUsername?: string;
}

type Env = Record<string, string | undefined>;

export function adminUsername(env: Env = process.env): string {
	const name = (env.LH_ADMIN_USERNAME ?? "").trim().toLowerCase();
	return USERNAME_PATTERN.test(name) ? name : "admin";
}

export function maxAccounts(env: Env = process.env): number {
	const value = Number(env.LH_MAX_ACCOUNTS);
	return Number.isSafeInteger(value) && value >= 0 ? value : DEFAULT_MAX_ACCOUNTS;
}

/** Lower-cased, or an error to show the person choosing it. */
export function checkUsername(raw: unknown): { username: string } | { error: string } {
	const username = typeof raw === "string" ? raw.trim().toLowerCase() : "";
	if (!USERNAME_PATTERN.test(username)) return { error: "Use 2 to 32 letters, digits, - or _, starting with a letter or digit." };
	return { username };
}

export const MIN_PASSWORD_LENGTH = 8;
/** Accounts from a link that skips the site password face the open internet. */
export const PASS_ACCOUNT_MIN_PASSWORD = 12;
export const MAX_PASSWORD_LENGTH = 1024;

export function checkNewPassword(raw: unknown): { password: string } | { error: string } {
	if (typeof raw !== "string" || raw.length < MIN_PASSWORD_LENGTH) return { error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
	if (raw.length > MAX_PASSWORD_LENGTH) return { error: "That password is too long." };
	return { password: raw };
}

export function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

function emptyFile(): AccountsFile {
	return { version: 1, accounts: [], links: [] };
}

function validAccount(value: unknown): value is Account {
	const a = value as Account;
	return !!a && typeof a === "object" && typeof a.id === "string" && ID_PATTERN.test(a.id)
		&& typeof a.username === "string" && USERNAME_PATTERN.test(a.username)
		&& typeof a.passwordHash === "string" && typeof a.createdAt === "string";
}

function validLink(value: unknown): value is AccountLink {
	const l = value as AccountLink;
	return !!l && typeof l === "object" && typeof l.id === "string" && (l.kind === "invite" || l.kind === "reset")
		&& typeof l.tokenHash === "string" && typeof l.createdAt === "string" && typeof l.expiresAt === "string"
		&& (l.accountId === undefined || typeof l.accountId === "string");
}

export class AccountsStore {
	readonly file: string;

	constructor(readonly root: string, private readonly env: Env = process.env, private readonly now: () => number = Date.now) {
		this.file = path.join(root, "accounts.json");
	}

	/** A missing file is an empty list. A corrupt one throws: signing everyone
	 *  in as nobody is better than silently dropping every friend's account. */
	read(): AccountsFile {
		let text: string;
		try { text = fs.readFileSync(this.file, "utf-8"); } catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyFile();
			throw error;
		}
		const parsed = JSON.parse(text) as Partial<AccountsFile>;
		if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.accounts) || !Array.isArray(parsed.links)) {
			throw new Error(`${this.file} is not a valid accounts file.`);
		}
		const accounts = parsed.accounts.filter(validAccount);
		const links = parsed.links.filter(validLink);
		return {
			version: 1, accounts, links,
			...(typeof parsed.startedAt === "string" ? { startedAt: parsed.startedAt } : {}),
			...(typeof parsed.adminPasswordHash === "string" ? { adminPasswordHash: parsed.adminPasswordHash } : {}),
			...(typeof parsed.ownerUsername === "string" && USERNAME_PATTERN.test(parsed.ownerUsername) ? { ownerUsername: parsed.ownerUsername } : {}),
		};
	}

	private write(data: AccountsFile): void {
		fs.mkdirSync(this.root, { recursive: true });
		writeFileAtomicSync(this.file, JSON.stringify(data, null, "\t") + "\n", { mode: 0o600 });
	}

	private update<T>(change: (data: AccountsFile) => T): T {
		const data = this.read();
		const nowMs = this.now();
		data.links = data.links.filter((link) => Date.parse(link.expiresAt) > nowMs);
		const result = change(data);
		this.write(data);
		return result;
	}

	/** Records when accounts were first switched on; returns that moment (ms). */
	ensureStarted(): number {
		const existing = this.read().startedAt;
		if (existing) return Date.parse(existing);
		return this.update((data) => {
			data.startedAt ??= new Date(this.now()).toISOString();
			return Date.parse(data.startedAt);
		});
	}

	startedAt(): number | null {
		const value = this.read().startedAt;
		return value ? Date.parse(value) : null;
	}

	/** The admin's own password hash: LH_ADMIN_PASSWORD_HASH, else the saved one, else none yet. */
	adminPasswordHash(): string | undefined {
		const fromEnv = this.env.LH_ADMIN_PASSWORD_HASH?.trim();
		if (fromEnv) return fromEnv;
		return this.read().adminPasswordHash;
	}

	adminPasswordFromEnv(): boolean {
		return !!this.env.LH_ADMIN_PASSWORD_HASH?.trim();
	}

	/** The owner's username: the one they chose, else LH_ADMIN_USERNAME, else "admin". */
	ownerUsername(): string {
		return this.read().ownerUsername ?? adminUsername(this.env);
	}

	/** Renames the owner. Their data, role and password stay; only the sign-in name changes. */
	setOwnerUsername(raw: unknown): { username: string } | { error: string } {
		const checked = checkUsername(raw);
		if ("error" in checked) return checked;
		return this.update((data) => {
			if (data.accounts.some((account) => account.username === checked.username)) return { error: "That username is taken." };
			data.ownerUsername = checked.username;
			return checked;
		});
	}

	setAdminPassword(passwordHash: string): void {
		this.update((data) => { data.adminPasswordHash = passwordHash; });
	}

	list(): Account[] {
		return this.read().accounts;
	}

	byId(id: string): Account | undefined {
		return this.read().accounts.find((account) => account.id === id);
	}

	byUsername(username: string): Account | undefined {
		const name = username.trim().toLowerCase();
		return this.read().accounts.find((account) => account.username === name);
	}

	/** Open links, without their hashes. */
	openLinks(): Omit<AccountLink, "tokenHash">[] {
		const nowMs = this.now();
		return this.read().links
			.filter((link) => Date.parse(link.expiresAt) > nowMs)
			.map(({ tokenHash: _tokenHash, ...rest }) => rest);
	}

	/** Makes a link and returns its plain token, which is not kept. */
	createLink(kind: "invite" | "reset", accountId?: string, options: { skipSitePassword?: boolean } = {}): { token: string; link: Omit<AccountLink, "tokenHash"> } {
		return this.update((data) => {
			if (kind === "reset" && !data.accounts.some((account) => account.id === accountId)) throw new Error("No such account.");
			if (kind === "reset") data.links = data.links.filter((link) => !(link.kind === "reset" && link.accountId === accountId));
			const token = randomBytes(24).toString("base64url");
			const createdAt = new Date(this.now());
			const link: AccountLink = {
				id: randomBytes(6).toString("hex"),
				kind,
				tokenHash: hashToken(token),
				...(kind === "reset" ? { accountId } : {}),
				...(kind === "invite" && options.skipSitePassword ? { skipSitePassword: true } : {}),
				createdAt: createdAt.toISOString(),
				expiresAt: new Date(createdAt.getTime() + (kind === "invite" && options.skipSitePassword ? PASS_INVITE_TTL_MS : INVITE_TTL_MS)).toISOString(),
			};
			data.links.push(link);
			const { tokenHash: _tokenHash, ...shown } = link;
			return { token, link: shown };
		});
	}

	revokeLink(id: string): boolean {
		return this.update((data) => {
			const before = data.links.length;
			data.links = data.links.filter((link) => link.id !== id);
			return data.links.length !== before;
		});
	}

	/** The open link for a plain token, or undefined. */
	findLink(token: unknown): AccountLink | undefined {
		if (typeof token !== "string" || token.length < 16 || token.length > 128) return;
		const hash = hashToken(token);
		const nowMs = this.now();
		return this.read().links.find((link) => link.tokenHash === hash && Date.parse(link.expiresAt) > nowMs);
	}

	/** Uses an invite link: makes the account and closes the link, in one write. */
	acceptInvite(token: string, username: string, passwordHash: string): Account | { error: string } {
		return this.update((data) => {
			const hash = hashToken(token);
			const link = data.links.find((entry) => entry.tokenHash === hash && entry.kind === "invite");
			if (!link) return { error: "This link has expired or was already used." };
			if (username === (data.ownerUsername ?? adminUsername(this.env)) || data.accounts.some((account) => account.username === username)) {
				return { error: "That username is taken." };
			}
			if (data.accounts.length >= maxAccounts(this.env)) return { error: "This server has no room for more accounts. Ask the admin." };
			let id: string;
			do { id = randomBytes(8).toString("hex").slice(0, 12); } while (data.accounts.some((account) => account.id === id) || id === ADMIN_ID);
			const uid = Math.max(FIRST_ACCOUNT_UID - 1, ...data.accounts.map((entry) => entry.uid ?? 0)) + 1;
			const account: Account = { id, username, passwordHash, createdAt: new Date(this.now()).toISOString(), uid, ...(link.skipSitePassword === true ? { skipsSitePassword: true } : {}) };
			data.accounts.push(account);
			data.links = data.links.filter((entry) => entry !== link);
			return account;
		});
	}

	/** Uses a reset link: sets the password and closes the link. */
	acceptReset(token: string, passwordHash: string): Account | { error: string } {
		return this.update((data) => {
			const hash = hashToken(token);
			const link = data.links.find((entry) => entry.tokenHash === hash && entry.kind === "reset");
			const account = link && data.accounts.find((entry) => entry.id === link.accountId);
			if (!link || !account) return { error: "This link has expired or was already used." };
			account.passwordHash = passwordHash;
			data.links = data.links.filter((entry) => entry !== link);
			return account;
		});
	}

	setAdmin(id: string, admin: boolean): boolean {
		return this.update((data) => {
			const account = data.accounts.find((entry) => entry.id === id);
			if (!account) return false;
			if (admin) account.admin = true; else delete account.admin;
			return true;
		});
	}

	setPassword(id: string, passwordHash: string): boolean {
		return this.update((data) => {
			const account = data.accounts.find((entry) => entry.id === id);
			if (!account) return false;
			account.passwordHash = passwordHash;
			return true;
		});
	}

	/** Takes the account off the list and moves its folder to <root>/removed/,
	 *  so nothing is deleted outright. Returns where the folder went. */
	remove(id: string): { ok: true; movedTo: string | null } | { ok: false } {
		const removed = this.update((data) => {
			const before = data.accounts.length;
			data.accounts = data.accounts.filter((account) => account.id !== id);
			data.links = data.links.filter((link) => link.accountId !== id);
			return data.accounts.length !== before;
		});
		if (!removed) return { ok: false };
		const folder = accountFolder(this.root, id);
		if (!fs.existsSync(folder)) return { ok: true, movedTo: null };
		const target = path.join(this.root, "removed", `${id}-${new Date(this.now()).toISOString().replace(/[:.]/g, "-")}`);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.renameSync(folder, target);
		return { ok: true, movedTo: target };
	}
}

/** A friend's folder. The admin's data stays where the single-user server kept it. */
export function accountFolder(root: string, id: string): string {
	if (!ID_PATTERN.test(id)) throw new Error("Invalid account id.");
	return path.join(root, "users", id);
}
