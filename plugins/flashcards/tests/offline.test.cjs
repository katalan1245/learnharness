'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { activate } = require('../src/backend.cjs');
const scheduler = require('../src/scheduler.cjs');

function harness(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flashcards-offline-'));
  const handlers = new Map(), controller = new AbortController(), cleanups = [];
  activate({
    dataDirectory: directory, signal: controller.signal,
    workers: { register: () => () => {}, list: () => [], get() {}, subscribe: () => () => {}, wait: () => new Promise(() => {}), cancel() {} },
    learning: { graph: () => ({ propositions: [], chains: [], sessions: {}, fileSources: {} }) },
    inference: { catalog: async () => ({ slots: {}, models: [] }) },
    events: { emit() {} }, handle: (name, fn) => handlers.set(name, fn), cleanup: fn => cleanups.push(fn),
  });
  t.after(() => { for (const fn of cleanups) fn(); controller.abort(); fs.rmSync(directory, { recursive: true, force: true }); });
  const call = async (name, input = {}) => handlers.get(name)(input);
  return {
    call,
    disk: () => JSON.parse(fs.readFileSync(path.join(directory, 'flashcards.json'), 'utf8')),
    async card(question = 'Q') {
      let state = await call('create-deck', { name: `Deck ${randomUUID()}` });
      const deck = state.decks.at(-1);
      const { propositionId } = await call('create-card', { deckId: deck.id, name: question, question, answer: `A ${question}`, requestId: randomUUID() });
      return { deckId: deck.id, propositionId };
    },
    async grade(scope, rating = 3) {
      const { ticket } = await call('next-review', scope);
      assert.ok(ticket);
      await call('reveal-review', { ticketId: ticket.id });
      await call('rate-review', { ticketId: ticket.id, rating, requestId: randomUUID() });
      return ticket;
    },
  };
}

// The phone syncs later than it reviewed.
async function later(fn) {
  const realNow = Date.now, then = realNow() + 3 * 86400000;
  Date.now = () => then;
  try { return await fn(); } finally { Date.now = realNow; }
}

const rating = (p, value, at, requestId = randomUUID()) => ({
  requestId, propositionId: p.id, cueId: p.cues[0].id, rating: value, at,
  base: { reps: p.schedule.reps, lastReview: p.schedule.last_review },
});

test('the pack has started cards due within a week, not new ones, and names the account', async t => {
  const h = harness(t);
  const started = await h.card('Started'), fresh = await h.card('Fresh');
  await h.grade({ deckIds: [started.deckId] });
  const pack = await h.call('offline-pack');
  assert.match(pack.account, /^[0-9a-f]{32}$/);
  assert.deepEqual(pack.propositions.map(p => p.id), [started.propositionId]);
  assert.equal(pack.propositions[0].cues[0].answer, 'A Started');
  assert.deepEqual(pack.propositions[0].deckIds, [started.deckId]);
  assert.ok(!pack.propositions.some(p => p.id === fresh.propositionId));
  assert.equal(pack.settings.dayStart, 4);
});

test('an offline rating moves the schedule exactly like the device did, once', async t => {
  const h = harness(t);
  const { deckId } = await h.card();
  await h.grade({ deckIds: [deckId] });
  const pack = await h.call('offline-pack'), p = pack.propositions[0];
  const at = p.schedule.due + 1000;
  const review = rating(p, 3, at);
  const local = scheduler.rate(p.schedule, 3, at, pack.settings);
  const first = await later(() => h.call('offline-sync', { account: pack.account, reviews: [review] }));
  assert.deepEqual(first.results, [{ requestId: review.requestId, status: 'applied' }]);
  const saved = h.disk().propositions[p.id];
  assert.deepEqual(saved.schedule, local);
  // The phone lost the answer and sends the same rating again.
  const again = await later(() => h.call('offline-sync', { account: pack.account, reviews: [review] }));
  assert.deepEqual(again.results, [{ requestId: review.requestId, status: 'duplicate' }]);
  assert.equal(h.disk().reviews.filter(r => r.requestId === review.requestId).length, 1);
  assert.deepEqual(h.disk().propositions[p.id].schedule, local);
});

