/** AI spending (docs/spending.md): the month math, the ledger, the limit,
 *  the meter every engine's stream passes through, and the HTTP handlers. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import type { AssistantMessage, AssistantMessageEvent, Usage } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-spending-"));
process.env.LH_DATA_DIR = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const core = await import("../src/core/spending.ts");
const server = await import("../src/server/spending.ts");
const meterMod = await import("../src/agent/spend-meter.ts");
const { callCost } = await import("../src/server/pricing.ts");

const PRICED = "openai:gpt-5";
const SUB = "chatgpt:gpt-5";
const UNKNOWN = "custom:local-model";

const usage = (input: number, output: number): Usage => ({
	input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});
const dollarsOf = (input: number, output: number) =>
	callCost({ inputTokens: input, outputTokens: output, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, reasoningTokens: 0 }, PRICED)!;

function clean() {
	fs.rmSync(path.join(root, "spending"), { recursive: true, force: true });
	server.resetSpendingCache();
}

describe("month math", () => {
	it("finds the month in the person's zone", () => {
		// 23:30 UTC on Jan 31 is already February 1 in Jerusalem.
		const ms = Date.UTC(2027, 0, 31, 23, 30);
		assert.equal(core.monthKeyIn(ms, "UTC"), "2027-01");
		assert.equal(core.monthKeyIn(ms, "Asia/Jerusalem"), "2027-02");
	});
	it("knows when the next month starts", () => {
		assert.equal(new Date(core.nextMonthStart("2027-01", "Asia/Jerusalem")).toISOString(), "2027-01-31T22:00:00.000Z");
		assert.equal(new Date(core.nextMonthStart("2027-12", "UTC")).toISOString(), "2028-01-01T00:00:00.000Z");
		assert.equal(new Date(core.nextMonthStart("2027-03", "America/New_York")).toISOString(), "2027-04-01T04:00:00.000Z");
	});
	it("reads limits and states", () => {
		assert.equal(core.parseMonthlyLimit("12.5"), 12.5);
		assert.equal(core.parseMonthlyLimit("$5"), 5);
		assert.equal(core.parseMonthlyLimit(""), null);
		assert.equal(core.parseMonthlyLimit(null), null);
		assert.equal(core.parseMonthlyLimit("-1"), undefined);
		assert.equal(core.parseMonthlyLimit("abc"), undefined);
		assert.equal(core.parseMonthlyLimit(1.234), 1.23);
		assert.equal(core.limitState(1, null), "off");
		assert.equal(core.limitState(1, 10), "ok");
		assert.equal(core.limitState(8, 10), "near");
		assert.equal(core.limitState(10, 10), "reached");
		assert.equal(core.formatUsd(0.004), "under $0.01");
		assert.equal(core.formatUsd(1234.5), "$1,234.50");
	});
	it("reads the chat's refusal body", () => {
		assert.equal(core.parseSpendingRefusal(JSON.stringify({ code: "spending_limit", error: "Paused." })), "Paused.");
		assert.equal(core.parseSpendingRefusal(JSON.stringify({ error: "other" })), null);
		assert.equal(core.parseSpendingRefusal("plain text"), null);
	});
});

describe("ledger and limit", () => {
	beforeEach(clean);

	it("counts priced, unknown and subscription requests apart", () => {
		assert.ok(dollarsOf(1_000_000, 100_000) > 0, "the fixture model has a price");
		server.recordSpend(PRICED, usage(1_000_000, 100_000));
		server.recordSpend(PRICED, usage(1_000_000, 100_000));
		server.recordSpend(UNKNOWN, usage(5000, 500));
		server.recordSpend(SUB, usage(5000, 500));
		const s = server.spendingSummary({ lessons: false });
		assert.equal(s.pricedCalls, 2);
		assert.equal(s.unpricedCalls, 1);
		assert.equal(s.subscriptionCalls, 1);
		assert.ok(Math.abs(s.dollars - 2 * dollarsOf(1_000_000, 100_000)) < 1e-9);
		assert.equal(s.byModel[0]?.model, PRICED);
		assert.equal(s.byModel.find((m) => m.model === UNKNOWN)?.dollars, null);
		assert.equal(s.byModel.find((m) => m.model === SUB)?.subscription, true);
		assert.equal(s.state, "off");
		// Stored as tokens, never dollars.
		const file = fs.readdirSync(path.join(root, "spending")).find((f) => f.endsWith(".jsonl"))!;
		assert.doesNotMatch(fs.readFileSync(path.join(root, "spending", file), "utf8"), /cost|dollar|usd/i);
	});

	it("survives a restart (reads the files again)", () => {
		server.recordSpend(PRICED, usage(1000, 1000));
		server.resetSpendingCache();
		assert.equal(server.spendingSummary({ lessons: false }).pricedCalls, 1);
	});

	it("leaves last month's spending out", () => {
		const now = Date.UTC(2027, 1, 10);
		const dir = path.join(root, "spending");
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "2027-01.jsonl"), JSON.stringify({ at: "2027-01-20T10:00:00Z", model: PRICED, in: 1_000_000, out: 0, cr: 0, cw: 0, cw1h: 0 }) + "\n");
		fs.writeFileSync(path.join(dir, "2027-02.jsonl"), JSON.stringify({ at: "2027-02-03T10:00:00Z", model: PRICED, in: 1000, out: 0, cr: 0, cw: 0, cw1h: 0 }) + "\n");
		server.saveLimit(null, "UTC");
		const s = server.spendingSummary({ now, lessons: false });
		assert.equal(s.month, "2027-02");
		assert.equal(s.pricedCalls, 1);
		assert.equal(s.resetsAt, "2027-03-01T00:00:00.000Z");
	});

	it("pauses priced and unknown models at the limit, never subscriptions", () => {
		server.saveLimit(0.01, "UTC");
		assert.equal(server.spendingRefusal(PRICED), null);
		server.recordSpend(PRICED, usage(1_000_000, 1_000_000));
		const message = server.spendingRefusal(PRICED);
		assert.match(message ?? "", /monthly AI spending limit of \$0\.01/);
		assert.match(message ?? "", /Settings → AI spending/);
		assert.notEqual(server.spendingRefusal(UNKNOWN), null);
		assert.equal(server.spendingRefusal(SUB), null);
		assert.equal(server.spendingRefusal("claude-code:claude-sonnet-5-6"), null, "Claude Code is billed by its own sign-in");
		server.recordSpend("claude-code:claude-sonnet-5-6", { ...usage(1000, 100), cacheWrite: 500, cacheWrite1h: 500 });
		assert.equal(server.spendingSummary({ lessons: false }).subscriptionCalls, 1);
		assert.equal(server.spendingSummary({ lessons: false }).state, "reached");
		server.saveLimit(null, null);
		assert.equal(server.spendingRefusal(PRICED), null);
		assert.equal(server.readLimit().timeZone, "UTC", "turning the limit off keeps the zone");
	});

	it("warns near the limit", () => {
		const one = dollarsOf(1_000_000, 0);
		server.saveLimit(Math.ceil(one / 0.85 * 100) / 100, "UTC");
		server.recordSpend(PRICED, usage(1_000_000, 0));
		assert.equal(server.spendingSummary({ lessons: false }).state, "near");
	});
});

describe("the meter on an engine's stream", () => {
	beforeEach(clean);
	after(() => meterMod.installSpendMeter(undefined));

	const message = (u: Usage): AssistantMessage => ({
		role: "assistant", api: "openai-responses", provider: "openai", model: "gpt-5", content: [{ type: "text", text: "hi" }],
		usage: u, stopReason: "stop", timestamp: Date.now(),
	} as AssistantMessage);
	const fakeStream = () => {
		let calls = 0;
		const fn = (() => {
			calls++;
			const s = createAssistantMessageEventStream();
			queueMicrotask(() => { const m = message(usage(1_000_000, 1_000_000)); s.push({ type: "done", reason: "stop", message: m } as AssistantMessageEvent); s.end(m); });
			return s;
		}) as unknown as import("@earendil-works/pi-ai").StreamFunction;
		return { fn, calls: () => calls };
	};

	it("counts each finished request, then refuses past the limit without calling the provider", async () => {
		meterMod.installSpendMeter({ refusal: (m) => server.spendingRefusal(m), record: (m, u) => server.recordSpend(m, u) });
		server.saveLimit(0.01, "UTC");
		const provider = fakeStream();
		const metered = meterMod.meteredStream(PRICED, provider.fn);
		const first = await metered({} as never, { messages: [] } as never).result();
		assert.equal(first.stopReason, "stop");
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(server.spendingSummary({ lessons: false }).pricedCalls, 1);
		const events: AssistantMessageEvent[] = [];
		const second = metered({ api: "openai-responses", provider: "openai", id: "gpt-5" } as never, { messages: [] } as never);
		for await (const e of second) events.push(e);
		assert.equal(provider.calls(), 1, "the paused request never reached the provider");
		const final = await second.result();
		assert.equal(final.stopReason, "error");
		assert.match(final.errorMessage ?? "", /spending limit/);
	});

	it("does nothing without a meter", async () => {
		meterMod.installSpendMeter(undefined);
		const provider = fakeStream();
		await meterMod.meteredStream(PRICED, provider.fn)({} as never, { messages: [] } as never).result();
		assert.equal(provider.calls(), 1);
		assert.equal(server.spendingSummary({ lessons: false }).pricedCalls, 0);
	});
});

describe("HTTP", () => {
	beforeEach(clean);
	it("saves and turns off the limit", async () => {
		const put = (body: unknown) => server.handleSpendingPut(new Request("http://x/api/spending", { method: "PUT", body: JSON.stringify(body) }));
		let res = await put({ monthlyUsd: "7.5", timeZone: "Asia/Jerusalem" });
		assert.equal(res.status, 200);
		let body = await res.json() as { summary: import("../src/core/spending.ts").SpendingSummary };
		assert.equal(body.summary.limit, 7.5);
		assert.equal(body.summary.timeZone, "Asia/Jerusalem");
		res = await put({ monthlyUsd: "nope" });
		assert.equal(res.status, 400);
		res = await put({ monthlyUsd: null });
		body = await res.json() as typeof body;
		assert.equal(body.summary.limit, null);
		const get = await server.handleSpendingGet(new Request("http://x/api/spending?tz=UTC")).json() as typeof body;
		assert.equal(get.summary.timeZone, "Asia/Jerusalem", "the saved zone wins over the browser's");
	});
});

describe("counting begins", () => {
	beforeEach(clean);
	it("adds this month's earlier lesson turns once", async () => {
		const { stores } = await import("../src/server/stores.ts");
		const chat = stores.chatStore.createChat("Fourier series");
		const id = (chat as { id: string }).id;
		stores.chatStore.appendTurnUsage(id, { id: "t1", messageId: "m1", at: new Date().toISOString(), model: PRICED, steps: [{ inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, reasoningTokens: 0 }] });
		server.startCounting();
		server.startCounting();
		const s = server.spendingSummary();
		assert.equal(s.pricedCalls, 1);
		assert.ok(s.countingSince);
		assert.equal(s.lessons[0]?.title, "Fourier series");
		assert.ok(Math.abs(s.lessons[0]!.dollars - dollarsOf(1_000_000, 0)) < 1e-9);
	});
});
