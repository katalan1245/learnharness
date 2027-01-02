/** Offline card review, the device side (docs/offline-review.md). The server
 * side is in plugins/flashcards/tests/offline.test.cjs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as scheduler from "../plugins/flashcards/src/scheduler.cjs";
import { expireOld, forgetCards, merge, type Pack, type Saved } from "../components/offline-review/store.ts";
import { chooseCue, dueNow, nextDue, rateOnDevice } from "../components/offline-review/review.ts";

const NOW = Date.parse("2027-01-02T10:00:00Z");
const settings = { retention: 0.9, learningSteps: [1, 10], relearningSteps: [10], dayStart: 4 };

function pack(account = "a1", overrides: Partial<Pack> = {}): Pack {
	const started = scheduler.rate(scheduler.createSchedule(NOW - 3 * 86400000), 3, NOW - 3 * 86400000, settings);
	const reviewed = scheduler.rate(started, 3, NOW - 3 * 86400000 + 600000, settings); // due in a day or two: now due
	return {
		version: 1, account, generatedAt: NOW, settings,
		decks: [{ id: "d1", name: "Deck one" }, { id: "d2", name: "Deck two" }],
		propositions: [
			{ id: "p1", name: "One", deckIds: ["d1"], learningCueId: null, schedule: reviewed, cues: [{ id: "c1", question: "Q1", answer: "A1", latestRating: 3 }] },
			{ id: "p2", name: "Two", deckIds: ["d2"], learningCueId: null, schedule: { ...reviewed, due: NOW + 5 * 86400000, dueDay: "2027-01-07" }, cues: [{ id: "c2", question: "Q2", answer: "A2", latestRating: 3 }] },
		],
		...overrides,
	};
}

test("only cards due now are offered, per deck", () => {
	const p = pack();
	assert.deepEqual(dueNow(p, null, NOW).map((x) => x.id), ["p1"]);
	assert.deepEqual(dueNow(p, "d2", NOW).map((x) => x.id), []);
	assert.deepEqual(dueNow(p, null, NOW + 6 * 86400000).map((x) => x.id).sort(), ["p1", "p2"]);
});

test("rating on the device moves the card and queues the rating with what the device saw", () => {
	const saved: Saved = { account: "a1", pack: pack(), pending: [] };
	const before = saved.pack!.propositions[0]!.schedule;
	const after = rateOnDevice(saved, "p1", "c1", 1, NOW, "r1");
	assert.equal(saved.pending.length, 0, "the old copy is untouched");
	assert.deepEqual(after.pending, [{ requestId: "r1", propositionId: "p1", cueId: "c1", rating: 1, at: NOW, base: { reps: before.reps, lastReview: before.last_review } }]);
	const moved = after.pack!.propositions[0]!;
	assert.deepEqual(moved.schedule, scheduler.rate(before, 1, NOW, settings));
	assert.equal(moved.learningCueId, "c1", "a failed card keeps its cue while relearning");
	assert.deepEqual(dueNow(after.pack!, null, NOW).map((x) => x.id), [], "it comes back in 10 minutes");
	assert.equal(nextDue(after.pack!, null, NOW), NOW + 10 * 60000);
	assert.equal(chooseCue(moved).id, "c1");
});

test("a fresh copy from the server waits while ratings are still unsent", () => {
	const local = rateOnDevice({ account: "a1", pack: pack(), pending: [] }, "p1", "c1", 3, NOW, "r1");
	const fresh = pack("a1", { generatedAt: NOW + 1 });
	const notYet = merge(local, fresh, new Set(), "raz", NOW);
	assert.equal(notYet.pending.length, 1);
	assert.equal(notYet.pack, local.pack, "the device's copy stays while r1 is unsent");
	const sent = merge(local, fresh, new Set(["r1"]), "raz", NOW);
	assert.deepEqual(sent.pending, []);
	assert.equal(sent.pack, fresh);
	assert.equal(sent.accountName, "raz");
});

test("another account's copy is never mixed in", () => {
	const theirs = rateOnDevice({ account: "a1", accountName: "friend", pack: pack(), pending: [] }, "p1", "c1", 3, NOW, "r1");
	const mine = merge(theirs, pack("a2"), new Set(), "raz", NOW);
	assert.equal(mine.account, "a2");
	assert.deepEqual(mine.pending, []);
	assert.equal(mine.accountName, "raz");
	assert.equal(mine.pack!.account, "a2");
});

test("signing out removes the cards but keeps unsent ratings", () => {
	assert.equal(forgetCards({ account: "a1", pack: pack(), pending: [] }), null);
	const waiting = rateOnDevice({ account: "a1", pack: pack(), pending: [] }, "p1", "c1", 3, NOW, "r1");
	const left = forgetCards(waiting)!;
	assert.equal(left.pack, null);
	assert.equal(left.pending.length, 1);
	assert.equal(forgetCards(null), null);
});

test("the service worker keeps push and only falls back for page loads", () => {
	const sw = fs.readFileSync("public/sw.js", "utf8");
	for (const event of ["push", "notificationclick", "fetch"]) assert.match(sw, new RegExp(`addEventListener\\("${event}"`));
	assert.match(sw, /request\.method !== "GET"\) return/);
	assert.match(sw, /request\.mode === "navigate"/);
	assert.doesNotMatch(sw, /cache\.put|cache\.add/, "the service worker itself saves nothing");
});

test("a copy that hasn't synced for two weeks loses its card text", () => {
	const fresh: Saved = { account: "a1", pack: pack(), pending: [], syncedAt: NOW };
	assert.equal(expireOld(fresh, NOW + 13 * 86400000), fresh);
	assert.equal(expireOld(fresh, NOW + 15 * 86400000), null);
	const waiting = rateOnDevice(fresh, "p1", "c1", 3, NOW, "r1");
	const old = expireOld(waiting, NOW + 15 * 86400000)!;
	assert.equal(old.pack, null);
	assert.equal(old.pending.length, 1, "unsent ratings stay");
});
