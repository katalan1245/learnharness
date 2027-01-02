/**
 * Cloud-mode backup & restore (LH_CLOUD=1): the migration path from a desktop
 * install to the cloud server, and the owner's backup tool.
 *
 * Archive layout (also written by scripts/backup-local.mjs):
 *   learnharness-backup.json          { format: 1, createdAt, source }
 *   data/<…>                          the whole LH_DATA_DIR tree
 *   auth.json                         provider keys (LH_AUTH_FILE)
 *   <subscription>-credentials.json   when present beside auth.json
 *
 * Restore is refused unless the server is still fresh (no sessions, no graph),
 * so it can never overwrite real work. It extracts to a staging folder first,
 * then moves into place and restarts the server process, because the key
 * store, settings and plugins are loaded into memory at startup.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Unzip, UnzipInflate, Zip, ZipDeflate } from "fflate";
import { AUTH_FILE, LEDGER_FILES, PATHS } from "../../config.ts";
import { cloudMode, pluginInstallRefusal } from "./cloud-auth.ts";
import { apiRequestRefusal, CLOUD_SIGN_IN_REQUIRED } from "./desktop-access.ts";

export const BACKUP_MANIFEST = "learnharness-backup.json";
export const BACKUP_FORMAT = 1;
/** Credentials kept beside auth.json (same names as src/agent/tools/fs-shared.ts). */
export const CREDENTIAL_FILES = ["chatgpt-credentials.json", "github-copilot-credentials.json", "xai-credentials.json"] as const;
export const MAX_RESTORE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 8 * 1024 * 1024 * 1024;

/** With accounts, a friend's process gets LH_RESTORE_MAX_MB (their storage
 *  limit), so a restore can't fill the disk everyone shares. */
function restoreLimitBytes(fallback: number, env: Env = process.env): number {
	const mb = Number(env.LH_RESTORE_MAX_MB);
	return Number.isFinite(mb) && mb > 0 ? Math.min(fallback, mb * 1024 * 1024) : fallback;
}
const MAX_ENTRIES = 200_000;
/** Exit code that makes "restart on failure" policies bring the server back. */
export const RESTART_EXIT_CODE = 75;

type Env = Record<string, string | undefined>;

export interface BackupPaths {
	data: string;
	authFile: string;
}

const defaultPaths = (): BackupPaths => ({ data: PATHS.data, authFile: AUTH_FILE });

function json(body: object, status: number): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function refuse(request: Request, env: Env): Response | null {
	if (!cloudMode(env)) return json({ error: "Backups are only available on a cloud server." }, 404);
	const refusal = apiRequestRefusal(request, env);
	return refusal ? json({ error: refusal }, refusal === CLOUD_SIGN_IN_REQUIRED ? 401 : 403) : null;
}

// ─── Download ───────────────────────────────────────────────────────────────

/** Files to archive: [archive name, absolute path]. Symlinks and in-flight
 *  temporaries are skipped; nothing outside the data dir is followed. */
export function backupEntries(paths: BackupPaths = defaultPaths()): [string, string][] {
	const entries: [string, string][] = [];
	const walk = (directory: string, prefix: string) => {
		let children: fs.Dirent[];
		try { children = fs.readdirSync(/* turbopackIgnore: true */ directory, { withFileTypes: true }); } catch { return; }
		for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
			const full = path.join(/* turbopackIgnore: true */ directory, child.name);
			const name = `${prefix}/${child.name}`;
			if (child.isDirectory()) walk(full, name);
			else if (child.isFile() && !child.name.endsWith(".part") && !/\.tmp(-|$)/.test(child.name)) entries.push([name, full]);
		}
	};
	walk(paths.data, "data");
	for (const name of ["auth.json", ...CREDENTIAL_FILES]) {
		const full = name === "auth.json" ? paths.authFile : path.join(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ paths.authFile), name);
		try { if (fs.lstatSync(/* turbopackIgnore: true */ full).isFile()) entries.push([name, full]); } catch { /* absent */ }
	}
	return entries;
}

export function backupFileName(now = new Date()): string {
	return `learnharness-backup-${now.toISOString().slice(0, 10)}.zip`;
}

/** Streams the archive; each file is read in chunks, never whole. */
export function backupStream(paths: BackupPaths = defaultPaths(), source = "cloud"): ReadableStream<Uint8Array> {
	const entries = backupEntries(paths);
	let zip: Zip;
	return new ReadableStream<Uint8Array>({
		async start(controller) {
			zip = new Zip((error, chunk, final) => {
				if (error) { controller.error(error); return; }
				controller.enqueue(chunk);
				if (final) controller.close();
			});
			try {
				const manifest = new ZipDeflate(BACKUP_MANIFEST, { level: 6 });
				zip.add(manifest);
				manifest.push(new TextEncoder().encode(JSON.stringify({ format: BACKUP_FORMAT, createdAt: new Date().toISOString(), source }, null, "\t")), true);
				for (const [name, full] of entries) {
					const file = new ZipDeflate(name, { level: 6 });
					zip.add(file);
					try {
						for await (const chunk of fs.createReadStream(/* turbopackIgnore: true */ full, { highWaterMark: 256 * 1024 })) file.push(chunk as Uint8Array);
					} catch { /* vanished mid-backup: keep what was read */ }
					file.push(new Uint8Array(0), true);
				}
				zip.end();
			} catch (error) {
				controller.error(error);
			}
		},
		cancel() { zip?.terminate(); },
	});
}

