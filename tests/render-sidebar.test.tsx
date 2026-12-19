/**
 * Session-row render tests — the picker's status language (owner,
 * minimal-color round): ONE indicator, the braille spinner, present ONLY
 * while a teach turn is in flight; every other state (idle, question
 * pending) renders nothing — phases only advance, so phase-as-signal was
 * decoration, and question-pending is the dominant RESTING state (the
 * meta line's text carries it). Pure function of the list item, so SSR of
 * <SessionRow> pins every visible state. Same tsx classic-JSX shim as
 * render-cards.test.tsx.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { foldersFirst, recencyGroup, SessionRow, sessionStatus, shortAgo, timeAgo } from "../components/sidebar.tsx";
import type { ChatListItem } from "../src/core/index.ts";

function item(overrides: Partial<ChatListItem>): ChatListItem {
	return {
		id: "c1",
		title: "Test session",
		kind: "teach",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-02T00:00:00.000Z",
		messageCount: 4,
		phase: "probe",
		pendingQuestion: false,
		pendingProblem: false,
		busy: false,
		compacting: false,
		...overrides,
	};
}

function render(chat: ChatListItem, active = false) {
	return renderToStaticMarkup(<SessionRow chat={chat} active={active} onOpen={() => {}} />);
}

describe("SessionRow", () => {
	it("no phase strips, no phase colors — the retired decoration", () => {
		const html = render(item({ phase: "teach" }));
		assert.ok(!html.includes("phase-strip"), "strip removed by design (too busy)");
		assert.ok(!html.includes("bg-phase-"), "phase fills are retired app-wide");
		assert.ok(!html.includes("border-phase-"), "phase rings are retired app-wide");
	});

	it("compact rows are one dense line: no time, no status pill, kind tile and spinner kept", () => {
		const chat = item({ kind: "practice", pendingQuestion: true, busy: true });
		const html = renderToStaticMarkup(<SessionRow chat={chat} active={false} compact onOpen={() => {}} />);
		assert.match(html, /\bh-8\b/);
		assert.match(html, />Test session</);
		assert.doesNotMatch(html, /<time|lh-pill|session-dot/);
		assert.match(html, /braille-spinner/);
	});

	it("idle session: NO status pill and no spinner — absence is the state", () => {
		for (const phase of ["probe", "plan", "teach"] as const) {
			const html = render(item({ phase }));
			assert.ok(!html.includes("lh-pill"), "no pill when there is nothing to act on");
			assert.ok(!html.includes("braille-spinner"), "idle never shows the spinner");
		}
	});

	it("a pending question shows the Your turn pill, without motion", () => {
		const html = render(item({ phase: "teach", pendingQuestion: true }));
		assert.ok(html.includes("lh-pill-warning"), "warning-toned pill");
		assert.ok(html.includes("Your turn"), "the pill's text");
		assert.ok(!html.includes("braille-spinner"), "motion is reserved for working");
	});

	it("a working session renders the braille spinner in the kind tile plus the Working pill", () => {
		const html = render(item({ phase: "plan", busy: true }));
		assert.ok(html.includes('data-testid="braille-spinner"'), "the spinner");
		assert.ok((html.match(/class="braille-frame"/g) ?? []).length === 10, "all ten frames");
		assert.ok(html.includes('data-frame="0"'), "frame 0 leads (static fallback)");
		assert.ok(html.includes("lh-pill-accent") && html.includes(">Working<"), "the accent Working pill");
	});

	it("the right-aligned time is short: now, minutes, hours, days, then the date", () => {
		const now = new Date(2026, 0, 2, 12);
		assert.equal(shortAgo(new Date(2026, 0, 2, 11, 59, 40).toISOString(), now), "now");
		assert.equal(shortAgo(new Date(2026, 0, 2, 11, 55).toISOString(), now), "5m");
		assert.equal(shortAgo(new Date(2026, 0, 2, 9).toISOString(), now), "3h");
		assert.equal(shortAgo(new Date(2025, 11, 31, 12).toISOString(), now), "2d");
		assert.equal(shortAgo(new Date(2025, 11, 20, 12).toISOString(), now), "Dec 20, 25");
		assert.equal(shortAgo(new Date(2026, 0, 2, 12).toISOString(), new Date(2026, 5, 1)), "Jan 2");
		const idle = render(item({ title: "Partial derivatives", messageCount: 7 }));
		assert.ok(idle.includes("Partial derivatives"));
		assert.ok(idle.includes("<time"), "idle rows show the time");
		assert.ok(!idle.includes("messages"), "no message count");
	});

	it("status priority: compacting, then working, then your turn, then problem waiting", () => {
		assert.equal(sessionStatus(item({ compacting: true, busy: true, pendingQuestion: true }))?.label, "Compacting");
		assert.equal(sessionStatus(item({ busy: true, pendingQuestion: true }))?.label, "Working");
		assert.equal(sessionStatus(item({ pendingQuestion: true, kind: "practice", pendingProblem: true }))?.label, "Your turn");
		assert.equal(sessionStatus(item({ kind: "practice", pendingProblem: true }))?.label, "Problem waiting");
		assert.equal(sessionStatus(item({ kind: "teach", pendingProblem: true })), null, "problems are a practice state");
		assert.equal(sessionStatus(item({})), null);
	});

	it("active row is marked by its background and accent kind tile, not by weight", () => {
		const html = render(item({}), true);
		assert.ok(html.includes("bg-foreground/[0.07]"), "active background");
		assert.ok(html.includes("bg-[var(--lh-accent-soft)]"), "accent kind tile");
		assert.ok(html.includes('data-active=""'));
	});
});

describe("timeAgo", () => {
	const now = new Date("2026-01-02T12:00:00.000Z");

	it("just now / minutes / hours / days, then the ISO date (owner, round 5)", () => {
		assert.equal(timeAgo("2026-01-02T11:59:30.000Z", now), "just now");
		assert.equal(timeAgo("2026-01-02T11:55:00.000Z", now), "5m ago");
		assert.equal(timeAgo("2026-01-02T09:00:00.000Z", now), "3h ago");
		assert.equal(timeAgo("2025-12-31T12:00:00.000Z", now), "2d ago");
		// Local noon, so the local date is 2025-06-02 in every time zone.
		const old = new Date(2025, 5, 2, 12).toISOString();
		assert.equal(timeAgo(old, now), "2025-06-02", "beyond a week: ISO — unambiguous, sortable");
	});

	it("negative drift (clock skew) reads as just now, never a future date", () => {
		assert.equal(timeAgo("2026-01-02T12:01:00.000Z", now), "just now");
	});
});

describe("SessionRow practice badge (practice sessions, 2026-10-04)", () => {
	it("a practice row carries the dumbbell kind tile and the unified Working pill while busy", () => {
		const html = render(item({ kind: "practice", busy: true }));
		assert.match(html, />Working</);
		assert.doesNotMatch(html, /Practicing/);
		const idle = render(item({ kind: "practice" }));
		assert.match(idle, /lucide-dumbbell/);
	});

	it("a teaching row carries the graduation cap, not the dumbbell", () => {
		const html = render(item({}));
		assert.doesNotMatch(html, /lucide-dumbbell/);
		assert.match(html, /lucide-graduation-cap/);
	});

	it("a practice row with a posed problem says the problem is waiting", () => {
		const html = render(item({ kind: "practice", pendingProblem: true }));
		assert.match(html, />Problem waiting</);
	});
});

describe("Sleek root list", () => {
	it("recencyGroup buckets by local calendar day, then month", () => {
		const now = new Date(2026, 5, 15, 9);
		assert.equal(recencyGroup(new Date(2026, 5, 15, 0, 5).toISOString(), now), "Today");
		assert.equal(recencyGroup(new Date(2026, 5, 16, 1).toISOString(), now), "Today", "clock skew stays Today");
		assert.equal(recencyGroup(new Date(2026, 5, 14, 23, 50).toISOString(), now), "Yesterday");
		assert.equal(recencyGroup(new Date(2026, 5, 9, 12).toISOString(), now), "Previous 7 days");
		assert.equal(recencyGroup(new Date(2026, 5, 8, 12).toISOString(), now), "Previous 30 days");
		assert.equal(recencyGroup(new Date(2026, 4, 17, 12).toISOString(), now), "Previous 30 days");
		assert.equal(recencyGroup(new Date(2026, 4, 16, 12).toISOString(), now), "May");
		assert.equal(recencyGroup(new Date(2026, 1, 3, 12).toISOString(), now), "February");
		assert.equal(recencyGroup(new Date(2025, 10, 3, 12).toISOString(), now), "November 2025");
	});

	it("foldersFirst puts folders before loose sessions and keeps each group's order (the keyboard walk follows it)", () => {
		const nodes = [
			{ type: "session", id: "s1" }, { type: "folder", id: "f1" },
			{ type: "session", id: "s2" }, { type: "folder", id: "f2" },
		];
		assert.deepEqual(foldersFirst(nodes).map((n) => n.id), ["f1", "f2", "s1", "s2"]);
		assert.deepEqual(foldersFirst([]), []);
	});
});
