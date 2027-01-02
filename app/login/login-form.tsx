"use client";

import { useState, type FormEvent } from "react";
import { LhMark } from "@/components/lh-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Only same-site relative paths are followed after sign-in. */
function safeNext(value: string | undefined): string {
	if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || value.startsWith("/login")) return "/";
	try {
		// Resolve the way the browser will ("/.//x" would leave the site).
		const url = new URL(value, window.location.origin);
		if (url.origin !== window.location.origin) return "/";
		return url.pathname + url.search + url.hash;
	} catch { return "/"; }
}

export default function LoginForm({ next, accounts = false }: { next?: string; accounts?: boolean }) {
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (!password || (accounts && !username.trim()) || busy) return;
		setBusy(true);
		setError(null);
		try {
			const response = await fetch("/api/auth/login", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(accounts ? { username: username.trim(), password } : { password }),
			});
			if (response.ok) {
				// Full navigation: the root layout renders the app shell only with a session.
				// The #fragment rides along: an invite link carries its token there.
				window.location.replace(safeNext(next) + window.location.hash);
				return;
			}
			const body = await response.json().catch(() => null) as { error?: string } | null;
			setError(body?.error ?? `Sign-in failed (${response.status}).`);
		} catch {
			setError("Could not reach the server.");
		}
		setBusy(false);
	}

	return (
		<main className="flex min-h-dvh items-center justify-center bg-background px-6 text-foreground">
			<form onSubmit={submit} className="flex w-full max-w-xs flex-col items-center gap-5">
				<LhMark className="size-14" />
				<h1 className="font-ui text-sm font-medium text-muted-foreground">{accounts ? "Sign in to your account" : "LearnHarness"}</h1>
				{accounts && (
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
				)}
				<Input
					type="password"
					autoComplete="current-password"
					autoFocus={!accounts}
					placeholder={accounts ? "Your password" : "Password"}
					aria-label="Password"
					aria-invalid={error ? true : undefined}
					value={password}
					onChange={(event) => setPassword(event.target.value)}
					className="h-11 text-base"
				/>
				{error && <p role="alert" className="w-full text-sm text-error">{error}</p>}
				<Button type="submit" className="h-11 w-full" disabled={busy || !password || (accounts && !username.trim())}>
					{busy ? "Signing in…" : "Sign in"}
				</Button>
			</form>
		</main>
	);
}
