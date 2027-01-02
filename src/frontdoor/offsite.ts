/**
 * Off-site copies for every account (docs/backups.md), sent by the front door.
 *
 * Each account's process makes its own daily copies on the server, as the
 * single-user server always did. It never holds the storage keys or the
 * passphrase: anyone with those could read every account's off-site copies,
 * and friends' processes run code we don't fully control (plugins, model
 * tools). So the front door, which already has them in its environment,
 * looks in every account's backups folder every few minutes and sends the
 * newest copy it hasn't sent yet, encrypted, to users/<id>/ in the bucket.
 * Every account is treated the same, the owner's included.
 *
 * It also sends its own lists, encrypted, to accounts/ whenever they change:
 * the accounts file (who may sign in, and which id is whose folder) and the
 * study groups in /data/groups/. scripts/unpack-accounts-backup.mjs puts
 * them back. It warns in the log when the volume is filling up.
 *
 * It runs as root and the backups folders belong to the accounts, so it
 * never trusts a path in them: each copy is opened without following links
 * and must be a plain file owned by that account's own system user. What it
 * did for an account goes to /data/offsite-reports/<id>.json (a folder only
 * root writes; each file readable by its account alone), which that
 * account's Settings → Data reads. Its own memory is state.json in
 * /data/.lh-offsite, readable by root only.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { encryptFile, ENCRYPTED_SUFFIX } from "../server/backup-crypto.ts";
import { listCopies, type OffsiteReport } from "../server/backup-names.ts";
import { offsiteConfig, pruneOffsite, uploadOffsite, type OffsiteConfig } from "../server/backup-offsite.ts";
import { ADMIN_ID, accountFolder } from "./accounts.ts";
import { accountIds, accountPaths, accountsRoot, separateUsers, type ChildAccount } from "./children.ts";

type Env = Record<string, string | undefined>;

export const TICK_MS = 2 * 60_000;
/** After a failed upload, wait this long before trying that account again. */
const RETRY_AFTER_MS = 30 * 60_000;
/** The accounts file goes at most this often (it changes on every invite). */
const ACCOUNTS_EVERY_MS = 60 * 60_000;
const ACCOUNTS_NAME = /^accounts-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.json\.lhbk$/;
const SPARE_BYTES = 10 * 1024 * 1024;
/** The accounts file and study groups together stay well under this. */
const LIST_MAX_BYTES = 20 * 1024 * 1024;
export const ACCOUNTS_BUNDLE_FORMAT = "learnharness-accounts-1";
/** What goes to accounts/ in the bucket: each file's path under /data and its text. */
export interface AccountsBundle { format: typeof ACCOUNTS_BUNDLE_FORMAT; files: Record<string, string> }
/** The disk warning: this share of the volume used, or less than this left. */
export const DISK_WARN_SHARE = 0.8;
export const DISK_WARN_FREE_BYTES = 100 * 1024 * 1024;

export interface DiskUse { totalBytes: number; freeBytes: number; usedBytes: number; warn: boolean }

export function diskUse(folder: string): DiskUse | null {
	try {
		const s = fs.statfsSync(folder);
		const totalBytes = s.blocks * s.bsize;
		const freeBytes = s.bavail * s.bsize;
		// What is left for us (bavail), not counting space reserved for root.
		const usedBytes = Math.max(0, totalBytes - freeBytes);
		return { totalBytes, freeBytes, usedBytes, warn: totalBytes > 0 && (usedBytes / totalBytes >= DISK_WARN_SHARE || freeBytes < DISK_WARN_FREE_BYTES) };
	} catch { return null; }
}

interface AccountState { sent?: string; lastAt?: string; lastError?: string; failedAt?: string }
interface State { accounts: Record<string, AccountState>; accountsFile?: { hash?: string; lastAt?: string; lastError?: string }; diskWarnedAt?: string }

export interface OffsiteSyncOptions {
	env?: Env;
	accounts: () => ChildAccount[];
	now?: () => Date;
	upload?: typeof uploadOffsite;
	prune?: typeof pruneOffsite;
	log?: (line: string) => void;
}

