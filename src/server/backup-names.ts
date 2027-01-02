/**
 * Names of backup copies (docs/backups.md), shared by each account's server
 * (backup-schedule.ts) and the accounts front door, which sends every
 * account's newest copy off-site (src/frontdoor/offsite.ts). Node built-ins only.
 */
import fs from "node:fs";
import path from "node:path";

export type CopyKind = "daily" | "manual" | "before-restore";
const NAME = /^learnharness-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z)-(daily|manual|before-restore)\.zip$/;

export function copyName(now: Date, kind: CopyKind): string {
	return `learnharness-${now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-")}-${kind}.zip`;
}

export interface BackupCopy { name: string; kind: CopyKind; createdAt: string; size: number }

export function parseCopyName(name: string): { kind: CopyKind; createdAt: string } | null {
	const match = NAME.exec(name);
	if (!match) return null;
	const [day, time = ""] = match[1]!.split("T");
	return { kind: match[2] as CopyKind, createdAt: `${day}T${time.replace(/-/g, ":")}` };
}

/** Copies in `dir`, newest first. */
export function listCopies(dir: string): BackupCopy[] {
	let names: string[];
	try { names = fs.readdirSync(/* turbopackIgnore: true */ dir); } catch { return []; }
	const copies: BackupCopy[] = [];
	for (const name of names) {
		const parsed = parseCopyName(name);
		if (!parsed) continue;
		try { copies.push({ name, ...parsed, size: fs.statSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, name)).size }); } catch { /* vanished */ }
	}
	return copies.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
}

/** What the front door writes about an account's off-site copies, for its
 *  Settings → Data to show. The file is LH_BACKUP_OFFSITE_REPORT, in a folder
 *  only root writes, readable by that account alone. */
export interface OffsiteReport {
	state: "set-up" | "misconfigured" | "not-set-up";
	error?: string;
	host?: string;
	bucket?: string;
	keep?: number;
	lastAt?: string;
	lastName?: string;
	lastError?: string;
}
