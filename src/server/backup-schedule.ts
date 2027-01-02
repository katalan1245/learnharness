/**
 * Daily backups on the cloud server (docs/backups.md).
 *
 * Once a day the server writes the same zip as Settings → Data → Download
 * backup (src/server/backup.ts) into a "backups" folder beside its data
 * folder, keeps the newest few, and, when off-site storage is set up,
 * uploads an encrypted copy (src/server/backup-offsite.ts).
 *
 * With accounts, every account's server process backs up only its own data:
 *   /data/data            → /data/backups
 *   /data/users/<id>/data → /data/users/<id>/backups
 *
 * Settings (server environment):
 *   LH_BACKUP=off            no automatic backups (Back up now still works)
 *   LH_BACKUP_EVERY_HOURS    default 24
 *   LH_BACKUP_KEEP           copies kept on the server, default 3
 *   LH_BACKUP_MAX_MB         total size kept on the server, default 60
 *   LH_BACKUP_OFFSITE_KEEP   copies kept off-site, default 14
 *   LH_BACKUP_DIR            another folder for the copies (not inside the data folder)
 *
 * Restoring a copy replaces everything with it, after first saving a
 * "before-restore" copy of the current state, so a restore can be undone by
 * restoring that one.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { crc32 } from "node:zlib";
import { Unzip, UnzipInflate } from "fflate";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { AUTH_FILE, PATHS } from "../../config.ts";
import {
	BACKUP_FORMAT,
	BACKUP_MANIFEST,
	CREDENTIAL_FILES,
	RESTART_EXIT_CODE,
	RestoreError,
	backupStream,
	extract,
	replace,
	type BackupPaths,
} from "./backup.ts";
import { encryptFile, ENCRYPTED_SUFFIX } from "./backup-crypto.ts";
import { copyName, listCopies, parseCopyName, type BackupCopy, type CopyKind, type OffsiteReport } from "./backup-names.ts";

export { copyName, listCopies, parseCopyName, type BackupCopy, type CopyKind };
import { offsiteConfig, pruneOffsite, uploadOffsite } from "./backup-offsite.ts";
import { cloudMode } from "./cloud-auth.ts";
import { apiRequestRefusal, CLOUD_SIGN_IN_REQUIRED } from "./desktop-access.ts";

type Env = Record<string, string | undefined>;

const STATUS_FILE = "status.json";
const TICK_MS = 10 * 60_000;
const FIRST_TICK_MS = 2 * 60_000;
const RETRY_AFTER_MS = 60 * 60_000;
/** Room left on the volume after a backup, beyond the backup itself. */
const SPARE_BYTES = 20 * 1024 * 1024;

const defaultPaths = (): BackupPaths => ({ data: PATHS.data, authFile: AUTH_FILE });

export interface BackupSettings {
	auto: boolean;
	everyHours: number;
	keep: number;
	maxBytes: number;
	offsiteKeep: number;
}

function positive(value: string | undefined, fallback: number, max: number): number {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
}

export function backupSettings(env: Env = process.env): BackupSettings {
	return {
		auto: !/^(off|0|false|no)$/i.test(env.LH_BACKUP?.trim() ?? ""),
		everyHours: positive(env.LH_BACKUP_EVERY_HOURS, 24, 24 * 30),
		keep: Math.floor(positive(env.LH_BACKUP_KEEP, 3, 365)),
		maxBytes: positive(env.LH_BACKUP_MAX_MB, 60, 1024 * 1024) * 1024 * 1024,
		offsiteKeep: Math.floor(positive(env.LH_BACKUP_OFFSITE_KEEP, 14, 365)),
	};
}

/** The folder for the copies: LH_BACKUP_DIR, or "backups" beside the data folder. */
export function backupDir(paths: BackupPaths = defaultPaths(), env: Env = process.env): string {
	const data = path.resolve(/* turbopackIgnore: true */ paths.data);
	const chosen = env.LH_BACKUP_DIR?.trim() ? path.resolve(/* turbopackIgnore: true */ env.LH_BACKUP_DIR.trim()) : path.join(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ data), "backups");
	if (chosen === data || chosen.startsWith(data + path.sep)) throw new Error("LH_BACKUP_DIR may not be inside the data folder.");
	return chosen;
}

