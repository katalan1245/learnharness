/**
 * The offline page's review queue: the same rules as the Flashcards plugin's
 * next-review and rate-review (plugins/flashcards/src/backend.cjs), run on the
 * device's copy with the plugin's own scheduler.
 */
import * as scheduler from "../../plugins/flashcards/src/scheduler.cjs";
import type { Pack, PackCue, PackProposition, PendingReview, Saved } from "./store.ts";

export type Rating = 1 | 2 | 3 | 4;
const learning = (p: PackProposition) => p.schedule.state === 1 || p.schedule.state === 3;

function inScope(p: PackProposition, deckId: string | null): boolean {
	return p.cues.length > 0 && (deckId === null || p.deckIds.includes(deckId));
}

/** Cards due now, learning ones first, then the longest overdue. */
export function dueNow(pack: Pack, deckId: string | null, now: number): PackProposition[] {
	return pack.propositions
		.filter((p) => inScope(p, deckId) && p.schedule.state !== 0 && scheduler.isDue(p.schedule, now, pack.settings.dayStart))
		.sort((a, b) => (learning(a) ? 0 : 1) - (learning(b) ? 0 : 1) || a.schedule.due - b.schedule.due);
}

/** When a card in learning comes back later today, for the "next card at" line. */
export function nextDue(pack: Pack, deckId: string | null, now: number): number | null {
	const later = pack.propositions.filter((p) => inScope(p, deckId) && learning(p) && p.schedule.due > now).map((p) => p.schedule.due);
	return later.length ? Math.min(...later) : null;
}

export function dueCounts(pack: Pack, now: number): Map<string | null, number> {
	const counts = new Map<string | null, number>([[null, dueNow(pack, null, now).length]]);
	for (const d of pack.decks) counts.set(d.id, dueNow(pack, d.id, now).length);
	return counts;
}

export function chooseCue(p: PackProposition, random: () => number = Math.random): PackCue {
	const pinned = learning(p) ? p.cues.find((c) => c.id === p.learningCueId) : undefined;
	return pinned ?? scheduler.chooseCue(p.cues, random) ?? p.cues[0]!;
}

/** Milliseconds until the card would come back, per rating, for the buttons. */
export function intervals(pack: Pack, p: PackProposition, now: number): Record<Rating, number> {
	const previews = scheduler.preview(p.schedule, now, pack.settings);
	const out = {} as Record<Rating, number>;
	for (const r of [1, 2, 3, 4] as Rating[]) out[r] = previews[r].state === 2 ? previews[r].scheduled_days * 86400000 : previews[r].due - now;
	return out;
}

/** Rates a card on the device: its schedule moves here, and the rating waits to be sent. */
export function rateOnDevice(saved: Saved, propositionId: string, cueId: string, rating: Rating, now: number, requestId: string): Saved {
	if (!saved.pack) throw new Error("No cards are saved on this device.");
	const pack = structuredClone(saved.pack);
	const p = pack.propositions.find((x) => x.id === propositionId);
	const c = p?.cues.find((x) => x.id === cueId);
	if (!p || !c) throw new Error("This card is no longer on this device.");
	const review: PendingReview = { requestId, propositionId, cueId, rating, at: now, base: { reps: p.schedule.reps, lastReview: p.schedule.last_review } };
	p.schedule = scheduler.rate(p.schedule, rating, now, pack.settings);
	p.learningCueId = learning(p) ? c.id : null;
	c.latestRating = rating;
	return { ...saved, pack, pending: [...saved.pending, review] };
}

export function interval(ms: number): string {
	if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))}s`;
	if (ms < 3600000) return `${Math.round(ms / 60000)}m`;
	if (ms < 86400000) return `${Math.round(ms / 3600000)}h`;
	return `${Math.round(ms / 86400000)}d`;
}
