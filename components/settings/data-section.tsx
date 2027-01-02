"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsRow } from "./controls.tsx";
import { DailyBackups } from "./daily-backups.tsx";

/** Cloud mode only (LH_CLOUD=1): download a backup of everything on the
 * server, or restore one onto a fresh server (the desktop → cloud migration;
 * scripts/backup-local.mjs makes the desktop backup). */

type RestoreState =
	| { kind: "idle" }
	| { kind: "uploading"; name: string }
	| { kind: "restarting"; files: number }
	| { kind: "error"; message: string };

/** Waits for the restarted server, then reloads the page. */
async function reloadWhenBack(fetcher: typeof fetch = fetch) {
	await new Promise((resolve) => setTimeout(resolve, 2000));
	for (let attempt = 0; attempt < 90; attempt++) {
		try {
			const response = await fetcher("/login", { cache: "no-store", redirect: "manual" });
			if (response.status > 0 && response.status < 500) { window.location.reload(); return; }
		} catch { /* still restarting */ }
		await new Promise((resolve) => setTimeout(resolve, 2000));
	}
	window.location.reload();
}

export function DataSection() {
	const picker = useRef<HTMLInputElement>(null);
	const [restore, setRestore] = useState<RestoreState>({ kind: "idle" });
	const busy = restore.kind === "uploading" || restore.kind === "restarting";

	async function upload(file: File) {
		setRestore({ kind: "uploading", name: file.name });
		try {
			const response = await fetch("/api/backup/restore", { method: "PUT", headers: { "Content-Type": "application/zip" }, body: file });
			const body = await response.json().catch(() => null) as { ok?: boolean; files?: number; error?: string } | null;
			if (!response.ok || !body?.ok) { setRestore({ kind: "error", message: body?.error ?? `Restore failed (${response.status}).` }); return; }
			setRestore({ kind: "restarting", files: body.files ?? 0 });
			void reloadWhenBack();
		} catch {
			setRestore({ kind: "error", message: "The upload did not reach the server. Try again." });
		}
	}

	return (
		<div className="flex flex-col gap-3" data-testid="data-section">
			<DailyBackups onRestarted={() => void reloadWhenBack()} />
			<SettingsRow label="Download backup" hint="Everything on this server: sessions, graph, flashcards, settings, uploads and provider keys. Keep it somewhere private.">
				<Button asChild variant="outline" size="sm"><a href="/api/backup" download data-testid="backup-download">Download</a></Button>
			</SettingsRow>
			<SettingsRow label="Restore backup" hint="Only on a fresh server (no sessions yet), so nothing is overwritten. Use it to bring your desktop data here, or a downloaded or off-site copy onto a new server.">
				<Button variant="outline" size="sm" disabled={busy} onClick={() => picker.current?.click()} data-testid="backup-restore">Choose file…</Button>
			</SettingsRow>
			<input ref={picker} type="file" accept=".zip,application/zip" hidden data-testid="backup-restore-input"
				onChange={(event) => {
					const file = event.currentTarget.files?.[0];
					event.currentTarget.value = "";
					if (file) void upload(file);
				}} />
			{restore.kind !== "idle" && (
				<p role="status" className={restore.kind === "error" ? "text-xs text-error" : "text-xs text-muted-foreground"}>
					{restore.kind === "uploading" && `Uploading and restoring ${restore.name}…`}
					{restore.kind === "restarting" && `Restored ${restore.files} files. The server is restarting; this page reloads when it is back.`}
					{restore.kind === "error" && restore.message}
				</p>
			)}
		</div>
	);
}