/** Removes the oldest copies beyond `keep` or `maxBytes`; the newest always stays. */
export function pruneCopies(dir: string, settings: Pick<BackupSettings, "keep" | "maxBytes">): string[] {
	const removed: string[] = [];
	let total = 0;
	listCopies(dir).forEach((copy, index) => {
		total += copy.size;
		if (index === 0) return;
		if (index >= settings.keep || total > settings.maxBytes) {
			fs.rmSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, copy.name), { force: true });
			removed.push(copy.name);
		}
	});
	return removed;
}

// ─── Status ─────────────────────────────────────────────────────────────────

export interface BackupStatus {
	lastAttemptAt?: string;
	lastSuccessAt?: string;
	lastError?: string;
	/** The last copy, read back in full after it was written. */
	lastCheck?: { name: string } & CopyCheck;
	offsite?: { lastAt?: string; lastKey?: string; lastError?: string };
}

export function readStatus(dir: string): BackupStatus {
	try { return JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, STATUS_FILE), "utf8")) as BackupStatus; } catch { return {}; }
}

function writeStatus(dir: string, status: BackupStatus) {
	const file = path.join(/* turbopackIgnore: true */ dir, STATUS_FILE);
	const temp = `${file}.tmp-${randomBytes(4).toString("hex")}`;
	fs.writeFileSync(/* turbopackIgnore: true */ temp, JSON.stringify(status, null, "\t"), { mode: 0o600 });
	fs.renameSync(/* turbopackIgnore: true */ temp, /* turbopackIgnore: true */ file);
}

// ─── Checking a copy ────────────────────────────────────────────────────────

/** Name → CRC-32 from the zip's central directory (fflate writes no ZIP64). */
function centralDirectory(file: string): Map<string, number> {
	const size = fs.statSync(/* turbopackIgnore: true */ file).size;
	const fd = fs.openSync(/* turbopackIgnore: true */ file, "r");
	try {
		const tailLength = Math.min(size, 22 + 0xffff);
		const tail = Buffer.alloc(tailLength);
		fs.readSync(fd, tail, 0, tailLength, size - tailLength);
		const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
		if (eocd < 0) throw new Error("no end of central directory");
		const count = tail.readUInt16LE(eocd + 10);
		const length = tail.readUInt32LE(eocd + 12);
		const offset = tail.readUInt32LE(eocd + 16);
		const directory = Buffer.alloc(length);
		fs.readSync(fd, directory, 0, length, offset);
		const entries = new Map<string, number>();
		let at = 0;
		for (let i = 0; i < count; i++) {
			if (directory.readUInt32LE(at) !== 0x02014b50) throw new Error("damaged central directory");
			const nameLength = directory.readUInt16LE(at + 28);
			const extra = directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
			entries.set(directory.toString("utf8", at + 46, at + 46 + nameLength), directory.readUInt32LE(at + 16));
			at += 46 + nameLength + extra;
		}
		return entries;
	} finally {
		fs.closeSync(fd);
	}
}

export interface CopyCheck { files: number; sessions: number; bytes: number }

/** Reads the whole copy back: every file must unpack and match its checksum,
 *  and the manifest must be there. Throws when anything is wrong. */
export async function checkCopy(file: string): Promise<CopyCheck> {
	let expected: Map<string, number>;
	try { expected = centralDirectory(file); } catch (error) { throw new Error(`The backup file is damaged (${error instanceof Error ? error.message : error}).`); }
	if (!expected.has(BACKUP_MANIFEST)) throw new Error("The backup has no manifest.");
	let checked = 0, bytes = 0, failure: Error | null = null;
	const unzip = new Unzip();
	unzip.register(UnzipInflate);
	unzip.onfile = (entry) => {
		let crc = 0;
		entry.ondata = (error, chunk, final) => {
			if (failure) return;
			if (error) { failure = new Error(`"${entry.name}" does not unpack.`); return; }
			crc = crc32(chunk, crc);
			bytes += chunk.byteLength;
			if (!final) return;
			if (expected.get(entry.name) !== crc >>> 0) failure = new Error(`"${entry.name}" does not match its checksum.`);
			else checked++;
		};
		entry.start();
	};
	for await (const chunk of fs.createReadStream(/* turbopackIgnore: true */ file, { highWaterMark: 256 * 1024 })) {
		unzip.push(chunk as Uint8Array);
		if (failure) break;
	}
	if (!failure) unzip.push(new Uint8Array(0), true);
	if (failure) throw failure;
	if (checked !== expected.size) throw new Error(`Only ${checked} of ${expected.size} files could be read back.`);
	const sessions = [...expected.keys()].filter((name) => /^data\/chats\/[^/]+\.json$/.test(name)).length;
	return { files: checked - 1, sessions, bytes };
}

