/**
 * Storage limit per friend (docs/accounts.md): the volume is shared, so one
 * account must not fill it for everyone. Before each write the front door
 * measures the friend's folder and counts the request's bytes as they
 * stream: a write that would pass LH_ACCOUNT_STORAGE_MB is cut off. Over the
 * limit, only small writes (a chat message, a setting) and deletes go
 * through, so the person can still learn and make room; 20% over, only
 * deletes. The owner has no limit.
 */
import fs from "node:fs";
import path from "node:path";

type Env = Record<string, string | undefined>;
export const DEFAULT_STORAGE_MB = 300;
/** Writes this small still go through over the limit (up to the hard ceiling). */
export const SMALL_WRITE_BYTES = 16 * 1024;
export const HARD_CEILING = 1.2;
const MEASURE_EVERY_MS = 60_000;

export function storageLimitBytes(env: Env = process.env): number {
	const raw = env.LH_ACCOUNT_STORAGE_MB;
	const value = raw === undefined || raw === "" ? DEFAULT_STORAGE_MB : Number(raw);
	return Number.isFinite(value) && value > 0 ? value * 1024 * 1024 : 0;
}

/** Bytes under `folder`, not following links. */
export function folderBytes(folder: string): number {
	let total = 0;
	const stack = [folder];
	while (stack.length) {
		const current = stack.pop()!;
		let entries: fs.Dirent[];
		try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
		for (const entry of entries) {
			const full = path.join(current, entry.name);
			if (entry.isDirectory()) stack.push(full);
			else if (entry.isFile()) { try { total += fs.lstatSync(full).size; } catch { /* gone meanwhile */ } }
		}
	}
	return total;
}

export class StorageMeter {
	private readonly cache = new Map<string, { bytes: number; at: number }>();

	constructor(private readonly now: () => number = Date.now) {}

	used(folder: string): number {
		const cached = this.cache.get(folder);
		if (cached && this.now() - cached.at < MEASURE_EVERY_MS) return cached.bytes;
		const bytes = folderBytes(folder);
		this.cache.set(folder, { bytes, at: this.now() });
		return bytes;
	}

	/** After a large write, measure again next time. */
	forget(folder: string): void {
		this.cache.delete(folder);
	}
}
