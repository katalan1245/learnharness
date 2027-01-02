"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatResetDay, formatUsd, parseMonthlyLimit, type SpendingSummary } from "@/src/core";
import { SettingsRow } from "./controls.tsx";

/**
 * Settings → AI spending (docs/spending.md): what this account's AI use
 * cost this month (an estimate), the biggest lessons and models, and a
 * monthly limit that pauses lessons and other AI work once it's reached.
 * Every account sees only its own spending.
 */

function browserZone(): string | undefined {
	try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; }
}

async function api(url: string, init?: RequestInit): Promise<SpendingSummary> {
	const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
	const body = await res.json().catch(() => ({})) as { summary?: SpendingSummary; error?: string };
	if (!res.ok || !body.summary) throw new Error(body.error || `Request failed (${res.status})`);
	return body.summary;
}

export function SpendingSection() {
	const [summary, setSummary] = useState<SpendingSummary | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const load = useCallback(async () => {
		try {
			const zone = browserZone();
			setSummary(await api(`/api/spending${zone ? `?tz=${encodeURIComponent(zone)}` : ""}`));
			setError(null);
		} catch (e) { setError(e instanceof Error ? e.message : String(e)); }
	}, []);
	useEffect(() => { void load(); }, [load]);
	const saveLimit = async (monthlyUsd: number | null) => {
		setBusy(true);
		try {
			setSummary(await api("/api/spending", { method: "PUT", body: JSON.stringify({ monthlyUsd, timeZone: browserZone() }) }));
			setError(null);
		} catch (e) { setError(e instanceof Error ? e.message : String(e)); }
		finally { setBusy(false); }
	};
	return <SpendingPanel summary={summary} error={error} busy={busy} onSaveLimit={saveLimit} />;
}

const monthName = (month: string) =>
	new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));

/** "anthropic:claude-sonnet-5-6" → "claude-sonnet-5-6 · anthropic". */
const modelLabel = (model: string) => {
	const i = model.indexOf(":");
	return i < 0 ? model : `${model.slice(i + 1)} · ${model.slice(0, i)}`;
};

