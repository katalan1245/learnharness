/**
 * The offline review page (public/offline/review.html, built by
 * scripts/build-offline-review.mjs). The service worker shows it when the app
 * is opened without a connection. It reviews the cards saved on this device
 * and sends the ratings as soon as the server can be reached again.
 */
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { math, mathHtml } from "micromark-extension-math";
import { expireOld, readSaved, syncNow, updateSaved, type PackCue, type PackProposition, type Saved } from "./store.ts";
import { chooseCue, dueCounts, dueNow, interval, intervals, nextDue, rateOnDevice, type Rating } from "./review.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const LABELS: Record<Rating, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };

let saved: Saved | null = null;
let deckId: string | null = null;
let current: { p: PackProposition; cue: PackCue; revealed: boolean } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let syncing = false;
let lastError = "";

function render(markdown: string): string {
	// Raw HTML in a card stays text: micromark escapes it unless told otherwise.
	try { return micromark(markdown, { extensions: [gfm(), math()], htmlExtensions: [gfmHtml(), mathHtml({ throwOnError: false })] }); }
	catch { const div = document.createElement("div"); div.textContent = markdown; return div.innerHTML; }
}

function el(tag: string, className: string, text?: string): HTMLElement {
	const node = document.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function status() {
	const waiting = saved?.pending.length ?? 0;
	const online = navigator.onLine;
	const line = $("status");
	const reviews = `${waiting} ${waiting === 1 ? "review" : "reviews"}`;
	line.textContent = syncing ? "Sending your reviews…"
		: waiting ? (online ? `${reviews} waiting to send. ${lastError}`.trim() : `Offline. ${reviews} will send when you're back online.`)
		: online ? (lastError || "Online. Everything is sent.") : "Offline. Your reviews are saved on this device.";
	$("who").textContent = saved?.accountName ? `Signed in as ${saved.accountName}` : "";
	$<HTMLButtonElement>("open-app").hidden = !online;
}

function decks() {
	const select = $<HTMLSelectElement>("deck");
	const pack = saved?.pack;
	select.replaceChildren();
	if (!pack) { select.hidden = true; return; }
	const counts = dueCounts(pack, Date.now());
	const option = (value: string, label: string) => { const o = document.createElement("option"); o.value = value; o.textContent = label; select.append(o); };
	option("", `All decks (${counts.get(null) ?? 0} due)`);
	for (const d of pack.decks) if (pack.propositions.some((p) => p.deckIds.includes(d.id))) option(d.id, `${d.name} (${counts.get(d.id) ?? 0})`);
	if (deckId && !pack.decks.some((d) => d.id === deckId)) deckId = null;
	select.value = deckId ?? "";
	select.hidden = select.options.length <= 2;
}

function next() {
	if (timer) { clearTimeout(timer); timer = null; }
	const stage = $("stage");
	stage.replaceChildren();
	current = null;
	const pack = saved?.pack;
	if (!pack) {
		stage.append(el("p", "empty", saved?.pending.length
			? "The cards were removed from this device (you signed out, or it hasn't been online for 2 weeks). Your reviews will send when you sign in again."
			: "No cards are saved on this device yet. Open LearnHarness once while you're online, and your due cards will be kept here for next time."));
		status(); decks(); return;
	}
	const now = Date.now();
	const due = dueNow(pack, deckId, now);
	decks();
	if (!due.length) {
		const later = nextDue(pack, deckId, now);
		stage.append(el("p", "empty", later ? `Nothing due right now. The next card comes back at ${new Date(later).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "All done. No saved cards are due."));
		if (later) timer = setTimeout(next, Math.min(2147483647, Math.max(500, later - now)));
		status(); return;
	}
	const p = due[0]!, cue = chooseCue(p);
	current = { p, cue, revealed: false };
	const card = el("article", "card");
	const question = el("div", "markdown");
	question.innerHTML = render(cue.question);
	card.append(question);
	stage.append(card, el("p", "remaining", `${due.length} due`));
	const actions = el("div", "actions");
	const reveal = el("button", "reveal", "Show answer") as HTMLButtonElement;
	reveal.type = "button";
	reveal.onclick = () => show();
	actions.append(reveal);
	stage.append(actions);
	reveal.focus({ preventScroll: true });
	status();
}

function show() {
	if (!current || current.revealed || !saved?.pack) return;
	current.revealed = true;
	const card = document.querySelector(".card")!;
	card.append(el("h2", "name", current.p.name), Object.assign(el("div", "markdown answer"), { innerHTML: render(current.cue.answer) }));
	const actions = document.querySelector(".actions")!;
	actions.replaceChildren();
	const times = intervals(saved.pack, current.p, Date.now());
	for (const r of [1, 2, 3, 4] as Rating[]) {
		const button = el("button", `rate rate-${r}`) as HTMLButtonElement;
		button.type = "button";
		button.append(el("span", "label", LABELS[r]), el("span", "time", interval(times[r])));
		button.onclick = () => void rate(r);
		actions.append(button);
	}
}

async function rate(rating: Rating) {
	if (!current?.revealed) return;
	const { p, cue } = current;
	current = null;
	try {
		saved = await updateSaved((now) => now ? rateOnDevice(now, p.id, cue.id, rating, Date.now(), crypto.randomUUID()) : now);
	} catch (error) {
		lastError = error instanceof Error ? error.message : "Couldn't save that rating.";
	}
	next();
	if (navigator.onLine) void sync();
}

async function sync() {
	if (syncing) return;
	syncing = true; status();
	try {
		saved = await syncNow(saved?.accountName);
		lastError = "";
	} catch {
		// Offline, signed out, or the server is restarting: try again later.
		saved = await readSaved().catch(() => saved);
		lastError = navigator.onLine ? "Couldn't reach LearnHarness. Trying again soon." : "";
	} finally {
		syncing = false;
	}
	// A fresh copy may have new cards due; keep the card on screen otherwise.
	if (!current) next(); else status();
}

document.addEventListener("keydown", (event) => {
	if (event.target instanceof HTMLSelectElement || event.altKey || event.ctrlKey || event.metaKey) return;
	if (event.key === " " && current && !current.revealed) { event.preventDefault(); show(); }
	else if (/^[1-4]$/.test(event.key) && current?.revealed) { event.preventDefault(); void rate(Number(event.key) as Rating); }
});

async function start() {
	$<HTMLSelectElement>("deck").onchange = (event) => { deckId = (event.target as HTMLSelectElement).value || null; next(); };
	$<HTMLButtonElement>("open-app").onclick = () => { window.location.href = "/"; };
	window.addEventListener("online", () => void sync());
	window.addEventListener("offline", status);
	document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && navigator.onLine) void sync(); });
	setInterval(() => { if (navigator.onLine && saved?.pending.length) void sync(); }, 60000);
	try { saved = await updateSaved((current) => expireOld(current, Date.now())); } catch { lastError = "This browser can't keep cards offline."; }
	next();
	if (navigator.onLine) void sync();
}

void start();