// ─── Making a copy ──────────────────────────────────────────────────────────

export interface RunOptions {
	paths?: BackupPaths;
	env?: Env;
	kind?: CopyKind;
	now?: Date;
	/** Upload off-site when it is set up (default true). */
	offsite?: boolean;
	upload?: typeof uploadOffsite;
	pruneRemote?: typeof pruneOffsite;
}

/** "queued": with accounts, the front door sends it off-site within a few minutes. */
export interface RunResult { copy: BackupCopy; check: CopyCheck; offsite: "uploaded" | "failed" | "not-set-up" | "queued"; offsiteError?: string; removed: string[] }

/** With accounts, the front door sends every account's copies off-site
 *  (src/frontdoor/offsite.ts), so no account's process holds the storage keys
 *  or the passphrase. It reports back in the file LH_BACKUP_OFFSITE_REPORT. */
export function offsiteByFrontDoor(env: Env = process.env): boolean {
	return env.LH_BACKUP_OFFSITE === "front-door";
}

export function readOffsiteReport(env: Env = process.env): OffsiteReport | null {
	const file = env.LH_BACKUP_OFFSITE_REPORT?.trim();
	if (!file) return null;
	try {
		const report = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, "utf8")) as OffsiteReport;
		return report && typeof report === "object" && typeof report.state === "string" ? report : null;
	} catch { return null; }
}

let running: Promise<RunResult> | null = null;

function freeBytes(dir: string): number | null {
	try { const s = fs.statfsSync(/* turbopackIgnore: true */ dir); return s.bavail * s.bsize; } catch { return null; }
}

async function makeCopy(options: RunOptions): Promise<RunResult> {
	const paths = options.paths ?? defaultPaths();
	const env = options.env ?? process.env;
	const kind = options.kind ?? "daily";
	const now = options.now ?? new Date();
	const settings = backupSettings(env);
	const dir = backupDir(paths, env);
	fs.mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true, mode: 0o700 });
	const status = readStatus(dir);
	status.lastAttemptAt = now.toISOString();
	try {
		const newest = listCopies(dir)[0];
		const free = freeBytes(dir);
		if (newest && free !== null && free < newest.size * 2 + SPARE_BYTES) {
			throw new Error(`Not enough room on the server's disk (${Math.round(free / 1048576)} MB free).`);
		}
		const name = copyName(now, kind);
		const file = path.join(/* turbopackIgnore: true */ dir, name);
		const partial = `${file}.part`;
		let check: CopyCheck;
		try {
			await pipeline(Readable.fromWeb(backupStream(paths, `cloud-${kind}`) as import("node:stream/web").ReadableStream), fs.createWriteStream(/* turbopackIgnore: true */ partial, { mode: 0o600 }));
			check = await checkCopy(partial);
			fs.renameSync(/* turbopackIgnore: true */ partial, /* turbopackIgnore: true */ file);
		} finally {
			fs.rmSync(/* turbopackIgnore: true */ partial, { force: true });
		}
		const copy: BackupCopy = { name, kind, createdAt: parseCopyName(name)!.createdAt, size: fs.statSync(/* turbopackIgnore: true */ file).size };
		status.lastSuccessAt = now.toISOString();
		status.lastCheck = { name, ...check };
		delete status.lastError;

		let offsite: RunResult["offsite"] = offsiteByFrontDoor(env) && readOffsiteReport(env)?.state === "set-up" && kind !== "before-restore" ? "queued" : "not-set-up";
		let offsiteError: string | undefined;
		const config = offsiteByFrontDoor(env) ? null : offsiteConfig(env);
		if (options.offsite !== false && config) {
			status.offsite ??= {};
			status.offsite.lastAt = now.toISOString();
			try {
				if (typeof config === "string") throw new Error(config);
				const encrypted = `${file}${ENCRYPTED_SUFFIX}.part`;
				try {
					await encryptFile(file, encrypted, config.passphrase);
					status.offsite.lastKey = await (options.upload ?? uploadOffsite)(config, encrypted, `${name}${ENCRYPTED_SUFFIX}`);
				} finally {
					fs.rmSync(/* turbopackIgnore: true */ encrypted, { force: true });
				}
				delete status.offsite.lastError;
				offsite = "uploaded";
				try {
					await (options.pruneRemote ?? pruneOffsite)(config, settings.offsiteKeep);
				} catch (error) {
					// The new copy is safe; old ones are retried next time.
					console.warn(`[backup] removing old off-site copies failed: ${error instanceof Error ? error.message : error}`);
				}
			} catch (error) {
				offsiteError = error instanceof Error ? error.message : String(error);
				status.offsite.lastError = offsiteError;
				offsite = "failed";
				console.warn(`[backup] off-site upload failed: ${offsiteError}`);
			}
		}
		const removed = pruneCopies(dir, settings);
		return { copy, check, offsite, offsiteError, removed };
	} catch (error) {
		status.lastError = error instanceof Error ? error.message : String(error);
		throw error;
	} finally {
		writeStatus(dir, status);
	}
}

