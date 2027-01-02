/**
 * One LearnHarness process per account (docs/accounts.md).
 *
 * Each account's process is the ordinary single-user server (server.js),
 * listening on 127.0.0.1 only, with its own data folder, key file and home
 * folder. It trusts requests only when they carry its own random
 * LH_FRONT_DOOR_SECRET, which only the front door knows.
 *
 * The admin's process keeps the paths the single-user server always used
 * (LH_DATA_DIR, LH_AUTH_FILE and HOME as the image sets them) and inherits the
 * server's environment, including CLAUDE_CODE_OAUTH_TOKEN. A friend's process
 * gets a short allow-list instead: no Claude token, no provider keys from the
 * environment, never the front door's own secrets. Friends add their own keys
 * in Settings → Providers, which land in their own auth.json.
 *
 * Processes start on a person's first request and stop after
 * LH_ACCOUNT_IDLE_MINUTES without requests or open streams, unless a lesson
 * or background job is still running or the account has reminders on (the
 * reminder clock runs inside the process). The admin's process always runs.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { ADMIN_ID, accountFolder } from "./accounts.ts";
import { ACCOUNT_NAME_HEADER, FRONT_DOOR_HEADER } from "../server/cloud-auth.ts";

type Env = Record<string, string | undefined>;

export interface ChildAccount {
	id: string;
	username: string;
	/** From the accounts file; friends only. */
	uid?: number;
}

// ─── A system user per account ──────────────────────────────────────────────
//
// When the front door runs as root (the Docker image), each account's process
// runs as its own system user, and each account's folder belongs to that user
// alone (mode 700). So code running in a friend's process can't read the
// owner's folder or environment (/proc/<pid>/environ), even if it tried. The
// owner's process runs as "node" (uid 1000), as the single-user server did.
// LH_ACCOUNT_USERS=off turns this off.

export interface Ids { uid: number; gid: number }

export function separateUsers(env: Env = process.env): boolean {
	return typeof process.getuid === "function" && process.getuid() === 0 && env.LH_ACCOUNT_USERS !== "off";
}

export function accountIds(account: ChildAccount, env: Env = process.env): Ids | null {
	if (!separateUsers(env)) return null;
	if (account.id === ADMIN_ID) {
		const uid = Number(env.LH_ADMIN_UID ?? 1000);
		return { uid, gid: uid };
	}
	// Accounts made before ids were stored get one from their id, well above the owner's.
	const uid = account.uid ?? 20001 + (parseInt(account.id.slice(0, 8), 16) % 40000);
	return { uid, gid: uid };
}

function chownTree(folder: string, ids: Ids): void {
	const stack = [folder];
	while (stack.length) {
		const current = stack.pop()!;
		try { fs.lchownSync(current, ids.uid, ids.gid); } catch { continue; }
		let entries: fs.Dirent[] = [];
		try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { /* a file */ }
		for (const entry of entries) {
			const full = path.join(current, entry.name);
			if (entry.isDirectory()) stack.push(full); else { try { fs.lchownSync(full, ids.uid, ids.gid); } catch { /* gone */ } }
		}
	}
}

/** Gives the account's folders to its system user, readable by nobody else. */
export function prepareFolders(account: ChildAccount, env: Env = process.env): void {
	const paths = accountPaths(account, env);
	const ids = accountIds(account, env);
	const folders = [paths.data, paths.home, path.dirname(paths.authFile)];
	for (const folder of folders) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
	if (!ids) return;
	if (account.id === ADMIN_ID) {
		// The owner's folders sit at the volume's top: close them one by one.
		const root = accountsRoot(env);
		const own = [paths.data, paths.home, path.join(root, "backups")];
		for (const folder of own) {
			if (!fs.existsSync(folder)) continue;
			if (fs.statSync(folder).uid !== ids.uid) chownTree(folder, ids);
			fs.chmodSync(folder, 0o700);
		}
		for (const file of [paths.authFile, ...["chatgpt-credentials.json", "github-copilot-credentials.json", "xai-credentials.json"].map((name) => path.join(path.dirname(paths.authFile), name))]) {
			if (!fs.existsSync(file)) continue;
			fs.lchownSync(file, ids.uid, ids.gid);
			fs.chmodSync(file, 0o600);
		}
		// The owner's process writes auth.json beside accounts.json at the volume's top.
		const top = path.dirname(paths.authFile);
		if (fs.statSync(top).uid !== ids.uid) fs.lchownSync(top, ids.uid, ids.gid);
		return;
	}
	const folder = accountFolder(accountsRoot(env), account.id);
	if (fs.statSync(folder).uid !== ids.uid || fs.statSync(paths.data).uid !== ids.uid) chownTree(folder, ids);
	fs.chmodSync(folder, 0o700);
}

