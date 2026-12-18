"use client";

import { useEffect, useId, useRef, useState } from "react";
import { HostDialog } from "@/components/host-dialog";
import { Button } from "@/components/ui/button";
import { SettingsRow } from "./controls.tsx";

/** Settings → General → Danger zone: Clear all data (POST /api/data/clear).
 *  Deletes learning data (sessions, courses, graph, jobs, files and papers);
 *  keeps settings, keys, subscriptions, plugins and the cloud password. */

interface DataCounts {
	sessions: number;
	courses: number;
	graphEntries: number;
	papers: number;
	files: number;
}

const CONFIRM_WORD = "DELETE";

function plural(count: number, one: string, many = `${one}s`): string {
	return `${count} ${count === 1 ? one : many}`;
}

export function countsSummary(counts: DataCounts): string {
	const otherFiles = counts.files - counts.papers;
	return [
		plural(counts.sessions, "session"),
		plural(counts.courses, "course"),
		plural(counts.graphEntries, "graph entry", "graph entries"),
		plural(counts.papers, "paper"),
		...(otherFiles > 0 ? [plural(otherFiles, "other uploaded file")] : []),
	].join(", ");
}

export function DangerZone() {
	const [open, setOpen] = useState(false);
	const opener = useRef<HTMLButtonElement>(null);
	return (
		<div data-testid="danger-zone" className="mt-6 rounded-md border border-destructive/40 px-3 py-2">
			<p className="mb-1 text-xs font-medium uppercase tracking-wide text-destructive">Danger zone</p>
			<SettingsRow label="Clear all data"
				hint="Deletes sessions, courses, the knowledge graph, background jobs, uploaded files and papers. Keeps settings, API keys, subscriptions, plugins and the password.">
				<Button ref={opener} type="button" variant="destructive" size="sm" data-testid="clear-data-open" onClick={() => setOpen(true)}>
					Clear all data…
				</Button>
			</SettingsRow>
			{open && opener.current && <ClearDataDialog returnFocusFallback={opener.current} onClose={() => setOpen(false)} />}
		</div>
	);
}

type Stage =
	| { kind: "loading" }
	| { kind: "ready"; counts: DataCounts }
	| { kind: "clearing"; counts: DataCounts }
	| { kind: "error"; counts: DataCounts | null; message: string };

function ClearDataDialog({ returnFocusFallback, onClose }: { returnFocusFallback: HTMLElement; onClose: () => void }) {
	const titleId = useId();
	const field = useRef<HTMLInputElement>(null);
	const [typed, setTyped] = useState("");
	const [stage, setStage] = useState<Stage>({ kind: "loading" });
	useEffect(() => {
		let live = true;
		void fetch("/api/data/clear", { cache: "no-store" })
			.then(async (response) => {
				const body = await response.json().catch(() => null) as { counts?: DataCounts; error?: string } | null;
				if (!response.ok || !body?.counts) throw new Error(body?.error ?? `Couldn't count your data (${response.status}).`);
				if (live) setStage({ kind: "ready", counts: body.counts });
			})
			.catch((error: Error) => { if (live) setStage({ kind: "error", counts: null, message: error.message }); });
		return () => { live = false; };
	}, []);
	const counts = stage.kind === "loading" ? null : stage.counts;
	const clearing = stage.kind === "clearing";

	async function clear() {
		if (!counts || typed !== CONFIRM_WORD) return;
		setStage({ kind: "clearing", counts });
		try {
			const response = await fetch("/api/data/clear", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ confirm: CONFIRM_WORD }),
			});
			const body = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
			if (!response.ok || !body?.ok) throw new Error(body?.error ?? `Clearing failed (${response.status}).`);
			window.location.assign("/");
		} catch (error) {
			setStage({ kind: "error", counts, message: (error as Error).message });
		}
	}

	return <HostDialog open onClose={() => { if (!clearing) onClose(); }} returnFocusFallback={returnFocusFallback}
		initialFocusRef={field} aria-labelledby={titleId}
		backdropProps={{ className: "fixed inset-0 flex items-center justify-center bg-background/80" }}
		frame={<div data-testid="clear-data-dialog" className="settings-dialog-pop mx-4 flex w-full max-w-md flex-col gap-3 rounded-md border border-border bg-card p-4 font-ui shadow-xl" />}>
		<h2 id={titleId} className="text-sm font-semibold">Clear all data?</h2>
		<p className="text-xs text-muted-foreground" data-testid="clear-data-counts">
			{counts ? <>This deletes {countsSummary(counts)}.</> : stage.kind === "loading" ? "Counting your data…" : null}
		</p>
		<p className="text-xs text-muted-foreground">
			Settings, API keys, subscriptions, plugins and the password stay. This can&apos;t be undone.
		</p>
		<label className="flex flex-col gap-1 text-xs">
			<span>Type <span className="font-mono font-semibold">{CONFIRM_WORD}</span> to confirm</span>
			<input ref={field} data-testid="clear-data-input" value={typed} disabled={clearing}
				autoComplete="off" autoCapitalize="characters" spellCheck={false}
				onChange={(event) => setTyped(event.target.value)}
				onKeyDown={(event) => { if (event.key === "Enter") void clear(); }}
				className="rounded-sm border border-border bg-background px-2 py-1.5 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
		</label>
		{stage.kind === "error" && <p role="alert" className="text-xs text-error">{stage.message}</p>}
		<div className="flex justify-end gap-2">
			<Button type="button" variant="ghost" size="sm" disabled={clearing} onClick={onClose}>Cancel</Button>
			<Button type="button" variant="destructive" size="sm" data-testid="clear-data-confirm"
				disabled={!counts || typed !== CONFIRM_WORD || clearing} onClick={() => void clear()}>
				{clearing ? "Deleting…" : "Delete everything"}
			</Button>
		</div>
	</HostDialog>;
}