export function handleBackupDownload(request: Request, env: Env = process.env, paths?: BackupPaths): Response {
	const refused = refuse(request, env);
	if (refused) return refused;
	return new Response(backupStream(paths), {
		headers: {
			"Content-Type": "application/zip",
			"Content-Disposition": `attachment; filename="${backupFileName()}"`,
			"Cache-Control": "no-store",
		},
	});
}

// ─── Restore ────────────────────────────────────────────────────────────────

/** Fresh server = no saved sessions and an empty graph. */
export function serverIsFresh(paths: BackupPaths = defaultPaths()): boolean {
	const chats = path.join(/* turbopackIgnore: true */ paths.data, "chats");
	try {
		if (fs.readdirSync(/* turbopackIgnore: true */ chats).some((name) => name.endsWith(".json"))) return false;
	} catch { /* no chats folder */ }
	const graph = path.join(/* turbopackIgnore: true */ paths.data, "graph");
	for (const ledger of Object.values(LEDGER_FILES)) {
		const file = path.join(/* turbopackIgnore: true */ graph, path.basename(/* turbopackIgnore: true */ ledger));
		try { if (fs.statSync(/* turbopackIgnore: true */ file).size > 0) return false; } catch { /* absent */ }
	}
	return true;
}

const TOP_LEVEL = new Set<string>([BACKUP_MANIFEST, "auth.json", ...CREDENTIAL_FILES]);

/** The archive path's place on disk, or null to refuse the whole archive. */
export function restoreTarget(name: string): { kind: "manifest" | "credential" | "data"; relative: string } | "directory" | null {
	if (!name || name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[A-Za-z]:/.test(name)) return null;
	if (name.endsWith("/")) return "directory";
	if (TOP_LEVEL.has(name)) return { kind: name === BACKUP_MANIFEST ? "manifest" : "credential", relative: name };
	if (!name.startsWith("data/")) return null;
	const parts = name.slice("data/".length).split("/");
	if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
	return { kind: "data", relative: parts.join("/") };
}

export class RestoreError extends Error {
	constructor(message: string, readonly status = 400) { super(message); }
}

async function receiveBody(request: Request, file: string, maxBytes: number): Promise<void> {
	if (!request.body) throw new RestoreError("Choose a backup file.");
	const out = fs.createWriteStream(/* turbopackIgnore: true */ file, { flags: "wx", mode: 0o600 });
	// A failure is reported through the awaited writes below; never as an uncaught event.
	out.on("error", () => {});
	const reader = request.body.getReader();
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > maxBytes) throw new RestoreError("This backup is too large to restore here.", 413);
			if (!out.write(value)) await new Promise<void>((resolve, reject) => { out.once("drain", resolve); out.once("error", reject); });
		}
		await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => error ? reject(error) : resolve()));
	} catch (error) {
		await reader.cancel().catch(() => {});
		out.destroy();
		// Let the stream finish opening/closing before its folder is removed.
		if (!out.closed) await new Promise<void>((resolve) => out.once("close", () => resolve()));
		throw error;
	}
}

/** Extracts into staging/{data,top}; validates every name before writing it. */
export async function extract(zipFile: string, staging: string): Promise<{ manifest: boolean; files: number }> {
	let manifest = false;
	let files = 0;
	let expanded = 0;
	let failure: Error | null = null;
	const unzip = new Unzip();
	unzip.register(UnzipInflate);
	unzip.onfile = (entry) => {
		if (failure) return;
		const target = restoreTarget(entry.name);
		if (target === "directory") return;
		if (!target) { failure = new RestoreError(`Not a LearnHarness backup (unexpected entry "${entry.name.slice(0, 80)}").`); return; }
		if (++files > MAX_ENTRIES) { failure = new RestoreError("This backup has too many files."); return; }
		if (target.kind === "manifest") manifest = true;
		const destination = target.kind === "data" ? path.join(/* turbopackIgnore: true */ staging, "data", target.relative) : path.join(/* turbopackIgnore: true */ staging, "top", target.relative);
		fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ destination), { recursive: true });
		const fd = fs.openSync(/* turbopackIgnore: true */ destination, "wx", 0o600);
		entry.ondata = (error, chunk, final) => {
			if (failure) return;
			if (error) { failure = new RestoreError("The backup file is damaged."); fs.closeSync(fd); return; }
			expanded += chunk.byteLength;
			if (expanded > restoreLimitBytes(MAX_EXPANDED_BYTES)) { failure = new RestoreError("This backup expands to more than the server allows."); fs.closeSync(fd); return; }
			fs.writeSync(fd, chunk);
			if (final) fs.closeSync(fd);
		};
		entry.start();
	};
	const input = fs.createReadStream(/* turbopackIgnore: true */ zipFile, { highWaterMark: 256 * 1024 });
	try {
		for await (const chunk of input) {
			unzip.push(chunk as Uint8Array);
			if (failure) break;
		}
		if (!failure) unzip.push(new Uint8Array(0), true);
	} catch {
		failure ??= new RestoreError("The backup file is damaged.");
	} finally {
		input.destroy();
	}
	if (failure) throw failure;
	return { manifest, files };
}

