"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsRow } from "./controls.tsx";

/** Cloud mode only: the server's daily backup copies (src/server/backup-schedule.ts).
 *  Back up now, download a copy, or put one back. */

export interface BackupCopyView { name: string; kind: "daily" | "manual" | "before-restore"; createdAt: string; size: number }
export interface BackupOverview {
	auto: boolean;
	everyHours: number;
	keep: number;
	offsiteKeep: number;
	copies: BackupCopyView[];
	status: { lastAttemptAt?: string; lastSuccessAt?: string; lastError?: string; offsite?: { lastAt?: string; lastError?: string } };
	offsite: { state: "not-set-up" } | { state: "misconfigured"; error: string } | { state: "set-up"; host: string; bucket: string };
	/** With accounts: the newest copy waits for the server's next off-site pass (a few minutes). */
	offsitePending?: boolean;
}

const KIND_LABEL: Record<BackupCopyView["kind"], string> = { daily: "Daily", manual: "Manual", "before-restore": "Before restore" };

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export function formatWhen(iso: string, now = new Date()): string {
	const date = new Date(iso);
	const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
	if (sameDay(date, now)) return `Today ${time}`;
	if (sameDay(date, new Date(now.getTime() - 86_400_000))) return `Yesterday ${time}`;
	return `${date.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

export const formatSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`;

/** One line on the off-site copy, in plain words. */
export function offsiteLine(view: BackupOverview): { text: string; error: boolean } {
	if (view.offsite.state === "not-set-up") return { text: "Copies stay on this server only. Off-site storage is not set up (see docs/backups.md).", error: false };
	if (view.offsite.state === "misconfigured") return { text: view.offsite.error, error: true };
	const last = view.status.offsite;
	if (last?.lastError) return { text: `Off-site upload failed: ${last.lastError}`, error: true };
	if (view.offsitePending) return { text: `The newest copy goes to ${view.offsite.bucket}, encrypted, within a few minutes.${last?.lastAt ? ` The last one went ${lowerFirst(formatWhen(last.lastAt))}.` : ""}`, error: false };
	if (last?.lastAt) return { text: `Encrypted copy sent to ${view.offsite.bucket} ${lowerFirst(formatWhen(last.lastAt))}. The newest ${view.offsiteKeep} are kept there.`, error: false };
	return { text: `Off-site storage is set up (${view.offsite.bucket}). The next backup is sent there, encrypted.`, error: false };
}

type Busy = { kind: "none" } | { kind: "backing-up" } | { kind: "restoring"; name: string } | { kind: "restarting" };

export function DailyBackups({ onRestarted }: { onRestarted: () => void }) {
	const [view, setView] = useState<BackupOverview | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<Busy>({ kind: "none" });
	const [confirming, setConfirming] = useState<string | null>(null);

	const load = useCallback(async () => {
		try {
			const response = await fetch("/api/backup/copies", { cache: "no-store" });
			const body = await response.json() as BackupOverview & { error?: string };
			if (!response.ok) { setError(body.error ?? `Could not load backups (${response.status}).`); return; }
			setView(body);
		} catch {
			setError("Could not reach the server.");
		}
	}, []);
	useEffect(() => { void load(); }, [load]);

	async function backUpNow() {
		setBusy({ kind: "backing-up" });
		setError(null);
		try {
			const response = await fetch("/api/backup/copies", { method: "POST" });
			const body = await response.json() as BackupOverview & { error?: string };
			if (!response.ok) setError(body.error ?? `Backup failed (${response.status}).`);
			else setView(body);
		} catch {
			setError("Could not reach the server.");
		} finally {
			setBusy({ kind: "none" });
		}
	}

	async function restore(name: string) {
		setConfirming(null);
		setBusy({ kind: "restoring", name });
		setError(null);
		try {
			const response = await fetch(`/api/backup/copies/${encodeURIComponent(name)}/restore`, { method: "POST" });
			const body = await response.json() as { ok?: boolean; error?: string };
			if (!response.ok || !body.ok) { setError(body.error ?? `Restore failed (${response.status}).`); setBusy({ kind: "none" }); return; }
			setBusy({ kind: "restarting" });
			onRestarted();
		} catch {
			setError("Could not reach the server.");
			setBusy({ kind: "none" });
		}
	}

	const working = busy.kind !== "none";
	const last = view?.status.lastSuccessAt;
	const hint = !view ? "Loading…"
		: view.status.lastError && (!last || (view.status.lastAttemptAt ?? "") > last) ? `Last backup failed: ${view.status.lastError}`
		: last ? `Last backup ${lowerFirst(formatWhen(last))}. ${view.auto ? (view.everyHours === 24 ? "One is made every day" : `One is made every ${view.everyHours} hours`) : "Automatic backups are off"}; the newest ${view.keep} are kept here.`
		: view.auto ? "The first automatic backup runs a few minutes after the server starts." : "Automatic backups are off on this server.";
	const off = view ? offsiteLine(view) : null;

	return (
		<div className="flex flex-col gap-2" data-testid="daily-backups">
			<SettingsRow label="Automatic backups" hint={hint}>
				<Button variant="outline" size="sm" disabled={working || !view} onClick={() => void backUpNow()} data-testid="backup-now">
					{busy.kind === "backing-up" ? "Backing up…" : "Back up now"}
				</Button>
			</SettingsRow>
			{off && <p className={off.error ? "text-xs text-error" : "text-xs text-muted-foreground/70"} data-testid="backup-offsite">{off.text}</p>}
			{view && view.copies.length > 0 && (
				<ul className="flex flex-col divide-y divide-border rounded-md border border-border" data-testid="backup-copies">
					{view.copies.map((copy) => (
						<li key={copy.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
							<span className="min-w-0">
								<span className="block">{formatWhen(copy.createdAt)}</span>
								<span className="block text-xs text-muted-foreground/70">{KIND_LABEL[copy.kind]} · {formatSize(copy.size)}</span>
							</span>
							<span className="flex items-center gap-2">
								<Button asChild variant="ghost" size="sm"><a href={`/api/backup/copies/${encodeURIComponent(copy.name)}`} download>Download</a></Button>
								{confirming === copy.name ? (
									<>
										<Button variant="destructive" size="sm" disabled={working} onClick={() => void restore(copy.name)} data-testid="backup-restore-confirm">Replace everything</Button>
										<Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>Cancel</Button>
									</>
								) : (
									<Button variant="outline" size="sm" disabled={working} onClick={() => setConfirming(copy.name)} data-testid="backup-restore-copy">Restore</Button>
								)}
							</span>
							{confirming === copy.name && (
								<p className="basis-full text-xs text-muted-foreground" role="note">
									Everything on the server goes back to this copy, and newer sessions, cards and papers disappear. A copy of how things are now is saved first, so you can undo it.
								</p>
							)}
						</li>
					))}
				</ul>
			)}
			{busy.kind === "restoring" && <p role="status" className="text-xs text-muted-foreground">Restoring… saving a copy of how things are now first.</p>}
			{busy.kind === "restarting" && <p role="status" className="text-xs text-muted-foreground">Restored. The server is restarting; this page reloads when it is back.</p>}
			{error && <p role="status" className="text-xs text-error">{error}</p>}
		</div>
	);
}
