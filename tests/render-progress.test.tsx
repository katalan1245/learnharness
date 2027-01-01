/** The Progress dashboard's view (docs/archive/night-plan.md, group C): SSR of the
 *  pure presentation over a payload. */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { calendarWeeks, streaks, type ProgressPayload } from "../src/core/index.ts";
import { calendarCellLabel, FLASHCARDS_HREF, ProgressView } from "../components/progress/progress-view.tsx";

function payload(overrides: Partial<ProgressPayload> = {}): ProgressPayload {
	const days = { "2026-12-30": 900, "2026-12-31": 2400, "2027-01-01": 240 };
	const topics = [{ id: "c1", label: "Attention basics", added: 6 }, { id: "c2", label: "notes.md", added: 2 }];
	return {
		today: "2027-01-01",
		timeZone: "UTC",
		todaySeconds: 240,
		weekSeconds: 3540,
		streak: streaks(days, "2027-01-01"),
		calendar: calendarWeeks(days, "2027-01-01"),
		flashcards: { due: 12, dueMinutes: 6, reviewedToday: 3, reviewedThisWeek: 40 },
		courses: [{ id: "course_a", title: "Transformers", status: "active", lessonsDone: 3, lessonsTotal: 10, doneThisWeek: 2, next: { lessonId: "l4", title: "Multi-head attention" } }],
		lessonsFinishedThisWeek: 2,
		topics,
		week: { weekStart: "2026-12-28", weekEnd: "2027-01-01", seconds: 3540, streak: 2, lessonsFinished: 2, cardsReviewed: 40, topics },
		...overrides,
	};
}

const render = (p: ProgressPayload, phone = false) => renderToStaticMarkup(<ProgressView progress={p} phone={phone} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("ProgressView", () => {
	it("shows streaks, today and the week", () => {
		const t = text(render(payload()));
		assert.match(t, /Current streak 2 days/);
		assert.match(t, /Study 10 min today to keep it/);
		assert.match(t, /Best streak 2 days/);
		assert.match(t, /Today 4 min 6 min to a streak day/);
		assert.match(t, /This week 59 min/);
	});

	it("the calendar has 84 days, shaded by level, with labels", () => {
		const html = render(payload());
		assert.equal((html.match(/role="cell"/g) ?? []).length, 84);
		assert.match(html, /data-level="3"/, "40 minutes");
		assert.match(html, /data-level="2"/, "15 minutes");
		assert.match(html, /data-level="1"/, "4 minutes");
		assert.equal(calendarCellLabel({ day: "2026-12-31", seconds: 2400, future: false }).endsWith(": 40 min, a streak day"), true);
		assert.equal(calendarCellLabel({ day: "2027-01-02", seconds: 0, future: true }).includes(":"), false);
	});

	it("the weekly summary: time, streak, lessons, cards, topics", () => {
		const t = text(render(payload()));
		assert.match(t, /This week .*Time studied 59 min Streak 2 days Lessons finished 2 Cards reviewed 40 Topics that grew Attention basics notes\.md/);
	});

	it("cards due with a review link; a note when the plugin is off", () => {
		const html = render(payload());
		assert.match(text(html), /Due now 12 about 6 min Reviewed today 3 This week 40/);
		assert.ok(html.includes(`href="${FLASHCARDS_HREF}"`));
		const off = render(payload({ flashcards: null }));
		assert.match(text(off), /Turn on the Flashcards plugin/);
		assert.ok(!off.includes(FLASHCARDS_HREF));
		assert.ok(!render(payload({ flashcards: { due: 0, dueMinutes: 0, reviewedToday: 0, reviewedThisWeek: 0 } })).includes(FLASHCARDS_HREF), "nothing to review");
	});

	it("courses with progress and topics that grew", () => {
		const html = render(payload());
		assert.match(text(html), /Transformers 3\/10 Up next: Multi-head attention \+2 this week/);
		assert.match(text(html), /2 lessons finished this week/);
		assert.ok(html.includes('href="/courses/course_a"'));
		assert.match(text(html), /Attention basics \+6 notes\.md \+2/);
	});

	it("empty states", () => {
		const t = text(render(payload({ courses: [], topics: [], week: { ...payload().week, topics: [] } })));
		assert.match(t, /Start a course/);
		assert.match(t, /None yet this week/);
		assert.match(t, /New ideas from your sessions/);
	});

	it("the phone lays tiles out two by two", () => {
		assert.match(render(payload(), true), /grid gap-3 grid-cols-2/);
		assert.match(render(payload(), false), /grid gap-3 grid-cols-4/);
	});
});
