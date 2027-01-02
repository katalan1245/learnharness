/** Settings → AI spending, rendered (docs/spending.md). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SpendingPanel } from "../components/settings/spending-section.tsx";
import type { SpendingSummary } from "../src/core/spending.ts";

const base: SpendingSummary = {
	month: "2027-01", timeZone: "Asia/Jerusalem", resetsAt: "2027-01-31T22:00:00.000Z",
	dollars: 4.2, pricedCalls: 30, unpricedCalls: 2, subscriptionCalls: 3,
	byModel: [{ model: "openai:gpt-5", dollars: 4.2, calls: 30, subscription: false }, { model: "claude-code:claude-sonnet-5-6", dollars: null, calls: 3, subscription: true }],
	byDay: [], lessons: [{ id: "chat_1", title: "Fourier series", dollars: 1.5, unpriced: 0 }],
	limit: 5, state: "near", countingSince: "2027-01-02T12:00:00.000Z",
};
const render = (s: SpendingSummary | null) => renderToStaticMarkup(<SpendingPanel summary={s} error={null} busy={false} onSaveLimit={() => {}} />);

describe("SpendingPanel", () => {
	it("shows the estimate, the limit, unknown amounts and the top sessions", () => {
		const html = render(base);
		assert.match(html, /January so far/);
		assert.match(html, /about \$4\.20/);
		assert.match(html, /84% of your \$5\.00 limit\. Lessons pause when you reach it\./);
		assert.match(html, /Starts over on February 1 \(Asia\/Jerusalem time\)/);
		assert.match(html, /2 requests used a model with no known price/);
		assert.match(html, /3 requests went through a subscription or a signed-in CLI/);
		assert.match(html, /Fourier series/);
		assert.match(html, /own plan · 3 requests/);
		assert.match(html, /Counting started on January 2/);
	});
	it("says when lessons are paused", () => {
		assert.match(render({ ...base, dollars: 5.1, state: "reached" }), /Limit reached\. Lessons and other AI work are paused until February 1/);
	});
	it("with no limit and no use", () => {
		const html = render({ ...base, dollars: 0, pricedCalls: 0, unpricedCalls: 0, subscriptionCalls: 0, byModel: [], lessons: [], limit: null, state: "off", countingSince: undefined });
		assert.match(html, /\$0\.00/);
		assert.match(html, /Off\. Set one and lessons pause/);
		assert.doesNotMatch(html, /spending-meter/);
	});
	it("loading", () => assert.match(render(null), /Loading/));
});