/** The shared parts of the volume: folder names visible, contents private; shares open to all. */
export function prepareVolume(env: Env = process.env): void {
	if (!separateUsers(env)) return;
	const root = accountsRoot(env);
	for (const [name, mode] of [["users", 0o711], ["removed", 0o700], ["shares", 0o1777]] as const) {
		const folder = path.join(root, name);
		fs.mkdirSync(folder, { recursive: true });
		fs.chmodSync(folder, mode);
	}
	const accounts = path.join(root, "accounts.json");
	if (fs.existsSync(accounts)) { fs.chownSync(accounts, 0, 0); fs.chmodSync(accounts, 0o600); }
}

/** What every account's process may see from the server's environment. */
const SHARED_ENV = new Set([
	"PATH", "NODE_ENV", "NEXT_TELEMETRY_DISABLED", "TZ", "LANG", "LC_ALL", "CHROME_PATH", "NODE_OPTIONS",
	"LH_ALLOWED_HOSTS", "LH_VAPID_PUBLIC_KEY", "LH_VAPID_PRIVATE_KEY", "LH_VAPID_SUBJECT",
]);
/** Local backup settings. Off-site storage keys and the backup passphrase stay
 *  with the owner: anyone holding them could read the owner's off-site copies. */
const SHARED_BACKUP_ENV = new Set(["LH_BACKUP", "LH_BACKUP_KEEP", "LH_BACKUP_MAX_MB", "LH_BACKUP_EVERY_HOURS"]);
/** Never passed to any account's process. */
const FRONT_DOOR_ONLY = new Set(["LH_PASSWORD_HASH", "LH_SESSION_SECRET", "LH_FRONT_DOOR_SECRET", "LH_ADMIN_USERNAME", "LH_MAX_ACCOUNTS", "LH_ACCOUNT_IDLE_MINUTES", "LH_ACCOUNT_STORAGE_MB", "LH_ACCOUNTS", "LH_ACCOUNTS_ROOT", "LH_SERVER_SCRIPT", "LH_ADMIN_PASSWORD_HASH", "LH_ACCOUNT_USERS", "PORT", "HOSTNAME"]);

export function accountsRoot(env: Env = process.env): string {
	return path.resolve(env.LH_ACCOUNTS_ROOT || "/data");
}

export interface AccountPaths { data: string; authFile: string; home: string }

export function accountPaths(account: ChildAccount, env: Env = process.env): AccountPaths {
	const root = accountsRoot(env);
	if (account.id === ADMIN_ID) {
		return {
			data: path.resolve(env.LH_DATA_DIR || path.join(root, "data")),
			authFile: path.resolve(env.LH_AUTH_FILE || path.join(root, "auth.json")),
			home: path.resolve(env.HOME || path.join(root, "home")),
		};
	}
	const folder = accountFolder(root, account.id);
	return { data: path.join(folder, "data"), authFile: path.join(folder, "auth.json"), home: path.join(folder, "home") };
}

