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

/** Admins (and the owner) get the People page. */
export function managesPeople(): boolean {
	return accountsEnabled() && document.documentElement.dataset.lhAccountAdmin === "1";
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

interface OffsiteSent { lastAt?: string; lastError?: string }
interface AccountRow { id: string; username: string; createdAt: string; running: boolean; admin: boolean; storageMB: number; offsite?: OffsiteSent }
interface DiskView { totalMB: number; usedMB: number; freeMB: number; warn: boolean }
interface LinkRow { id: string; kind: "invite" | "reset"; username?: string; expiresAt: string; skipSitePassword?: boolean }
interface AccountsState { accounts: AccountRow[]; links: LinkRow[]; maxAccounts: number; storageLimitMB: number; owner: { username: string }; you: { id: string; owner: boolean }; disk?: DiskView | null; offsite?: { state: "set-up" | "not-set-up" | "misconfigured"; bucket?: string; error?: string }; ownerOffsite?: OffsiteSent }

/** " · backed up off-site 2 Jan" for a row on the People page, when off-site backups are set up. */
export function offsiteHint(state: Pick<AccountsState, "offsite">, sent: OffsiteSent | undefined): string {
	if (state.offsite?.state !== "set-up") return "";
	if (sent?.lastError) return " · off-site backup failed";
	return sent?.lastAt ? ` · backed up off-site ${day(sent.lastAt)}` : " · no off-site backup yet";
}

/** The server's disk, in words, and whether to warn. */
export function diskLine(disk: DiskView): string {
	return `${disk.usedMB} of ${disk.totalMB} MB used, ${disk.freeMB} MB free. Everyone's sessions, papers and backups share it.`;
}

function day(iso: string): string {
	try { return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); } catch { return iso; }
}