const stamp = (now: Date) => now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export class OffsiteSync {
	private readonly env: Env;
	private running: Promise<void> | null = null;
	private timer: NodeJS.Timeout | null = null;

	constructor(private readonly options: OffsiteSyncOptions) {
		this.env = options.env ?? process.env;
	}

	private get root(): string { return accountsRoot(this.env); }
	/** Root's own folder: the state and the encrypted file while it uploads. */
	get workDir(): string { return path.join(this.root, ".lh-offsite"); }
	/** Where an account's process reads what happened to its copies (LH_BACKUP_OFFSITE_REPORT). */
	static reportFile(root: string, id: string): string {
		if (id !== ADMIN_ID) accountFolder(root, id);
		return path.join(root, "offsite-reports", `${id}.json`);
	}
	private now(): Date { return (this.options.now ?? (() => new Date()))(); }
	private log(line: string): void { (this.options.log ?? console.log)(`[front door] ${line}`); }

	/** The storage settings with no prefix; each account gets its own below. */
	config(): OffsiteConfig | string | null {
		return offsiteConfig({ ...this.env, LH_BACKUP_PREFIX: "" });
	}

	keep(): number {
		const n = Number(this.env.LH_BACKUP_OFFSITE_KEEP);
		return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 365) : 14;
	}

	/** Where the account's process writes its copies (backupDir in backup-schedule.ts). */
	backupsDir(account: ChildAccount): string {
		if (account.id === ADMIN_ID && this.env.LH_BACKUP_DIR?.trim()) return path.resolve(this.env.LH_BACKUP_DIR.trim());
		return path.join(path.dirname(accountPaths(account, this.env).data), "backups");
	}

	static prefixFor(id: string): string { return `users/${id}/`; }

	/** A folder of ours: a real folder (not a link), created if missing, with this mode. */
	private ownFolder(folder: string, mode: number): void {
		let stat: fs.Stats | null = null;
		try { stat = fs.lstatSync(folder); } catch { /* missing */ }
		if (stat && (!stat.isDirectory() || stat.isSymbolicLink() || (separateUsers(this.env) && stat.uid !== 0))) fs.rmSync(folder, { recursive: true, force: true });
		fs.mkdirSync(folder, { recursive: true, mode });
		fs.chmodSync(folder, mode);
	}

	private readState(): State {
		try {
			const state = JSON.parse(fs.readFileSync(path.join(this.workDir, "state.json"), "utf8")) as State;
			return state && typeof state === "object" && state.accounts ? state : { accounts: {} };
		} catch { return { accounts: {} }; }
	}

	private writeState(state: State): void {
		this.ownFolder(this.workDir, 0o700);
		const file = path.join(this.workDir, "state.json");
		const temp = `${file}.tmp-${randomBytes(4).toString("hex")}`;
		fs.writeFileSync(temp, JSON.stringify(state, null, "\t"), { mode: 0o600 });
		fs.renameSync(temp, file);
	}

	/** Tells the account's Settings → Data what happened. Never fails the pass. */
	private report(account: ChildAccount, report: OffsiteReport): void {
		try {
			const file = OffsiteSync.reportFile(this.root, account.id);
			this.ownFolder(path.dirname(file), 0o711);
			const temp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
			fs.writeFileSync(temp, JSON.stringify(report, null, "\t"), { mode: 0o600, flag: "wx" });
			const ids = accountIds(account, this.env);
			if (ids) fs.chownSync(temp, ids.uid, ids.gid);
			fs.renameSync(temp, file);
		} catch (error) {
			this.log(`Could not write ${account.username}'s off-site report: ${message(error)}`);
		}
	}

	/** Opens a copy in an account's folder: no links, a plain file, the account's own. */
	private openCopy(account: ChildAccount, file: string): { fd: number; size: number } {
		const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
		try {
			const stat = fs.fstatSync(fd);
			const ids = accountIds(account, this.env);
			if (!stat.isFile() || (ids && stat.uid !== ids.uid)) throw new Error("That copy isn't a plain file of this account's.");
			return { fd, size: stat.size };
		} catch (error) {
			fs.closeSync(fd);
			throw error;
		}
	}

	/** Encrypts the open file in root's folder and uploads it as prefix + name. Closes the file. */
	private async send(config: OffsiteConfig, from: { fd: number; size: number }, prefix: string, name: string): Promise<string> {
		let encrypted: string | null = null;
		try {
			this.ownFolder(this.workDir, 0o700);
			const s = fs.statfsSync(this.workDir);
			if (s.bavail * s.bsize < from.size + SPARE_BYTES) throw new Error(`Not enough room on the server's disk to encrypt the copy (${Math.round((s.bavail * s.bsize) / 1048576)} MB free).`);
			encrypted = path.join(this.workDir, `upload-${randomBytes(6).toString("hex")}${ENCRYPTED_SUFFIX}`);
			const fd = from.fd;
			from.fd = -1;
			await encryptFile({ fd }, encrypted, config.passphrase);
			return await (this.options.upload ?? uploadOffsite)({ ...config, prefix }, encrypted, name);
		} finally {
			if (from.fd >= 0) fs.closeSync(from.fd);
			if (encrypted) fs.rmSync(encrypted, { force: true });
		}
	}

	private async syncAccount(config: OffsiteConfig | string | null, account: ChildAccount, state: State, now: Date): Promise<void> {
		const dir = this.backupsDir(account);
		const own = (state.accounts[account.id] ??= {});
		const base: OffsiteReport = { state: "not-set-up", keep: this.keep(), lastAt: own.lastAt, lastName: own.sent, lastError: own.lastError };
		if (config === null) { this.report(account, { ...base, lastError: undefined }); return; }
		if (typeof config === "string") { this.report(account, { ...base, state: "misconfigured", error: config }); return; }
		const setUp: OffsiteReport = { ...base, state: "set-up", host: config.endpoint.host, bucket: config.bucket };
		// The newest copy that isn't a before-restore safety copy.
		const newest = listCopies(dir).find((copy) => copy.kind !== "before-restore");
		if (!newest || newest.name === own.sent) { this.report(account, setUp); return; }
		if (own.failedAt && now.getTime() - Date.parse(own.failedAt) < RETRY_AFTER_MS) { this.report(account, setUp); return; }
		const prefix = OffsiteSync.prefixFor(account.id);
		try {
			const key = await this.send(config, this.openCopy(account, path.join(dir, newest.name)), prefix, `${newest.name}${ENCRYPTED_SUFFIX}`);
			own.sent = newest.name;
			own.lastAt = now.toISOString();
			delete own.lastError;
			delete own.failedAt;
			this.log(`Sent ${account.username}'s backup off-site (${key}, ${(newest.size / 1048576).toFixed(1)} MB).`);
			try {
				await (this.options.prune ?? pruneOffsite)({ ...config, prefix }, this.keep());
			} catch (error) {
				this.log(`Removing ${account.username}'s old off-site copies failed: ${message(error)}`);
			}
		} catch (error) {
			own.lastError = message(error);
			own.failedAt = now.toISOString();
			this.log(`Sending ${account.username}'s backup off-site failed: ${own.lastError}`);
		}
		this.report(account, { ...setUp, lastAt: own.lastAt, lastName: own.sent, lastError: own.lastError });
	}

	/** A root-only file, read without following links; null when it's missing or not a plain file. */
	private static readPlain(file: string, maxBytes: number): string | null {
		let fd: number;
		try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); } catch { return null; }
		try {
			const stat = fs.fstatSync(fd);
			if (!stat.isFile() || stat.size > maxBytes) return null;
			return fs.readFileSync(fd, "utf8");
		} finally { fs.closeSync(fd); }
	}

	/** The front door's own lists in one JSON: accounts.json and every study group in groups/. */
	lists(): AccountsBundle | null {
		const accounts = OffsiteSync.readPlain(path.join(this.root, "accounts.json"), LIST_MAX_BYTES);
		if (accounts === null) return null;
		const files: Record<string, string> = { "accounts.json": accounts };
		let total = accounts.length;
		const groups = path.join(this.root, "groups");
		let names: string[] = [];
		try { names = fs.readdirSync(groups).filter((name) => /^[A-Za-z0-9_-]{1,80}\.json$/.test(name)).sort(); } catch { /* no groups yet */ }
		for (const name of names) {
			const text = OffsiteSync.readPlain(path.join(groups, name), LIST_MAX_BYTES);
			if (text === null) continue;
			total += text.length;
			if (total > LIST_MAX_BYTES) { this.log("The study groups are too large to send off-site in full; some were left out."); break; }
			files[`groups/${name}`] = text;
		}
		return { format: ACCOUNTS_BUNDLE_FORMAT, files };
	}

	/** The accounts file and study groups, encrypted, whenever they changed (at most hourly). */
	private async syncAccountsFile(config: OffsiteConfig, state: State, now: Date): Promise<void> {
		const bundle = this.lists();
		if (!bundle) return;
		const text = Buffer.from(JSON.stringify(bundle), "utf8");
		const hash = createHash("sha256").update(text).digest("hex");
		const last = (state.accountsFile ??= {});
		if (last.hash === hash) return;
		if (last.lastAt && now.getTime() - Date.parse(last.lastAt) < ACCOUNTS_EVERY_MS) return;
		const copy = path.join(this.workDir, `accounts-${randomBytes(6).toString("hex")}.json`);
		try {
			this.ownFolder(this.workDir, 0o700);
			fs.writeFileSync(copy, text, { mode: 0o600, flag: "wx" });
			await this.send(config, { fd: fs.openSync(copy, "r"), size: text.length }, "accounts/", `accounts-${stamp(now)}.json${ENCRYPTED_SUFFIX}`);
			last.hash = hash;
			delete last.lastError;
			try { await (this.options.prune ?? pruneOffsite)({ ...config, prefix: "accounts/" }, this.keep(), ACCOUNTS_NAME); } catch (error) { this.log(`Removing old off-site accounts files failed: ${message(error)}`); }
		} catch (error) {
			last.lastError = message(error);
			this.log(`Sending the accounts file off-site failed: ${last.lastError}`);
		} finally {
			fs.rmSync(copy, { force: true });
		}
		last.lastAt = now.toISOString();
	}

	private warnDisk(state: State, now: Date): void {
		const disk = diskUse(this.root);
		if (!disk?.warn) return;
		if (state.diskWarnedAt && now.getTime() - Date.parse(state.diskWarnedAt) < 24 * 3_600_000) return;
		state.diskWarnedAt = now.toISOString();
		this.log(`The server's disk is filling up: ${Math.round(disk.usedBytes / 1048576)} of ${Math.round(disk.totalBytes / 1048576)} MB used, ${Math.round(disk.freeBytes / 1048576)} MB free. Settings → People shows who uses what.`);
	}

	/** One pass over every account. A second call while one runs waits for it. */
	sync(): Promise<void> {
		if (this.running) return this.running;
		this.running = (async () => {
			const state = this.readState();
			const now = this.now();
			const config = this.config();
			const accounts = [{ id: ADMIN_ID, username: "owner" }, ...this.options.accounts().filter((a) => a.id !== ADMIN_ID)];
			for (const account of accounts) {
				try { accountFolderCheck(this.root, account.id); } catch { continue; }
				await this.syncAccount(config, account, state, now);
			}
			if (config && typeof config !== "string") await this.syncAccountsFile(config, state, now);
			this.warnDisk(state, now);
			// Forget removed accounts (their folder moved to /data/removed).
			const ids = new Set(accounts.map((a) => a.id));
			for (const id of Object.keys(state.accounts)) if (!ids.has(id)) delete state.accounts[id];
			this.writeState(state);
		})().finally(() => { this.running = null; });
		return this.running;
	}

	/** What the People page shows for an account. */
	status(id: string): { lastAt?: string; lastError?: string } {
		const own = this.readState().accounts[id];
		return own ? { lastAt: own.lastAt, lastError: own.lastError } : {};
	}

	start(): void {
		if (this.timer) return;
		const tick = () => { this.sync().catch((error) => this.log(`Off-site pass failed: ${message(error)}`)); };
		// Soon after start, so Settings → Data shows the set-up at once; copies follow on later passes.
		const first = setTimeout(tick, 30_000);
		first.unref();
		this.timer = setInterval(tick, TICK_MS);
		this.timer.unref();
	}

	stop(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}
}

/** The owner's id isn't a folder id; friends' must be. */
function accountFolderCheck(root: string, id: string): void {
	if (id !== ADMIN_ID) accountFolder(root, id);
}