export function describeRun(result: RunResult): string {
	return `[backup] saved ${result.copy.name} (${(result.copy.size / 1048576).toFixed(1)} MB; read back ${result.check.files} files, ${result.check.sessions} sessions), off-site: ${result.offsite}`;
}

/** Makes one copy now; a second call while one runs waits for the first. */
export function runBackup(options: RunOptions = {}): Promise<RunResult> {
	if (running) return running;
	running = makeCopy(options).finally(() => { running = null; });
	return running;
}

/** Whether a scheduled copy is due: after `everyHours` since the last
 *  success, or an hour after a failed attempt. */
export function backupDue(status: BackupStatus, settings: BackupSettings, now: number): boolean {
	const success = status.lastSuccessAt ? Date.parse(status.lastSuccessAt) : 0;
	const attempt = status.lastAttemptAt ? Date.parse(status.lastAttemptAt) : 0;
	if (now - success < settings.everyHours * 3_600_000) return false;
	if (attempt > success && now - attempt < RETRY_AFTER_MS) return false;
	return true;
}

type SchedulerGlobal = typeof globalThis & { __lhBackupScheduler?: ReturnType<typeof setTimeout> };

export function startBackupScheduler(env: Env = process.env): void {
	const g = globalThis as SchedulerGlobal;
	if (g.__lhBackupScheduler || !cloudMode(env) || !backupSettings(env).auto) return;
	const tick = () => {
		g.__lhBackupScheduler = setTimeout(tick, TICK_MS);
		g.__lhBackupScheduler.unref?.();
		try {
			const settings = backupSettings(env);
			if (!backupDue(readStatus(backupDir()), settings, Date.now())) return;
		} catch (error) {
			console.warn("[backup] scheduler:", error instanceof Error ? error.message : error);
			return;
		}
		runBackup({ kind: "daily" })
			.then((result) => console.log(describeRun(result)))
			.catch((error) => console.warn("[backup] daily backup failed:", error instanceof Error ? error.message : error));
	};
	g.__lhBackupScheduler = setTimeout(tick, FIRST_TICK_MS);
	g.__lhBackupScheduler.unref?.();
}

// ─── Restoring a copy over the current data ─────────────────────────────────

export interface RestoreCopyOptions {
	paths?: BackupPaths;
	env?: Env;
	restart?: () => void;
	now?: Date;
}

/** Replaces the data folder and keys with a copy's contents, after saving a
 *  before-restore copy. Returns the safety copy's name. */
