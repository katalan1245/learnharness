"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DEFAULT_REMINDER_TIME, isReminderTime } from "@/src/core";
import { SettingsRow, Toggle } from "./controls.tsx";

/**
 * Settings → Reminders (docs/archive/night-plan.md, group B): turn daily reminders
 * on for THIS device (web push to the Home Screen app), set their time, and
 * send a test. iPhone asks for permission only after the tap, and only in
 * the Home Screen app, so a Safari tab explains how to get there.
 */

export type ReminderSupport = "supported" | "ios-safari-tab" | "desktop-app" | "unsupported";

export interface SupportProbe { userAgent: string; maxTouchPoints: number; standalone: boolean; hasServiceWorker: boolean; hasPush: boolean; desktopApp: boolean }

export function isIOS(userAgent: string, maxTouchPoints: number): boolean {
	return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export function reminderSupport(p: SupportProbe): ReminderSupport {
	if (p.desktopApp) return "desktop-app";
	if (isIOS(p.userAgent, p.maxTouchPoints) && !p.standalone) return "ios-safari-tab";
	return p.hasServiceWorker && p.hasPush ? "supported" : "unsupported";
}

/** A short name for this device in the server's list. */
export function deviceLabel(userAgent: string, maxTouchPoints: number): string {
	if (/iPhone|iPod/.test(userAgent)) return "iPhone";
	if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return "iPad";
	if (/Android/.test(userAgent)) return "Android";
	if (/Macintosh/.test(userAgent)) return "Mac";
	if (/Windows/.test(userAgent)) return "Windows PC";
	return "This device";
}

/** The VAPID public key (base64url) as pushManager.subscribe wants it. */
export function applicationServerKey(base64url: string): Uint8Array<ArrayBuffer> {
	const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
	const raw = atob(base64);
	const out = new Uint8Array(new ArrayBuffer(raw.length));
	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
	return out;
}

function probe(): SupportProbe {
	const nav = navigator as Navigator & { standalone?: boolean };
	return {
		userAgent: nav.userAgent,
		maxTouchPoints: nav.maxTouchPoints ?? 0,
		standalone: nav.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true,
		hasServiceWorker: "serviceWorker" in nav,
		hasPush: "PushManager" in window && "Notification" in window,
		desktopApp: Boolean((window as Window & { lh?: unknown }).lh),
	};
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
	const body = await res.json().catch(() => ({})) as T & { error?: string };
	if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
	return body;
}

interface ServerState { configured: boolean; publicKey: string | null }
interface DeviceState { id: string; time: string; timeZone: string; label: string }

async function currentSubscription(): Promise<PushSubscription | null> {
	const registration = await navigator.serviceWorker.getRegistration("/");
	return (await registration?.pushManager.getSubscription()) ?? null;
}

function timeZone(): string {
	try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "UTC"; }
}

export function RemindersSection() {
	const [support, setSupport] = useState<ReminderSupport | null>(null);
	const [server, setServer] = useState<ServerState | null>(null);
	const [device, setDevice] = useState<DeviceState | null>(null);
	const [permission, setPermission] = useState<NotificationPermission | "unknown">("unknown");
	const [busy, setBusy] = useState(false);
	const [status, setStatus] = useState<{ kind: "info" | "error"; text: string } | null>(null);

	const load = useCallback(async () => {
		const p = probe();
		const kind = reminderSupport(p);
		setSupport(kind);
		if (p.hasPush) setPermission(Notification.permission);
		try {
			setServer(await api<ServerState>("/api/reminders"));
			if (kind !== "supported") return;
			const subscription = await currentSubscription();
			if (!subscription) { setDevice(null); return; }
			const { device } = await api<{ device: DeviceState | null }>("/api/reminders/device", { method: "POST", body: JSON.stringify({ endpoint: subscription.endpoint }) });
			setDevice(device);
		} catch (e) {
			setStatus({ kind: "error", text: e instanceof Error ? e.message : "Couldn't load reminders." });
		}
	}, []);
	useEffect(() => { void load(); }, [load]);

	const run = async (fn: () => Promise<void>) => {
		if (busy) return;
		setBusy(true);
		setStatus(null);
		try { await fn(); } catch (e) { setStatus({ kind: "error", text: e instanceof Error ? e.message : "Something went wrong." }); }
		finally { setBusy(false); }
	};

	const save = async (subscription: PushSubscription, time: string) => {
		const { device } = await api<{ device: DeviceState }>("/api/reminders/device", {
			method: "PUT",
			body: JSON.stringify({ subscription: subscription.toJSON(), time, timeZone: timeZone(), label: deviceLabel(navigator.userAgent, navigator.maxTouchPoints ?? 0) }),
		});
		setDevice(device);
	};

	// iOS shows the permission prompt only from the tap itself: ask first,
	// before any other await.
	const turnOn = () => run(async () => {
		const asked = await Notification.requestPermission();
		setPermission(asked);
		if (asked !== "granted") throw new Error("Notifications aren't allowed for LearnHarness. Allow them in your device's settings, then try again.");
		if (!server?.publicKey) throw new Error("Push isn't set up on this server.");
		await navigator.serviceWorker.register("/sw.js", { scope: "/" });
		const registration = await navigator.serviceWorker.ready;
		const subscription = (await registration.pushManager.getSubscription())
			?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(server.publicKey) });
		await save(subscription, device?.time ?? DEFAULT_REMINDER_TIME);
		setStatus({ kind: "info", text: "Reminders are on for this device." });
	});

	const turnOff = () => run(async () => {
		const subscription = await currentSubscription();
		if (subscription) {
			await api("/api/reminders/device", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) });
			await subscription.unsubscribe().catch(() => false);
		}
		setDevice(null);
		setStatus({ kind: "info", text: "Reminders are off for this device." });
	});

	const changeTime = (time: string) => run(async () => {
		if (!isReminderTime(time)) throw new Error("Choose a time like 19:00.");
		const subscription = await currentSubscription();
		if (!subscription) { setDevice(null); throw new Error("Reminders are off for this device. Turn them on again."); }
		await save(subscription, time);
	});

	const test = () => run(async () => {
		const subscription = await currentSubscription();
		if (!subscription) { setDevice(null); throw new Error("Reminders are off for this device. Turn them on again."); }
		await api("/api/reminders/test", { method: "POST", body: JSON.stringify({ endpoint: subscription.endpoint }) });
		setStatus({ kind: "info", text: "Test sent. It should arrive in a few seconds." });
	});

	return (
		<RemindersPanel support={support} server={server} device={device} permission={permission} busy={busy} status={status}
			onTurnOn={turnOn} onTurnOff={turnOff} onTime={changeTime} onTest={test} />
	);
}