export function childEnv(account: ChildAccount, port: number, secret: string, env: Env = process.env): Env {
	const admin = account.id === ADMIN_ID;
	const out: Env = {};
	for (const [name, value] of Object.entries(env)) {
		if (value === undefined || FRONT_DOOR_ONLY.has(name)) continue;
		if (admin || SHARED_ENV.has(name) || SHARED_BACKUP_ENV.has(name)) out[name] = value;
	}
	const paths = accountPaths(account, env);
	Object.assign(out, {
		LH_CLOUD: "1",
		LH_TRUST_PROXY: "1",
		LH_FRONT_DOOR_SECRET: secret,
		LH_ACCOUNT_NAME: account.username,
		LH_SHARE_DIR: path.join(accountsRoot(env), "shares"),
		LH_DATA_DIR: paths.data,
		LH_AUTH_FILE: paths.authFile,
		HOME: paths.home,
		PORT: String(port),
		HOSTNAME: "127.0.0.1",
	});
	if (!admin) {
		// A friend's copies go beside their own data folder and under their own off-site prefix.
		out.LH_BACKUP_PREFIX = `users/${account.id}/`;
		// A restore can't bring in more than the friend's storage limit.
		const limitMb = Number(env.LH_ACCOUNT_STORAGE_MB ?? 300);
		if (Number.isFinite(limitMb) && limitMb > 0) out.LH_RESTORE_MAX_MB = String(limitMb);
	}
	return out;
}

export function idleMinutes(env: Env = process.env): number {
	const value = Number(env.LH_ACCOUNT_IDLE_MINUTES ?? 20);
	return Number.isFinite(value) && value >= 0 ? value : 20;
}

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.unref();
		server.on("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			const port = typeof address === "object" && address ? address.port : 0;
			server.close(() => (port ? resolve(port) : reject(new Error("No free port."))));
		});
	});
}

function probe(port: number, pathname: string, headers: Record<string, string> = {}, timeoutMs = 5000): Promise<{ status: number; body: string }> {
	return new Promise((resolve, reject) => {
		const req = http.request({ host: "127.0.0.1", port, path: pathname, method: "GET", headers: { host: "localhost", ...headers }, timeout: timeoutMs }, (res) => {
			let body = "";
			res.setEncoding("utf-8");
			res.on("data", (chunk: string) => { if (body.length < 64 * 1024) body += chunk; });
			res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
		});
		req.on("timeout", () => req.destroy(new Error("timeout")));
		req.on("error", reject);
		req.end();
	});
}

function remindersOn(paths: AccountPaths): boolean {
	try {
		const parsed = JSON.parse(fs.readFileSync(path.join(paths.data, "reminders", "devices.json"), "utf-8")) as unknown;
		const list = Array.isArray(parsed) ? parsed : (parsed as { devices?: unknown[] } | null)?.devices;
		return Array.isArray(list) && list.length > 0;
	} catch { return false; }
}

/** Study groups move a course plan (up to 2 MB as JSON) or an exam between the front door and a process. */
const CALL_MAX_BYTES = 4 * 1024 * 1024;

export interface ChildHandle { port: number; secret: string }

type State = "stopped" | "starting" | "ready" | "stopping";

class AccountProcess {
	state: State = "stopped";
	port = 0;
	secret = "";
	proc: ChildProcess | null = null;
	ready: Promise<ChildHandle> | null = null;
	lastActive = Date.now();
	open = 0;
	failures = 0;
	wanted = false;

	constructor(public account: ChildAccount) {}
}

export interface ChildManagerOptions {
	env?: Env;
	/** server.js of the Next standalone build. */
	serverScript: string;
	startTimeoutMs?: number;
	log?: (line: string) => void;
}

export class ChildManager {
	private readonly processes = new Map<string, AccountProcess>();
	private readonly env: Env;
	private timer: NodeJS.Timeout | null = null;
	private closing = false;

	constructor(private readonly options: ChildManagerOptions) {
		this.env = options.env ?? process.env;
	}

	private log(line: string): void {
		(this.options.log ?? console.log)(`[front door] ${line}`);
	}

	private entry(account: ChildAccount): AccountProcess {
		let entry = this.processes.get(account.id);
		if (!entry) { entry = new AccountProcess(account); this.processes.set(account.id, entry); }
		entry.account = account;
		return entry;
	}

	running(id: string): boolean {
		const state = this.processes.get(id)?.state;
		return state === "ready" || state === "starting";
	}

	/** Starts the account's process if needed and resolves once it answers. */
	ensure(account: ChildAccount): Promise<ChildHandle> {
		if (this.closing) return Promise.reject(new Error("The server is shutting down."));
		const entry = this.entry(account);
		entry.lastActive = Date.now();
		entry.wanted = true;
		if ((entry.state === "ready" || entry.state === "starting") && entry.ready) return entry.ready;
		if (entry.state === "stopping" && entry.ready) return entry.ready.catch(() => this.ensure(account));
		entry.ready = this.start(entry);
		entry.ready.catch(() => { /* reported by the caller */ });
		return entry.ready;
	}