/** The section's face: pure over its state, so each case can be rendered in tests. */
export function SpendingPanel({ summary, error, busy, onSaveLimit }: {
	summary: SpendingSummary | null;
	error: string | null;
	busy: boolean;
	onSaveLimit: (monthlyUsd: number | null) => void;
}) {
	const [draft, setDraft] = useState("");
	const [formError, setFormError] = useState<string | null>(null);
	useEffect(() => { setDraft(summary?.limit != null ? String(summary.limit) : ""); }, [summary?.limit]);
	if (!summary) {
		return <div data-testid="spending-section">{error
			? <p role="alert" className="text-xs text-error">{error}</p>
			: <p className="text-xs text-muted-foreground">Loading…</p>}</div>;
	}
	const reset = formatResetDay(Date.parse(summary.resetsAt), summary.timeZone);
	const share = summary.limit ? Math.min(1, summary.dollars / summary.limit) : 0;
	const submit = () => {
		const parsed = parseMonthlyLimit(draft);
		if (parsed === undefined) { setFormError("Enter an amount in dollars, like 5 or 12.50."); return; }
		setFormError(null);
		onSaveLimit(parsed);
	};
	const note = "rounded-lg border border-[var(--lh-hairline)] bg-foreground/[0.03] px-3 py-2.5 text-xs leading-relaxed text-muted-foreground";
	return (
		<div className="flex flex-col gap-4" data-testid="spending-section">
			<div>
				<p className="text-xs text-muted-foreground">{monthName(summary.month)} so far</p>
				<p className="font-ui text-2xl font-semibold tabular-nums text-foreground" data-testid="spending-total">
					{summary.pricedCalls === 0 && summary.dollars === 0 ? "$0.00" : `about ${formatUsd(summary.dollars)}`}
				</p>
				<p className="text-xs leading-relaxed text-muted-foreground">
					An estimate from the tokens your providers reported, at their list prices. Your provider&apos;s bill is the real number. Starts over on {reset} ({summary.timeZone} time).
				</p>
			</div>

			{summary.limit !== null && (
				<div className="flex flex-col gap-1.5" data-testid="spending-meter">
					<div className="h-2 overflow-hidden rounded-full bg-foreground/10" role="meter" aria-label="Share of monthly limit used"
						aria-valuemin={0} aria-valuemax={summary.limit} aria-valuenow={Math.min(summary.dollars, summary.limit)}>
						<div className={`h-full rounded-full ${summary.state === "reached" ? "bg-destructive" : summary.state === "near" ? "bg-amber-500" : "bg-primary"}`}
							style={{ width: `${Math.max(share * 100, summary.dollars > 0 ? 2 : 0)}%` }} />
					</div>
					<p data-testid="spending-state" className={summary.state === "reached" ? "text-xs font-medium text-error" : "text-xs text-muted-foreground"}>
						{summary.state === "reached"
							? `Limit reached. Lessons and other AI work are paused until ${reset}, unless you raise or turn off the limit. Subscription models keep working.`
							: summary.state === "near"
								? `${Math.round(share * 100)}% of your ${formatUsd(summary.limit)} limit. Lessons pause when you reach it.`
								: `${Math.round(share * 100)}% of your ${formatUsd(summary.limit)} limit.`}
					</p>
				</div>
			)}

			<SettingsRow label="Monthly limit" hint={summary.limit === null
				? "Off. Set one and lessons pause when this month's estimate reaches it."
				: "A request that starts under the limit can finish a little over it."}>
				<div className="flex items-center gap-1.5">
					<span className="text-xs text-muted-foreground">$</span>
					<input type="text" inputMode="decimal" value={draft} disabled={busy} placeholder="No limit" aria-label="Monthly limit in dollars" data-testid="spending-limit-input"
						onChange={(e) => setDraft(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
						className="h-7 w-20 rounded-sm border border-border bg-background px-1.5 font-ui text-xs tabular-nums text-foreground" />
					<Button variant="outline" size="sm" disabled={busy || draft.trim() === ""} onClick={submit} data-testid="spending-limit-save">Save</Button>
					{summary.limit !== null && <Button variant="ghost" size="sm" disabled={busy} onClick={() => onSaveLimit(null)} data-testid="spending-limit-off">Turn off</Button>}
				</div>
			</SettingsRow>
			{(formError || error) && <p role="alert" className="text-xs text-error">{formError || error}</p>}

			{(summary.unpricedCalls > 0 || summary.subscriptionCalls > 0) && (
				<div className={note} data-testid="spending-unknown">
					{summary.unpricedCalls > 0 && <p>{summary.unpricedCalls} {summary.unpricedCalls === 1 ? "request" : "requests"} used a model with no known price, so {summary.unpricedCalls === 1 ? "it isn't" : "they aren't"} in the total. Check that provider&apos;s own usage page.</p>}
					{summary.subscriptionCalls > 0 && <p>{summary.subscriptionCalls} {summary.subscriptionCalls === 1 ? "request" : "requests"} went through a subscription or a signed-in CLI (like a ChatGPT plan or Claude Code), which has no per-request charge here. The limit doesn&apos;t pause those.</p>}
				</div>
			)}

			{summary.lessons.length > 0 && (
				<div className="flex flex-col gap-1.5" data-testid="spending-lessons">
					<p className="text-xs font-medium text-muted-foreground">Sessions this month</p>
					{summary.lessons.map((l) => (
						<div key={l.id} className="flex items-baseline justify-between gap-3 text-[13px]">
							<a href={`/chat/${encodeURIComponent(l.id)}`} className="min-w-0 truncate text-foreground hover:underline">{l.title}</a>
							<span className="shrink-0 tabular-nums text-muted-foreground">{l.unpriced && !l.dollars ? "unknown" : `${formatUsd(l.dollars)}${l.unpriced ? " + unknown" : ""}`}</span>
						</div>
					))}
					<p className="text-xs text-muted-foreground">Lessons and side questions only. Helpers (research, demos, visuals), the graph and exams are in the total and in models below.</p>
				</div>
			)}

			{summary.byModel.length > 0 && (
				<div className="flex flex-col gap-1.5" data-testid="spending-models">
					<p className="text-xs font-medium text-muted-foreground">By model</p>
					{summary.byModel.map((m) => (
						<div key={m.model} className="flex items-baseline justify-between gap-3 text-[13px]">
							<span className="min-w-0 truncate text-foreground">{modelLabel(m.model)}</span>
							<span className="shrink-0 tabular-nums text-muted-foreground">
								{m.subscription ? "own plan" : m.dollars === null ? "unknown price" : formatUsd(m.dollars)} · {m.calls} {m.calls === 1 ? "request" : "requests"}
							</span>
						</div>
					))}
				</div>
			)}

			{summary.countingSince && (
				<p className="text-xs leading-relaxed text-muted-foreground" data-testid="spending-since">
					Counting started on {new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: summary.timeZone }).format(new Date(summary.countingSince))}. Earlier lessons, helpers and graph work this month were added from their records; earlier exams weren&apos;t.
				</p>
			)}
			<p className="text-xs leading-relaxed text-muted-foreground">Only you see this. Web search and dictation are billed by their own services and aren&apos;t counted here.</p>
		</div>
	);
}
