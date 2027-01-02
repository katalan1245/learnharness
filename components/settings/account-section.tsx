"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SettingsGroup, SettingsRow } from "./controls.tsx";

/**
 * Settings → Account (docs/accounts.md), shown only with accounts. Everyone:
 * who is signed in, sign out, change password. The owner also gets the
 * account list: invite links, admin roles, password-reset links, removing an
 * account.
 * The front door answers /api/accounts; each person's data stays in their
 * own process and folder.
 */

export function accountsEnabled(): boolean {
	return typeof document !== "undefined" && !!document.documentElement.dataset.lhAccount;
}

function signedInAs(): { username: string; admin: boolean; owner: boolean } {
	const data = typeof document !== "undefined" ? document.documentElement.dataset : {};
	return { username: data.lhAccount ?? "", admin: data.lhAccountAdmin === "1", owner: data.lhAccountOwner === "1" };
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
	const body = await response.json().catch(() => ({})) as T & { error?: string };
	if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
	return body;
}

interface AccountRow { id: string; username: string; createdAt: string; running: boolean; admin: boolean; storageMB: number }
interface LinkRow { id: string; kind: "invite" | "reset"; username?: string; expiresAt: string }
interface AccountsState { accounts: AccountRow[]; links: LinkRow[]; maxAccounts: number; storageLimitMB: number }

function day(iso: string): string {
	try { return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); } catch { return iso; }
}

function NewLink({ url, onDone }: { url: string; onDone: () => void }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="flex flex-col gap-2 rounded-md border border-border p-3" data-testid="account-new-link">
			<span className="text-sm">Send this link to them. It works once, for 7 days, and is shown only now.</span>
			<Input readOnly value={url} onFocus={(event) => event.currentTarget.select()} className="font-mono text-xs" aria-label="Link" />
			<div className="flex gap-2">
				<Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(url).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</Button>
				{typeof navigator !== "undefined" && "share" in navigator && (
					<Button size="sm" variant="outline" onClick={() => { void navigator.share({ url }).catch(() => {}); }}>Share…</Button>
				)}
				<Button size="sm" variant="ghost" onClick={onDone}>Done</Button>
			</div>
		</div>
	);
}

function AdminAccounts() {
	const [state, setState] = useState<AccountsState | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [newLink, setNewLink] = useState<string | null>(null);
	const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

	const load = useCallback(() => {
		api<AccountsState>("/api/accounts").then(setState, (e: Error) => setError(e.message));
	}, []);
	useEffect(load, [load]);

	async function act(run: () => Promise<unknown>) {
		setError(null);
		try { await run(); } catch (e) { setError((e as Error).message); }
		load();
	}

	const invite = () => act(async () => setNewLink((await api<{ url: string }>("/api/accounts/invites", { method: "POST", body: "{}" })).url));
	const reset = (id: string) => act(async () => setNewLink((await api<{ url: string }>(`/api/accounts/${id}/reset`, { method: "POST", body: "{}" })).url));
	const setAdmin = (id: string, admin: boolean) => act(() => api(`/api/accounts/${id}/admin`, { method: "PUT", body: JSON.stringify({ admin }) }));
	const revoke = (id: string) => act(() => api(`/api/accounts/links/${id}`, { method: "DELETE" }));
	const remove = (id: string) => act(async () => { await api(`/api/accounts/${id}`, { method: "DELETE" }); setConfirmRemove(null); });

	return (
		<SettingsGroup label="People">
			<div className="flex flex-col gap-3" data-testid="accounts-admin">
				{state && (
					<SettingsRow label="Invite someone" hint={`Makes a one-time link for a new account. ${state.accounts.length} of ${state.maxAccounts} accounts used.`}>
						<Button size="sm" variant="outline" onClick={() => void invite()} disabled={state.accounts.length >= state.maxAccounts} data-testid="account-invite">Make link</Button>
					</SettingsRow>
				)}
				{newLink && <NewLink url={newLink} onDone={() => setNewLink(null)} />}
				{state?.accounts.map((account) => (
					<SettingsRow key={account.id} label={account.username} hint={`${account.admin ? "Admin · " : ""}Joined ${day(account.createdAt)} · ${account.storageMB}${state.storageLimitMB ? ` of ${state.storageLimitMB}` : ""} MB${account.running ? " · running now" : ""}`} testid={`account-row-${account.username}`}>
						<div className="flex shrink-0 gap-2">
							<Button size="sm" variant="ghost" onClick={() => void setAdmin(account.id, !account.admin)}>{account.admin ? "Remove admin" : "Make admin"}</Button>
							<Button size="sm" variant="ghost" onClick={() => void reset(account.id)}>Reset password</Button>
							{confirmRemove === account.id
								? <Button size="sm" variant="destructive" onClick={() => void remove(account.id)}>Remove {account.username}</Button>
								: <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(account.id)}>Remove</Button>}
						</div>
					</SettingsRow>
				))}
				{confirmRemove && <p className="text-xs text-muted-foreground">Removing signs them out and moves their data to the server's removed/ folder. Nothing is deleted.</p>}
				{state && state.links.length > 0 && state.links.map((link) => (
					<SettingsRow key={link.id} label={link.kind === "invite" ? "Open invite link" : `Password reset for ${link.username ?? "?"}`} hint={`Works until ${day(link.expiresAt)}`}>
						<Button size="sm" variant="ghost" onClick={() => void revoke(link.id)}>Cancel link</Button>
					</SettingsRow>
				))}
				{error && <p role="alert" className="text-sm text-error">{error}</p>}
			</div>
		</SettingsGroup>
	);
}