test('a chain of offline ratings of one card applies in order, whatever order it arrives in', async t => {
  const h = harness(t);
  const { deckId } = await h.card();
  await h.grade({ deckIds: [deckId] });
  const pack = await h.call('offline-pack'), p = pack.propositions[0];
  const t1 = p.schedule.due + 1000;
  const first = rating(p, 1, t1);
  const afterFirst = scheduler.rate(p.schedule, 1, t1, pack.settings);
  const t2 = afterFirst.due + 1000;
  const second = { ...rating({ ...p, schedule: afterFirst }, 3, t2) };
  const afterSecond = scheduler.rate(afterFirst, 3, t2, pack.settings);
  const out = await later(() => h.call('offline-sync', { account: pack.account, reviews: [second, first] }));
  assert.deepEqual(out.results.map(r => r.status), ['applied', 'applied']);
  assert.deepEqual(h.disk().propositions[p.id].schedule, afterSecond);
});

test('a card reviewed on another device keeps that review; the offline one is kept in the history only', async t => {
  const h = harness(t);
  const { deckId } = await h.card();
  await h.grade({ deckIds: [deckId] });
  const pack = await h.call('offline-pack'), p = pack.propositions[0];
  // The PC reviews the card while the phone is offline.
  const disk = h.disk().propositions[p.id];
  const realNow = Date.now;
  Date.now = () => disk.schedule.due + 500;
  try { await h.grade({ deckIds: [deckId] }, 4); } finally { Date.now = realNow; }
  const onPc = h.disk().propositions[p.id].schedule;
  const out = await h.call('offline-sync', { account: pack.account, reviews: [rating(p, 1, p.schedule.due + 1000)] });
  assert.equal(out.results[0].status, 'recorded');
  assert.equal(out.results[0].reason, 'reviewed-elsewhere');
  assert.deepEqual(h.disk().propositions[p.id].schedule, onPc);
  const history = h.disk().reviews.filter(r => r.propositionId === p.id);
  assert.equal(history.length, 3, 'both devices\' reviews count as activity');
  assert.equal(history.at(-1).applied, false);
});

test('a deleted card and another account\'s reviews', async t => {
  const h = harness(t);
  const { deckId } = await h.card();
  await h.grade({ deckIds: [deckId] });
  const pack = await h.call('offline-pack'), p = pack.propositions[0];
  await assert.rejects(h.call('offline-sync', { account: 'someone-else', reviews: [rating(p, 3, Date.now())] }), /another account/);
  await h.call('delete-content', { deckIds: [deckId], deleteEmptyDecks: true, revision: h.disk().revision, requestId: randomUUID() });
  const out = await h.call('offline-sync', { account: pack.account, reviews: [rating(p, 3, Date.now())] });
  assert.deepEqual(out.results.map(r => [r.status, r.reason]), [['recorded', 'deleted']]);
  assert.equal(out.pack.propositions.length, 0);
});

test('bad input changes nothing', async t => {
  const h = harness(t);
  const { deckId } = await h.card();
  await h.grade({ deckIds: [deckId] });
  const pack = await h.call('offline-pack'), p = pack.propositions[0];
  const before = h.disk();
  await assert.rejects(h.call('offline-sync', { account: pack.account, reviews: [rating(p, 3, Date.now()), { ...rating(p, 7, Date.now()) }] }), /rating/);
  assert.deepEqual(h.disk(), before);
  // A clock ahead of the server's is treated as now.
  const future = Date.now() + 3600000;
  await h.call('offline-sync', { account: pack.account, reviews: [rating(p, 3, future)] });
  assert.ok(h.disk().reviews.at(-1).at < future);
});
