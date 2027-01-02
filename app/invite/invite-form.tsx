"use client";

import { useEffect, useState, type FormEvent } from "react";
import { LhMark } from "@/components/lh-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Link = { kind: "invite" } | { kind: "reset"; username: string };

async function post(body: object): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
	const response = await fetch("/api/auth/invite", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
	const data = await response.json().catch(() => ({})) as Record<string, unknown>;
	return { ok: response.ok, status: response.status, data };
}

export default function InviteForm() {
	const [token, setToken] = useState<string | null>(null);
	const [link, setLink] = useState<Link | null>(null);
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [confirm, setConfirm] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		const value = decodeURIComponent(window.location.hash.slice(1));
		if (!value) { setError("This link is incomplete. Open the whole link you were sent."); return; }
		setToken(value);
		post({ token: value }).then(({ ok, data }) => {
			if (!ok) { setError(typeof data.error === "string" ? data.error : "This link doesn't work."); return; }
			setLink(data.kind === "reset" ? { kind: "reset", username: String(data.username ?? "") } : { kind: "invite" });
		}, () => setError("Could not reach the server."));
	}, []);

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (!token || !link || busy) return;
		if (password !== confirm) { setError("The two passwords are different."); return; }
		setBusy(true);
		setError(null);
		try {
			const { ok, data } = await post(link.kind === "invite" ? { token, username: username.trim(), password } : { token, password });
			if (ok) {
				window.history.replaceState(null, "", "/invite");
				window.location.replace("/");
				return;
			}
			setError(typeof data.error === "string" ? data.error : "That didn't work.");
		} catch {
			setError("Could not reach the server.");
		}
		setBusy(false);
	}

	const ready = !!link && password.length > 0 && confirm.length > 0 && (link.kind === "reset" || username.trim().length > 0);

	return (
		<main className="flex min-h-dvh items-center justify-center bg-background px-6 text-foreground">
			<form onSubmit={submit} className="flex w-full max-w-xs flex-col items-center gap-5">
				<LhMark className="size-14" />
				<h1 className="font-ui text-sm font-medium text-muted-foreground">
					{link?.kind === "reset" ? `New password for ${link.username}` : "Join LearnHarness"}
				</h1>
				{link?.kind === "invite" && (
					<>
						<p className="text-center text-sm text-muted-foreground">Choose a username and a password. Your sessions are private to you.</p>
						<Input
							type="text"
							autoComplete="username"
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							autoFocus
							placeholder="Username"
							aria-label="Username"
							value={username}
							onChange={(event) => setUsername(event.target.value)}
							className="h-11 text-base"
						/>
					</>
				)}
				{link && (
					<>
						<Input
							type="password"
							autoComplete="new-password"
							autoFocus={link.kind === "reset"}
							placeholder="Password (8 characters or more)"
							aria-label="Password"
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							className="h-11 text-base"
						/>
						<Input
							type="password"
							autoComplete="new-password"
							placeholder="Password again"
							aria-label="Password again"
							value={confirm}
							onChange={(event) => setConfirm(event.target.value)}
							className="h-11 text-base"
						/>
					</>
				)}
				{error && <p role="alert" className="w-full text-sm text-error">{error}</p>}
				{link && (
					<Button type="submit" className="h-11 w-full" disabled={busy || !ready}>
						{busy ? "Saving…" : link.kind === "invite" ? "Create account" : "Set password"}
					</Button>
				)}
				{!link && !error && <p className="text-sm text-muted-foreground">Checking the link…</p>}
			</form>
		</main>
	);
}