export function replace(from: string, to: string) {
	fs.rmSync(/* turbopackIgnore: true */ to, { recursive: true, force: true });
	fs.mkdirSync(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ to), { recursive: true });
	fs.renameSync(/* turbopackIgnore: true */ from, /* turbopackIgnore: true */ to);
}

export interface RestoreOptions {
	env?: Env;
	paths?: BackupPaths;
	maxBytes?: number;
	/** Called after a successful restore; defaults to exiting for a restart. */
	restart?: () => void;
}

export async function handleBackupRestore(request: Request, options: RestoreOptions = {}): Promise<Response> {
	const env = options.env ?? process.env;
	const paths = options.paths ?? defaultPaths();
	const refused = refuse(request, env);
	if (refused) { await request.body?.cancel().catch(() => {}); return refused; }
	if (request.method !== "PUT") return json({ error: "Use PUT." }, 405);
	if (!serverIsFresh(paths)) {
		await request.body?.cancel().catch(() => {});
		return json({ error: "This server already has sessions or a knowledge graph. Restore only works on a fresh server, so nothing is overwritten." }, 409);
	}
	const work = path.join(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ paths.data), `.lh-restore-${randomBytes(6).toString("hex")}`);
	fs.mkdirSync(/* turbopackIgnore: true */ work, { recursive: true, mode: 0o700 });
	try {
		const zipFile = path.join(/* turbopackIgnore: true */ work, "backup.zip");
		await receiveBody(request, zipFile, options.maxBytes ?? restoreLimitBytes(MAX_RESTORE_BYTES, env));
		const staging = path.join(/* turbopackIgnore: true */ work, "staging");
		const { manifest, files } = await extract(zipFile, staging);
		if (!manifest) throw new RestoreError("Not a LearnHarness backup (no learnharness-backup.json).");
		const info = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ staging, "top", BACKUP_MANIFEST), "utf8")) as { format?: unknown };
		if (info.format !== BACKUP_FORMAT) throw new RestoreError("This backup was made by a newer LearnHarness. Update the server first.");
		// Re-check right before moving: nothing may have been created meanwhile.
		if (!serverIsFresh(paths)) throw new RestoreError("Sessions were created while the backup uploaded. Nothing was restored.", 409);
		const stagedData = path.join(/* turbopackIgnore: true */ staging, "data");
		fs.mkdirSync(/* turbopackIgnore: true */ paths.data, { recursive: true });
		if (fs.existsSync(/* turbopackIgnore: true */ stagedData)) {
			// With accounts, only the admin may bring community plugins (code) onto the server.
			const skipPlugins = pluginInstallRefusal(request, env) !== null;
			for (const child of fs.readdirSync(/* turbopackIgnore: true */ stagedData)) if (!(skipPlugins && child === "plugins")) replace(path.join(/* turbopackIgnore: true */ stagedData, child), path.join(/* turbopackIgnore: true */ paths.data, child));
		}
		for (const name of ["auth.json", ...CREDENTIAL_FILES]) {
			const staged = path.join(/* turbopackIgnore: true */ staging, "top", name);
			if (!fs.existsSync(/* turbopackIgnore: true */ staged)) continue;
			replace(staged, name === "auth.json" ? paths.authFile : path.join(/* turbopackIgnore: true */ path.dirname(/* turbopackIgnore: true */ paths.authFile), name));
		}
		const restart = options.restart ?? (() => setTimeout(() => process.exit(RESTART_EXIT_CODE), 500).unref());
		restart();
		return json({ ok: true, files: files - 1, restarting: true }, 200);
	} catch (error) {
		if (error instanceof RestoreError) return json({ error: error.message }, error.status);
		console.error("[backup] restore failed:", error);
		return json({ error: "Restore failed. Nothing was changed unless the server says otherwise in its log." }, 500);
	} finally {
		fs.rmSync(/* turbopackIgnore: true */ work, { recursive: true, force: true });
	}
}