export async function restoreCopy(name: string, options: RestoreCopyOptions = {}): Promise<{ safetyCopy: string; files: number }> {
	const paths = options.paths ?? defaultPaths();
	const env = options.env ?? process.env;
	const dir = backupDir(paths, env);
	if (!parseCopyName(name) || !listCopies(dir).some((copy) => copy.name === name)) throw new RestoreError("That backup is not on the server.", 404);
	const work = path.join(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ path.resolve(/* turbopackIgnore: true */ paths.data)), `.lh-restore-${randomBytes(6).toString("hex")}`);
	fs.mkdirSync(/* turbopackIgnore: true */ work, { recursive: true, mode: 0o700 });
	try {
		const staging = path.join(/* turbopackIgnore: true */ work, "staging");
		const { manifest, files } = await extract(path.join(/* turbopackIgnore: true */ dir, name), staging);
		if (!manifest) throw new RestoreError("Not a LearnHarness backup (no learnharness-backup.json).");
		const info = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ staging, "top", BACKUP_MANIFEST), "utf8")) as { format?: unknown };
		if (info.format !== BACKUP_FORMAT) throw new RestoreError("This backup was made by a newer LearnHarness. Update the server first.");
		// Only once the chosen copy is known to be good: save what is there now.
		const safety = await runBackup({ paths, env, kind: "before-restore", offsite: false, now: options.now });
		const stagedData = path.join(/* turbopackIgnore: true */ staging, "data");
		if (!fs.existsSync(/* turbopackIgnore: true */ stagedData)) fs.mkdirSync(/* turbopackIgnore: true */ stagedData, { recursive: true });
		const previous = path.join(/* turbopackIgnore: true */ work, "previous-data");
		const hadData = fs.existsSync(/* turbopackIgnore: true */ paths.data);
		if (hadData) fs.renameSync(/* turbopackIgnore: true */ paths.data, /* turbopackIgnore: true */ previous);
		try {
			fs.renameSync(/* turbopackIgnore: true */ stagedData, /* turbopackIgnore: true */ paths.data);
		} catch (error) {
			if (hadData) fs.renameSync(/* turbopackIgnore: true */ previous, /* turbopackIgnore: true */ paths.data);
			throw error;
		}
		for (const credential of ["auth.json", ...CREDENTIAL_FILES]) {
			const staged = path.join(/* turbopackIgnore: true */ staging, "top", credential);
			if (!fs.existsSync(/* turbopackIgnore: true */ staged)) continue;
			replace(staged, credential === "auth.json" ? paths.authFile : path.join(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ paths.authFile), credential));
		}
		(options.restart ?? (() => setTimeout(() => process.exit(RESTART_EXIT_CODE), 500).unref()))();
		return { safetyCopy: safety.copy.name, files: files - 1 };
	} finally {
		fs.rmSync(/* turbopackIgnore: true */ work, { recursive: true, force: true });
	}
}

// ─── HTTP ───────────────────────────────────────────────────────────────────

