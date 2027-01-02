'use strict';
// Offline review (docs/offline-review.md): the app keeps a copy of the cards
// due soon on the device, reviews them there without a connection, and sends
// the ratings back here when it is online again.
//
// The rules that keep a review from being lost or counted twice:
// - Every offline rating carries its own requestId. A requestId already in the
//   review history is a retry of the same rating: it is acknowledged, not
//   recorded again.
// - A rating changes the card's schedule only if the card is still where the
//   device saw it (the same reps and last review). If the card was reviewed on
//   another device since, that review stands; the offline rating is kept in the
//   history (it counts as activity) but does not move the schedule.
// - Ratings of one card are applied in the order they were made, so a card
//   failed and then passed again offline ends as it did on the device.
const { createHash, randomUUID } = require('node:crypto');
const scheduler = require('./scheduler.cjs');

const PACK_DAYS = 7;
const MAX_REVIEWS = 500;
const DAY = 86400000;

const fail = message => { throw new Error(message); };
const isLocal = p => p.origin === 'file' || p.origin === 'manual';

/** A stable, non-secret name for this account's flashcards: each account has
 *  its own data folder, so the device can tell accounts apart. */
function accountKey(dataDirectory) {
  return createHash('sha256').update(`lh-offline-review:${dataDirectory}`).digest('hex').slice(0, 32);
}

function dueBy(schedule, until, dayStart) {
  if (schedule.state === 2 && schedule.dueDay) return schedule.dueDay <= scheduler.studyDay(until, dayStart);
  return schedule.due <= until;
}

/** The cards a device may review offline: started cards (not new ones) due in
 *  the next week, with their schedules and the settings the scheduler needs. */
function offlinePack(s, live, now, key) {
  const dayStart = s.settings.dayStart;
  const until = now + PACK_DAYS * DAY;
  const decks = s.decks.map(d => ({ id: d.id, name: d.name }));
  const propositions = [];
  for (const p of Object.values(s.propositions)) {
    if (!live.has(p.id) || !p.schedule || p.schedule.state === 0) continue;
    const cues = p.cues.filter(c => !c.deleted);
    if (!cues.length || !dueBy(p.schedule, until, dayStart)) continue;
    propositions.push({
      id: p.id, name: p.name,
      deckIds: s.decks.filter(d => d.propositionIds.includes(p.id)).map(d => d.id),
      learningCueId: p.learningCueId ?? null,
      schedule: p.schedule,
      cues: cues.map(c => ({ id: c.id, question: c.question, answer: c.answer, latestRating: c.latestRating ?? null })),
    });
  }
  const { retention, learningSteps, relearningSteps } = s.settings;
  return { version: 1, account: key, generatedAt: now, revision: s.revision, settings: { retention, learningSteps, relearningSteps, dayStart }, decks, propositions };
}

function checkReview(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) fail('Invalid offline review.');
  for (const k of ['requestId', 'propositionId', 'cueId']) if (typeof r[k] !== 'string' || !r[k] || r[k].length > 200) fail('Invalid offline review.');
  if (![1, 2, 3, 4].includes(r.rating)) fail('Invalid rating.');
  if (!Number.isFinite(r.at) || r.at <= 0) fail('Invalid review time.');
  if (!r.base || !Number.isSafeInteger(r.base.reps) || !(r.base.lastReview === null || Number.isFinite(r.base.lastReview))) fail('Invalid offline review.');
}

/** Applies offline ratings to the store state `s` (inside store.change).
 *  Returns one outcome per rating: applied, recorded (kept in the history, the
 *  schedule untouched), or duplicate (already received). */
function applyOfflineReviews(s, reviews, now) {
  if (!Array.isArray(reviews) || reviews.length > MAX_REVIEWS) fail(`Send at most ${MAX_REVIEWS} offline reviews at a time.`);
  reviews.forEach(checkReview);
  const seen = new Set(s.reviews.map(r => r.requestId).filter(Boolean));
  const outcomes = [];
  const ordered = reviews.map((r, index) => ({ r, index })).sort((a, b) => a.r.at - b.r.at || a.index - b.index);
  for (const { r } of ordered) {
    if (seen.has(r.requestId)) { outcomes.push({ requestId: r.requestId, status: 'duplicate' }); continue; }
    seen.add(r.requestId);
    // A device clock ahead of the server's never schedules from the future.
    const at = Math.min(r.at, now);
    const p = Object.hasOwn(s.propositions, r.propositionId) ? s.propositions[r.propositionId] : null;
    const c = p?.cues.find(c => c.id === r.cueId && !c.deleted);
    const entry = { id: randomUUID(), requestId: r.requestId, ticketId: null, offline: true, propositionId: r.propositionId, cueId: r.cueId, rating: r.rating, at, introduced: false, deckIds: [], settings: structuredClone(s.settings) };
    let reason = null;
    if (!p || !c) reason = 'deleted';
    else if (p.schedule.state === 0) reason = 'changed';
    else if (p.schedule.reps !== r.base.reps || (p.schedule.last_review ?? null) !== r.base.lastReview) reason = 'reviewed-elsewhere';
    else if (p.schedule.last_review != null && at < p.schedule.last_review) reason = 'reviewed-elsewhere';
    if (reason) {
      s.reviews.push({ ...entry, applied: false, reason, ...(p ? { before: p.schedule, after: p.schedule } : {}) });
      outcomes.push({ requestId: r.requestId, status: 'recorded', reason });
      continue;
    }
    const before = p.schedule;
    p.schedule = scheduler.rate(before, r.rating, at, s.settings);
    p.learningCueId = [1, 3].includes(p.schedule.state) ? c.id : null;
    p.firstReviewedAt ??= at; c.latestRating = r.rating; c.lastReviewedAt = at; p.version++;
    s.reviews.push({ ...entry, applied: true, before, after: p.schedule });
    outcomes.push({ requestId: r.requestId, status: 'applied' });
  }
  // Keep the order the device sent.
  const byId = new Map(outcomes.map(o => [o.requestId, o]));
  return reviews.map(r => byId.get(r.requestId));
}

module.exports = { accountKey, offlinePack, applyOfflineReviews, isLocal, PACK_DAYS, MAX_REVIEWS };