/** The section's face: pure over its state, so each case can be rendered in tests. */
export function RemindersPanel({ support, server, device, permission, busy, status, onTurnOn, onTurnOff, onTime, onTest }: {
	support: ReminderSupport | null;
	server: ServerState | null;
	device: DeviceState | null;
	permission: NotificationPermission | "unknown";
	busy: boolean;
	status: { kind: "info" | "error"; text: string } | null;
	onTurnOn: () => void;
	onTurnOff: () => void;
	onTime: (time: string) => void;
	onTest: () => void;
}) {
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
	const note = (text: string, testid: string) => <p data-testid={testid} className="rounded-lg border border-[var(--lh-hairline)] bg-foreground/[0.03] px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">{text}</p>;
	let body: React.ReactNode;
	if (!support || !server) body = <p className="text-xs text-muted-foreground">Loading…</p>;
	else if (!server.configured) body = note("Push isn't set up on this server yet, so reminders can't be sent. The server needs its push keys (LH_VAPID_PUBLIC_KEY, LH_VAPID_PRIVATE_KEY and LH_VAPID_SUBJECT).", "reminders-not-configured");
	else if (support === "ios-safari-tab") body = note("Reminders reach your iPhone only in the Home Screen app, not in a Safari tab. In Safari, tap Share, then Add to Home Screen. Open LearnHarness from the Home Screen, come back here and tap Turn on reminders: iPhone asks for permission after that tap.", "reminders-ios-tab");
	else if (support === "desktop-app") body = note("Reminders go to your iPhone. Open LearnHarness from your iPhone's Home Screen and turn them on in its Settings.", "reminders-desktop-app");
	else if (support === "unsupported") body = note("This browser can't receive notifications. On iPhone, add LearnHarness to the Home Screen from Safari and open it from there.", "reminders-unsupported");
	else if (!device) {
		body = (<>
			<SettingsRow label="Reminders on this device" hint="Off. Your device asks for permission after you tap.">
				<button type="button" disabled={busy} onClick={onTurnOn} data-testid="reminders-turn-on" className="lh-btn-accent h-8 shrink-0 rounded-lg px-3 text-[13px] font-medium disabled:opacity-50">Turn on reminders</button>
			</SettingsRow>
			{permission === "denied" && note("Notifications are blocked for LearnHarness. Allow them in your device's settings (on iPhone: Settings → Notifications → LearnHarness), then tap Turn on reminders.", "reminders-denied")}
		</>);
	} else {
		body = (<>
			<SettingsRow label="Reminders on this device" hint={`On for ${device.label} · ${device.timeZone}`}>
				<Toggle checked label="Reminders on this device" disabled={busy} onChange={(on) => { if (!on) onTurnOff(); }} />
			</SettingsRow>
			<SettingsRow label="Time" hint="Once a day, in this device's time zone.">
				<input type="time" step={60} defaultValue={device.time} key={device.time} disabled={busy} aria-label="Reminder time" data-testid="reminders-time"
					onChange={(e) => {
						const value = e.currentTarget.value;
						// Typing a time passes through partial values: save once it settles.
						if (timer.current) clearTimeout(timer.current);
						if (isReminderTime(value) && value !== device.time) timer.current = setTimeout(() => onTime(value), 900);
					}}
					className="h-7 rounded-sm border border-border bg-background px-1.5 font-ui text-xs text-foreground tabular-nums" />
			</SettingsRow>
			<SettingsRow label="Test notification" hint="Sends one to this device now.">
				<Button variant="outline" size="sm" disabled={busy} onClick={onTest} data-testid="reminders-test">Send test</Button>
			</SettingsRow>
		</>);
	}
	return (
		<div className="flex flex-col gap-3" data-testid="reminders-section">
			<p className="text-xs leading-relaxed text-muted-foreground">
				Flashcards due and your next lesson, once a day. None on days you&apos;ve already studied 10 minutes; after skipped days they come less often, and one study day brings them back to daily. On Sundays you also get your week&apos;s summary.
			</p>
			{body}
			{status && <p role="status" data-testid="reminders-status" className={status.kind === "error" ? "text-xs text-error" : "text-xs text-muted-foreground"}>{status.text}</p>}
		</div>
	);
}