function json(body: object, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function refuse(request: Request, env: Env): Response | null {
	if (!cloudMode(env)) return json({ error: "Backups are only available on a cloud server." }, 404);
	const refusal = apiRequestRefusal(request, env);
	return refusal ? json({ error: refusal }, refusal === CLOUD_SIGN_IN_REQUIRED ? 401 : 403) : null;
}

export interface HandlerOptions { env?: Env; paths?: BackupPaths; restart?: () => void; upload?: typeof uploadOffsite }

function overview(paths: BackupPaths, env: Env) {
	const dir = backupDir(paths, env);
	const settings = backupSettings(env);
	const copies = listCopies(dir);
	const status = readStatus(dir);
	if (offsiteByFrontDoor(env)) {
		const report = readOffsiteReport(env);
		const newest = copies.find((copy) => copy.kind !== "before-restore");
		return {
			auto: settings.auto,
			everyHours: settings.everyHours,
			keep: settings.keep,
			offsiteKeep: report?.keep ?? settings.offsiteKeep,
			copies,
			status: { ...status, offsite: report?.lastAt || report?.lastError ? { lastAt: report.lastAt, lastError: report.lastError } : undefined },
			offsite: !report || report.state === "not-set-up" ? { state: "not-set-up" } : report.state === "misconfigured" ? { state: "misconfigured", error: report.error ?? "Off-site backup is not set up right." } : { state: "set-up", host: report.host ?? "", bucket: report.bucket ?? "" },
			// The newest copy is still waiting for the front door's next pass.
			offsitePending: report?.state === "set-up" && !!newest && newest.name !== report.lastName && !report.lastError,
		};
	}
	const config = offsiteConfig(env);
	return {
		auto: settings.auto,
		everyHours: settings.everyHours,
		keep: settings.keep,
		offsiteKeep: settings.offsiteKeep,
		copies,
		status,
		offsite: config === null ? { state: "not-set-up" } : typeof config === "string" ? { state: "misconfigured", error: config } : { state: "set-up", host: config.endpoint.host, bucket: config.bucket },
		offsitePending: false,
	};
}

/** GET: the copies and the last run. POST: back up now. */
export async function handleBackupCopies(request: Request, options: HandlerOptions = {}): Promise<Response> {
	const env = options.env ?? process.env;
	const paths = options.paths ?? defaultPaths();
	const refused = refuse(request, env);
	if (refused) return refused;
	try {
		if (request.method === "GET") return json(overview(paths, env));
		if (request.method !== "POST") return json({ error: "Use GET or POST." }, 405);
		const result = await runBackup({ paths, env, kind: "manual", upload: options.upload });
		return json({ ...overview(paths, env), ok: true, copy: result.copy, upload: result.offsite, uploadError: result.offsiteError });
	} catch (error) {
		console.error("[backup] backup failed:", error);
		return json({ error: `Backup failed: ${error instanceof Error ? error.message : "unknown error"}` }, 500);
	}
}

/** GET: download one copy. */
export function handleBackupCopyDownload(request: Request, name: string, options: HandlerOptions = {}): Response {
	const env = options.env ?? process.env;
	const paths = options.paths ?? defaultPaths();
	const refused = refuse(request, env);
	if (refused) return refused;
	const dir = backupDir(paths, env);
	if (!parseCopyName(name) || !listCopies(dir).some((copy) => copy.name === name)) return json({ error: "That backup is not on the server." }, 404);
	const stream = Readable.toWeb(fs.createReadStream(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, name))) as ReadableStream<Uint8Array>;
	return new Response(stream, {
		headers: {
			"Content-Type": "application/zip",
			"Content-Disposition": `attachment; filename="${name}"`,
			"Cache-Control": "no-store",
		},
	});
}

/** POST: replace everything with this copy (a before-restore copy is saved first). */
export async function handleBackupCopyRestore(request: Request, name: string, options: HandlerOptions = {}): Promise<Response> {
	const env = options.env ?? process.env;
	const refused = refuse(request, env);
	if (refused) return refused;
	if (request.method !== "POST") return json({ error: "Use POST." }, 405);
	try {
		const result = await restoreCopy(name, { paths: options.paths, env, restart: options.restart });
		return json({ ok: true, restarting: true, ...result });
	} catch (error) {
		if (error instanceof RestoreError) return json({ error: error.message }, error.status);
		console.error("[backup] restore failed:", error);
		return json({ error: "Restore failed. Check the server log; a before-restore copy may have been saved." }, 500);
	}
}

/** A copy made this recently needs no second one when the account pauses. */
const PAUSE_COPY_AFTER_MS = 6 * 3_600_000;

/** POST /api/internal/backup: the front door asks before it pauses an idle
 *  account's process, so the day's work is in a copy even when the person
 *  leaves before the daily one. Skipped when a copy is less than 6 hours old. */
export async function handlePauseBackup(request: Request, options: HandlerOptions = {}): Promise<Response> {
	const env = options.env ?? process.env;
	const paths = options.paths ?? defaultPaths();
	const refused = refuse(request, env);
	if (refused) return refused;
	if (request.method !== "POST") return json({ error: "Use POST." }, 405);
	if (!backupSettings(env).auto) return json({ ok: true, skipped: "automatic backups are off" });
	const last = readStatus(backupDir(paths, env)).lastSuccessAt;
	if (last && Date.now() - Date.parse(last) < PAUSE_COPY_AFTER_MS) return json({ ok: true, skipped: "recent copy" });
	try {
		const result = await runBackup({ paths, env, kind: "daily", upload: options.upload });
		console.log(describeRun(result));
		return json({ ok: true, copy: result.copy.name });
	} catch (error) {
		console.warn("[backup] backup before pausing failed:", error instanceof Error ? error.message : error);
		return json({ error: "Backup failed." }, 500);
	}
}