function ChangePassword({ first = false, onSaved }: { first?: boolean; onSaved?: () => void }) {
	const [open, setOpen] = useState(first);
	const [current, setCurrent] = useState("");
	const [next, setNext] = useState("");
	const [confirm, setConfirm] = useState("");
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const [busy, setBusy] = useState(false);

	async function save() {
		if (next !== confirm) { setMessage({ ok: false, text: "The two new passwords are different." }); return; }
		setBusy(true);
		try {
			await api("/api/accounts/me/password", { method: "POST", body: JSON.stringify({ current, next }) });
			setMessage({ ok: true, text: first ? "Saved. Sign in with your username and this password from now on." : "Password changed. Your other devices are signed out." });
			setOpen(false); setCurrent(""); setNext(""); setConfirm("");
			onSaved?.();
		} catch (e) { setMessage({ ok: false, text: (e as Error).message }); }
		setBusy(false);
	}

	return (
		<div className="flex flex-col gap-2">
			{first
				? <p className="text-sm" data-testid="account-admin-password-needed">Set your own admin password now. The site password opens the site for your friends too, so it no longer signs you in as the admin. Until you set this, only devices that were signed in before accounts can get in as you.</p>
				: (
					<SettingsRow label="Password" hint="Changing it signs your other devices out.">
						<Button size="sm" variant="outline" onClick={() => { setOpen(!open); setMessage(null); }}>{open ? "Cancel" : "Change…"}</Button>
					</SettingsRow>
				)}
			{open && (
				<form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
					{!first && <Input type="password" autoComplete="current-password" placeholder="Current password" aria-label="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
					<Input type="password" autoComplete="new-password" placeholder="New password (8 characters or more)" aria-label="New password" value={next} onChange={(e) => setNext(e.target.value)} />
					<Input type="password" autoComplete="new-password" placeholder="New password again" aria-label="New password again" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
					<Button type="submit" size="sm" disabled={busy || (!first && !current) || !next || !confirm}>{busy ? "Saving…" : "Save password"}</Button>
				</form>
			)}
			{message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-error"}>{message.text}</p>}
		</div>
	);
}

export function AccountSection() {
	const { username, admin, owner } = signedInAs();
	const [signingOut, setSigningOut] = useState(false);
	const [me, setMe] = useState<{ adminPasswordSet?: boolean; adminPasswordFromEnv?: boolean } | null>(null);
	const loadMe = useCallback(() => { api<{ adminPasswordSet?: boolean; adminPasswordFromEnv?: boolean }>("/api/accounts/me").then(setMe, () => setMe({})); }, []);
	useEffect(loadMe, [loadMe]);

	async function signOut() {
		setSigningOut(true);
		await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
		window.location.replace("/login");
	}

	return (
		<div className="flex flex-col gap-4" data-testid="account-section">
			<SettingsRow label={`Signed in as ${username}`} hint={owner ? "You own this server: you decide who has an account and who is an admin." : admin ? "You are an admin. Your sessions, papers and cards are private to you." : "Your sessions, papers and cards are private to you. Signing out keeps the site password on this device."}>
				<Button size="sm" variant="outline" disabled={signingOut} onClick={() => void signOut()} data-testid="account-sign-out">Sign out</Button>
			</SettingsRow>
			{owner && me?.adminPasswordFromEnv
				? <p className="text-xs text-muted-foreground">Your password is set on the server (LH_ADMIN_PASSWORD_HASH). Run npm run cloud:hash-password to make a new one.</p>
				: (!owner || me) && <ChangePassword key={String(me?.adminPasswordSet)} first={owner && !me?.adminPasswordSet} onSaved={loadMe} />}
			{owner && <AdminAccounts />}
		</div>
	);
}