function NewLink({ url, pass = false, onDone }: { url: string; pass?: boolean; onDone: () => void }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="flex flex-col gap-2 rounded-md border border-border p-3" data-testid="account-new-link">
			<span className="text-sm">{pass
				? "Send this link only to them, in a private chat. It works once, for 24 hours, and is shown only now. Whoever opens it first can join without the site password."
				: "Send this link to them. It works once, for 7 days, and is shown only now."}</span>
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

export function PeopleSection() {
	const [state, setState] = useState<AccountsState | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [newLink, setNewLink] = useState<{ url: string; pass: boolean } | null>(null);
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

	const invite = (pass = false) => act(async () => setNewLink({ url: (await api<{ url: string }>("/api/accounts/invites", { method: "POST", body: JSON.stringify(pass ? { skipSitePassword: true } : {}) })).url, pass }));
	const reset = (id: string) => act(async () => setNewLink({ url: (await api<{ url: string }>(`/api/accounts/${id}/reset`, { method: "POST", body: "{}" })).url, pass: false }));
	const setAdmin = (id: string, admin: boolean) => act(() => api(`/api/accounts/${id}/admin`, { method: "PUT", body: JSON.stringify({ admin }) }));
	const revoke = (id: string) => act(() => api(`/api/accounts/links/${id}`, { method: "DELETE" }));
	const remove = (id: string) => act(async () => { await api(`/api/accounts/${id}`, { method: "DELETE" }); setConfirmRemove(null); });

	return (
		<SettingsGroup label="Accounts">
			<div className="flex flex-col gap-3" data-testid="accounts-admin">
				{state && (
					<SettingsRow label="Invite someone" hint={`Makes a one-time link for a new account. ${state.accounts.length} of ${state.maxAccounts} accounts used.`}>
						<Button size="sm" variant="outline" onClick={() => void invite()} disabled={state.accounts.length >= state.maxAccounts} data-testid="account-invite">Make link</Button>
					</SettingsRow>
				)}
				{state?.you.owner && (
					<SettingsRow label="Invite without the site password" hint="A one-time link for 24 hours. Your friend joins and keeps using the app on that device without ever typing the site password. Anyone who gets the link first can use it.">
						<Button size="sm" variant="outline" onClick={() => void invite(true)} disabled={state.accounts.length >= state.maxAccounts} data-testid="account-invite-pass">Make link</Button>
					</SettingsRow>
				)}
				{newLink && <NewLink url={newLink.url} pass={newLink.pass} onDone={() => setNewLink(null)} />}
				{state?.disk && (
					<SettingsRow label="Server disk" hint={diskLine(state.disk)} testid="accounts-disk"><span /></SettingsRow>
				)}
				{state?.disk?.warn && (
					<p role="alert" className="text-sm text-error" data-testid="accounts-disk-warning">The server&apos;s disk is filling up. When it&apos;s full, nobody can save new work and backups stop. Ask people to delete papers or sessions they don&apos;t need, lower the storage limit (LH_ACCOUNT_STORAGE_MB), or give the Railway volume more room.</p>
				)}
				{state?.offsite?.state === "misconfigured" && <p role="alert" className="text-sm text-error">Off-site backups: {state.offsite.error}</p>}
				{state && (
					<SettingsRow label={state.owner.username} hint={`Owner${state.you.owner ? " · you" : ""} · decides who is an admin${offsiteHint(state, state.ownerOffsite)}`} testid="account-row-owner"><span /></SettingsRow>
				)}
				{state?.accounts.map((account) => {
					const you = account.id === state.you.id;
					// Matches the server: any admin promotes; only the owner demotes, resets or removes an admin.
					const canChange = !you && (state.you.owner || !account.admin);
					return (
						<div key={account.id} className="flex flex-col gap-2">
							<SettingsRow label={account.username} hint={`${account.admin ? "Admin · " : ""}${you ? "You · " : ""}Joined ${day(account.createdAt)} · ${account.storageMB}${state.storageLimitMB ? ` of ${state.storageLimitMB}` : ""} MB${account.running ? " · running now" : ""}${offsiteHint(state, account.offsite)}`} testid={`account-row-${account.username}`}><span /></SettingsRow>
							{canChange && (
								// Under the name rather than beside it, so a phone keeps the details readable.
								<div className="-mt-1 flex flex-wrap gap-2" data-testid={`account-actions-${account.username}`}>
									<Button size="sm" variant="outline" onClick={() => void setAdmin(account.id, !account.admin)}>{account.admin ? "Remove admin" : "Make admin"}</Button>
									{state.you.owner && <Button size="sm" variant="outline" onClick={() => void reset(account.id)}>Reset password</Button>}
									<Button size="sm" variant="outline" onClick={() => setConfirmRemove(account.id)} data-testid={`account-remove-${account.username}`}>Remove</Button>
								</div>
							)}
							{confirmRemove === account.id && (
								<div className="flex flex-col gap-2 rounded-md border border-border p-3" role="alertdialog" aria-label={`Remove ${account.username}?`}>
									<p className="text-sm font-medium">Remove {account.username}?</p>
									<p className="text-sm text-muted-foreground">They're signed out at once and can't sign in again. Their sessions, papers and keys aren't deleted: they're moved to the server's removed/ folder, where only the server's owner can get them back by hand. To let them back in, send a new invite (they start with an empty account).</p>
									<div className="flex gap-2">
										<Button size="sm" variant="destructive" onClick={() => void remove(account.id)} data-testid="account-remove-confirm">Remove {account.username}</Button>
										<Button size="sm" variant="ghost" onClick={() => setConfirmRemove(null)}>Cancel</Button>
									</div>
								</div>
							)}
						</div>
					);
				})}
				{state && !state.you.owner && <p className="text-xs text-muted-foreground">As an admin you can invite people, make them admins, and remove regular accounts. Only {state.owner.username}, the owner, can reset passwords or change another admin's account.</p>}
				{state && state.links.length > 0 && state.links.map((link) => (
					<SettingsRow key={link.id} label={link.kind === "invite" ? (link.skipSitePassword ? "Open invite link (skips the site password)" : "Open invite link") : `Password reset for ${link.username ?? "?"}`} hint={`Works until ${day(link.expiresAt)}`}>
						<Button size="sm" variant="ghost" onClick={() => void revoke(link.id)}>Cancel link</Button>
					</SettingsRow>
				))}
				{error && <p role="alert" className="text-sm text-error">{error}</p>}
			</div>
		</SettingsGroup>
	);
}

function OwnerUsername({ username, onSaved }: { username: string; onSaved: (name: string) => void }) {
	const [open, setOpen] = useState(false);
	const [name, setName] = useState(username);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const [busy, setBusy] = useState(false);

	async function save() {
		setBusy(true);
		try {
			const saved = await api<{ username: string }>("/api/accounts/me/username", { method: "PUT", body: JSON.stringify({ username: name }) });
			setMessage({ ok: true, text: `Saved. Sign in as ${saved.username} from now on.` });
			setOpen(false);
			onSaved(saved.username);
		} catch (e) { setMessage({ ok: false, text: (e as Error).message }); }
		setBusy(false);
	}

	return (
		<div className="flex flex-col gap-2">
			<SettingsRow label="Username" hint={`You sign in as ${username}.`}>
				<Button size="sm" variant="outline" onClick={() => { setOpen(!open); setName(username); setMessage(null); }} data-testid="account-username-change">{open ? "Cancel" : "Change…"}</Button>
			</SettingsRow>
			{open && (
				<form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
					<Input autoComplete="username" aria-label="New username" value={name} onChange={(e) => setName(e.target.value)} />
					<Button type="submit" size="sm" disabled={busy || !name.trim() || name.trim().toLowerCase() === username}>{busy ? "Saving…" : "Save username"}</Button>
				</form>
			)}
			{message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-error"}>{message.text}</p>}
		</div>
	);
}

function ChangePassword({ first = false, username = "", onSaved }: { first?: boolean; username?: string; onSaved?: (name?: string) => void }) {
	const [open, setOpen] = useState(first);
	// "admin" is only the starting name: ask for a real one.
	const [name, setName] = useState(username === "admin" ? "" : username);
	const [current, setCurrent] = useState("");
	const [next, setNext] = useState("");
	const [confirm, setConfirm] = useState("");
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const [busy, setBusy] = useState(false);

	async function save() {
		if (next !== confirm) { setMessage({ ok: false, text: "The two new passwords are different." }); return; }
		setBusy(true);
		try {
			await api("/api/accounts/me/password", { method: "POST", body: JSON.stringify(first ? { username: name, next } : { current, next }) });
			const chosen = name.trim().toLowerCase();
			setMessage({ ok: true, text: first ? `Saved. On other devices, enter the site password, then sign in as ${chosen} with this password.` : "Password changed. Your other devices are signed out." });
			setOpen(false); setCurrent(""); setNext(""); setConfirm("");
			onSaved?.(first ? chosen : undefined);
		} catch (e) { setMessage({ ok: false, text: (e as Error).message }); }
		setBusy(false);
	}

	return (
		<div className="flex flex-col gap-2">
			{first
				? (
					<div className="flex flex-col gap-1 text-sm" data-testid="account-admin-password-needed">
						<p className="font-medium">This is your account.</p>
						<p>All your sessions, papers and cards are already here, and you're the owner: you use the app like everyone else, and you also decide who gets an account. Choose a username and a password so you can sign in to it on other devices.</p>
						<p className="text-muted-foreground">The site password only opens the site. Your friends will know it too, so it doesn't sign anyone in as you. Until you save this, only devices that were signed in before accounts open your account.</p>
					</div>
				)
				: (
					<SettingsRow label="Password" hint="Changing it signs your other devices out.">
						<Button size="sm" variant="outline" onClick={() => { setOpen(!open); setMessage(null); }}>{open ? "Cancel" : "Change…"}</Button>
					</SettingsRow>
				)}
			{open && (
				<form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}>
					{first && <Input autoComplete="username" placeholder="Username" aria-label="Username" value={name} onChange={(e) => setName(e.target.value)} />}
					{!first && <Input type="password" autoComplete="current-password" placeholder="Current password" aria-label="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
					<Input type="password" autoComplete="new-password" placeholder="New password (8 characters or more)" aria-label="New password" value={next} onChange={(e) => setNext(e.target.value)} />
					<Input type="password" autoComplete="new-password" placeholder="New password again" aria-label="New password again" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
					<Button type="submit" size="sm" disabled={busy || (!first && !current) || (first && !name.trim()) || !next || !confirm}>{busy ? "Saving…" : "Save password"}</Button>
				</form>
			)}
			{message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-error"}>{message.text}</p>}
		</div>
	);
}

export function AccountSection() {
	const signed = signedInAs();
	const { admin, owner } = signed;
	const [username, setUsername] = useState(signed.username);
	// Saving the first password swaps the form for the normal rows, so the note lives here.
	const [notice, setNotice] = useState("");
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
			<SettingsRow label={`Signed in as ${username}`} hint={owner ? "This is your own account, with all your data. You also own this server: you decide who has an account and who is an admin." : admin ? "You are an admin. Your sessions, papers and cards are private to you." : "Your sessions, papers and cards are private to you. Signing out keeps the site password on this device."}>
				<Button size="sm" variant="outline" disabled={signingOut} onClick={() => void signOut()} data-testid="account-sign-out">Sign out</Button>
			</SettingsRow>
			{owner && me?.adminPasswordFromEnv
				? <p className="text-xs text-muted-foreground">Your password is set on the server (LH_ADMIN_PASSWORD_HASH). Run npm run cloud:hash-password to make a new one.</p>
				: (!owner || me) && <ChangePassword key={String(me?.adminPasswordSet)} first={owner && !me?.adminPasswordSet} username={username} onSaved={(name) => { if (name) { setUsername(name); setNotice(`Saved. On other devices, enter the site password, then sign in as ${name} with your new password.`); } loadMe(); }} />}
			{notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
			{owner && me?.adminPasswordSet && <OwnerUsername username={username} onSaved={setUsername} />}
			{admin && <p className="text-xs text-muted-foreground">Invites, admins and removing accounts are under Settings → People.</p>}
		</div>
	);
}