	private async start(entry: AccountProcess): Promise<ChildHandle> {
		entry.state = "starting";
		prepareFolders(entry.account, this.env);
		const ids = accountIds(entry.account, this.env);
		entry.port = await freePort();
		entry.secret = randomBytes(32).toString("base64url");
		const env = childEnv(entry.account, entry.port, entry.secret, this.env);
		const script = this.options.serverScript;
		const proc = spawn(process.execPath, [script], { cwd: path.dirname(script), env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], ...(ids ?? {}) });
		entry.proc = proc;
		const label = entry.account.username;
		const prefix = (stream: NodeJS.ReadableStream, write: (text: string) => void) => {
			let rest = "";
			stream.setEncoding("utf-8");
			stream.on("data", (chunk: string) => {
				const lines = (rest + chunk).split("\n");
				rest = lines.pop() ?? "";
				for (const line of lines) write(`[${label}] ${line}\n`);
			});
		};
		prefix(proc.stdout!, (text) => process.stdout.write(text));
		prefix(proc.stderr!, (text) => process.stderr.write(text));
		const exited = new Promise<never>((_, reject) => {
			proc.once("exit", (code, signal) => {
				const wasReady = entry.state === "ready";
				const intended = entry.state === "stopping" || this.closing;
				entry.state = "stopped";
				entry.proc = null;
				entry.ready = null;
				if (!intended) {
					this.log(`${label}'s process exited (${signal ?? code}).`);
					// A restore exits on purpose to restart; a crash comes back after a pause.
					if (wasReady) entry.failures = 0; else entry.failures++;
					if (entry.wanted || entry.account.id === ADMIN_ID) {
						const delay = Math.min(30_000, 1000 * 2 ** Math.min(entry.failures, 5));
						setTimeout(() => { if (!this.closing && entry.state === "stopped") this.ensure(entry.account).catch(() => {}); }, entry.failures ? delay : 200).unref();
					}
				}
				reject(new Error(`${label}'s process exited before it was ready.`));
			});
		});
		exited.catch(() => {});
		const deadline = Date.now() + (this.options.startTimeoutMs ?? 180_000);
		while (Date.now() < deadline) {
			if (entry.proc !== proc) throw new Error(`${label}'s process stopped while starting.`);
			const answered = await Promise.race([
				probe(entry.port, "/login", {}, 3000).then((r) => r.status > 0 && r.status < 500, () => false),
				exited,
			]);
			if (answered) {
				// Warm-up: the first page a fresh Next server renders can fail while its
				// modules finish loading, so the person's first page should not be it.
				await probe(entry.port, "/", { [FRONT_DOOR_HEADER]: entry.secret, [ACCOUNT_NAME_HEADER]: entry.account.username }, 60_000).catch(() => {});
				entry.state = "ready";
				entry.lastActive = Date.now();
				this.log(`${label}'s process is ready.`);
				return { port: entry.port, secret: entry.secret };
			}
			await new Promise((resolve) => setTimeout(resolve, 300));
		}
		this.stopEntry(entry);
		throw new Error(`${label}'s process did not start in time.`);
	}

	/** Marks a request or stream as open; call the returned function when it closes. */
	/**
	 * Asks an account's own process something on the front door's behalf
	 * (study groups: src/frontdoor/groups.ts). With start false, a paused
	 * process is left paused (null) and the call doesn't count as activity.
	 */
	async call(account: ChildAccount, pathname: string, body: unknown, options: { start?: boolean; timeoutMs?: number } = {}): Promise<{ status: number; body: unknown } | null> {
		if (!pathname.startsWith("/api/internal/")) throw new Error("Only internal routes.");
		let handle: ChildHandle;
		if (options.start === false) {
			const entry = this.processes.get(account.id);
			if (!entry || entry.state !== "ready" || !entry.ready) return null;
			handle = await entry.ready;
		} else {
			handle = await this.ensure(account);
		}
		const entry = this.processes.get(account.id)!;
		entry.open++;
		try {
			const text = JSON.stringify(body ?? {});
			return await new Promise((resolve, reject) => {
				const req = http.request({
					host: "127.0.0.1", port: handle.port, path: pathname, method: "POST", timeout: options.timeoutMs ?? 30_000,
					headers: { host: "localhost", "content-type": "application/json", "content-length": Buffer.byteLength(text), [FRONT_DOOR_HEADER]: handle.secret, [ACCOUNT_NAME_HEADER]: account.username },
				}, (res) => {
					const chunks: Buffer[] = [];
					let size = 0;
					res.on("data", (chunk: Buffer) => {
						size += chunk.length;
						if (size > CALL_MAX_BYTES) { req.destroy(new Error("The answer was too big.")); return; }
						chunks.push(chunk);
					});
					res.on("end", () => {
						let parsed: unknown = null;
						try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8")); } catch { parsed = null; }
						resolve({ status: res.statusCode ?? 0, body: parsed });
					});
					res.on("error", reject);
				});
				req.on("timeout", () => req.destroy(new Error("timeout")));
				req.on("error", reject);
				req.end(text);
			});
		} finally {
			entry.open = Math.max(0, entry.open - 1);
		}
	}

	hold(id: string): () => void {
		const entry = this.processes.get(id);
		if (!entry) return () => {};
		entry.open++;
		entry.lastActive = Date.now();
		let done = false;
		return () => {
			if (done) return;
			done = true;
			entry.open = Math.max(0, entry.open - 1);
			entry.lastActive = Date.now();
		};
	}

	private stopEntry(entry: AccountProcess): Promise<void> {
		const proc = entry.proc;
		entry.wanted = false;
		if (!proc) { entry.state = "stopped"; return Promise.resolve(); }
		entry.state = "stopping";
		return new Promise((resolve) => {
			const kill = setTimeout(() => proc.kill("SIGKILL"), 10_000);
			kill.unref();
			proc.once("exit", () => { clearTimeout(kill); resolve(); });
			proc.kill("SIGTERM");
		});
	}

	stop(id: string): Promise<void> {
		const entry = this.processes.get(id);
		if (!entry) return Promise.resolve();
		const done = this.stopEntry(entry);
		return done.then(() => { this.processes.delete(id); });
	}

	/** Is a lesson, job or extraction running in that process? Unknown counts as busy. */
	private async busy(entry: AccountProcess): Promise<boolean> {
		try {
			// The account's name too: the process treats a request without one as signed out (401).
			const result = await probe(entry.port, "/api/internal/busy", { [FRONT_DOOR_HEADER]: entry.secret, [ACCOUNT_NAME_HEADER]: entry.account.username });
			if (result.status !== 200) return true;
			return (JSON.parse(result.body) as { busy?: unknown }).busy !== false;
		} catch { return true; }
	}

	/** One pass of the idle check. Exposed for tests. */
	async sweep(now: number = Date.now()): Promise<string[]> {
		const minutes = idleMinutes(this.env);
		if (minutes === 0) return [];
		const stopped: string[] = [];
		for (const entry of this.processes.values()) {
			if (entry.account.id === ADMIN_ID || entry.state !== "ready" || entry.open > 0) continue;
			if (now - entry.lastActive < minutes * 60_000) continue;
			if (remindersOn(accountPaths(entry.account, this.env))) continue;
			if (await this.busy(entry)) continue;
			if (entry.open > 0 || entry.state !== "ready") continue;
			this.log(`Pausing ${entry.account.username}'s process after ${minutes} idle minutes.`);
			await this.stopEntry(entry);
			stopped.push(entry.account.id);
		}
		return stopped;
	}

	startIdleTimer(): void {
		if (this.timer) return;
		this.timer = setInterval(() => { this.sweep().catch((error) => this.log(`Idle check failed: ${String(error)}`)); }, 60_000);
		this.timer.unref();
	}

	async closeAll(): Promise<void> {
		this.closing = true;
		if (this.timer) clearInterval(this.timer);
		await Promise.all([...this.processes.values()].map((entry) => this.stopEntry(entry)));
	}
}
