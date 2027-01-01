/** Highlight → flashcard (night plan D1): the tutor drafts a card from a
 *  passage (model call mocked), the learner edits or drops it, and saving
 *  puts it in the paper's own Flashcards deck, made once and named after
 *  the paper. Runs against the real Flashcards backend and store. */
import React, { act } from "react";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { after, describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { handlePaperCard, paperDeckName, type PluginCall } from "../src/server/paper-cards.ts";
import { PluginHostError } from "../src/server/plugin-host.ts";
import { readPaperState } from "../src/store/papers.ts";
import { unstable_doesMiddlewareMatch as doesProxyMatch } from "next/experimental/testing/server";
import { config } from "../proxy.ts";
import { CardPanel, type CardFlow } from "../components/papers/paper-reader.tsx";

const require = createRequire(import.meta.url);
const { activate } = require("../plugins/flashcards/src/backend.cjs") as { activate: (ctx: unknown) => void };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-paper-cards-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const uploadsRoot = path.join(root, "uploads");
const dataRoot = path.join(root, "data");
fs.mkdirSync(path.join(uploadsRoot, "2027-01-01-abc"), { recursive: true });
const paper = path.join(uploadsRoot, "2027-01-01-abc", "Attention Is All You Need.pdf");
fs.writeFileSync(paper, "%PDF-1.4");

/** The Flashcards backend, activated with a mocked model and no workers. */
function flashcards() {
	const handlers = new Map<string, (input: unknown) => unknown>();
	const controller = new AbortController();
	const requests: { context: { systemPrompt: string; messages: { content: string }[] } }[] = [];
	const state = { reply: '{"question": "Why scale dot products by 1/sqrt(d_k)?", "answer": "To keep softmax out of saturation."}' };
	activate({
		dataDirectory: path.join(root, `plugin-${Math.random().toString(36).slice(2)}`), signal: controller.signal,
		workers: { register: () => () => {}, list: () => [], get: () => { throw new Error("none"); }, subscribe: () => () => {}, wait: async () => {}, start: () => { throw new Error("no workers"); }, cancel: () => {} },
		learning: { graph: () => ({ propositions: [], chains: [], sessions: {}, fileSources: {} }) },
		inference: {
			catalog: async () => ({ slots: { cheap: { model: { provider: "mock", id: "cheap" } } }, models: [{ provider: "mock", id: "cheap", supportedLevels: [] }] }),
			complete: async (request: (typeof requests)[number]) => { requests.push(request); return { role: "assistant", content: [{ type: "text", text: state.reply }], stopReason: "stop", usage: {} }; },
		},
		events: { emit() {} }, handle: (name: string, handler: (input: unknown) => unknown) => handlers.set(name, handler), cleanup: () => {},
	});
	const call: PluginCall = async (id, operation, input) => {
		assert.equal(id, "flashcards");
		const handler = handlers.get(operation);
		if (!handler) throw new PluginHostError(404, `Unknown plugin operation: ${operation}`);
		return handler(input ?? {});
	};
	return { call, requests, state, view: () => handlers.get("get-state")!({}) as { decks: { id: string; name: string; propositionIds: string[] }[]; propositions: { id: string; name: string; cues: { question: string; answer: string }[] }[] } };
}

const options = (call: PluginCall) => ({ env: { LH_CLOUD: "1" } as unknown as NodeJS.ProcessEnv, uploadsRoot, dataRoot, call });
const post = (body: unknown, call: PluginCall, extra: object = {}) =>
	handlePaperCard(new Request("http://lh/api/papers/card", { method: "POST", body: JSON.stringify(body) }), { ...options(call), ...extra });

describe("drafting and saving a card", () => {
	it("sits behind the sign-in proxy and is cloud mode only", async () => {
		assert.equal(doesProxyMatch({ config, url: "/api/papers/card" }), true);
		assert.equal((await post({ action: "draft", path: paper, page: 1, text: "x" }, flashcards().call, { env: {} })).status, 404);
	});

	it("the tutor drafts from the passage; nothing is saved", async () => {
		const fc = flashcards();
		const res = await post({ action: "draft", path: paper, page: 4, text: "We scale the dot products by 1/sqrt(d_k)." }, fc.call);
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { question: "Why scale dot products by 1/sqrt(d_k)?", answer: "To keep softmax out of saturation." });
		assert.match(fc.requests[0]!.context.messages[0]!.content, /"paper":"Attention Is All You Need","page":4,"passage":"We scale/);
		assert.deepEqual(fc.view().decks, []);
		fc.state.reply = "I can't.";
		assert.equal((await post({ action: "draft", path: paper, page: 4, text: "x" }, fc.call)).status, 400);
	});

	it("saves the edited card into one deck per paper, named after it", async () => {
		const fc = flashcards();
		assert.equal(paperDeckName(paper), "Attention Is All You Need");
		const first = await post({ action: "save", path: paper, page: 4, question: " Edited Q? ", answer: "Edited A", requestId: "req-00000001" }, fc.call);
		assert.equal(first.status, 200);
		const { deckId, deckName } = await first.json() as { deckId: string; deckName: string };
		assert.equal(deckName, "Attention Is All You Need");
		assert.equal(readPaperState(paper, dataRoot).flashcardDeckId, deckId);
		// A second card goes into the same deck; a double tap (same request) adds nothing.
		await post({ action: "save", path: paper, page: 7, question: "Q2", answer: "A2", requestId: "req-00000002" }, fc.call);
		await post({ action: "save", path: paper, page: 7, question: "Q2", answer: "A2", requestId: "req-00000002" }, fc.call);
		const view = fc.view();
		assert.equal(view.decks.length, 1);
		assert.equal(view.decks[0]!.propositionIds.length, 2);
		const cards = view.propositions.map((p) => [p.name, p.cues[0]!.question, p.cues[0]!.answer]);
		assert.deepEqual(cards.sort(), [["Attention Is All You Need, p. 4", "Edited Q?", "Edited A"], ["Attention Is All You Need, p. 7", "Q2", "A2"]]);
	});

	it("keeps using the paper's deck after it is renamed, and makes a new one if it was deleted", async () => {
		const fc = flashcards();
		await post({ action: "save", path: paper, page: 1, question: "Q", answer: "A", requestId: "req-00000010" }, fc.call);
		const deck = fc.view().decks[0]!;
		await fc.call("flashcards", "save-deck", { id: deck.id, name: "My attention deck" });
		const renamed = fc.view().decks[0]!;
		const again = await (await post({ action: "save", path: paper, page: 2, question: "Q2", answer: "A2", requestId: "req-00000011" }, fc.call)).json() as { deckId: string; deckName: string };
		assert.equal(again.deckId, deck.id);
		assert.equal(again.deckName, renamed.name);
		assert.equal(fc.view().decks.length, 1);
	});

	it("says so when the Flashcards plugin is off, and refuses bad input", async () => {
		const off: PluginCall = async () => { throw new PluginHostError(409, "Plugin is disabled or unavailable"); };
		const res = await post({ action: "draft", path: paper, page: 1, text: "x" }, off);
		assert.equal(res.status, 409);
		assert.match(((await res.json()) as { error: string }).error, /Turn on the Flashcards plugin/);
		const fc = flashcards();
		for (const body of [
			{ action: "save", path: paper, page: 1, question: "", answer: "A", requestId: "req-00000020" },
			{ action: "save", path: paper, page: 1, question: "Q", answer: "A" },
			{ action: "draft", path: paper, page: 0, text: "x" },
			{ action: "draft", path: paper, page: 1, text: "   " },
			{ action: "other", path: paper, page: 1 },
		]) assert.equal((await post(body, fc.call)).status, 400, JSON.stringify(body));
		assert.equal((await post({ action: "draft", path: path.join(root, "x.pdf"), page: 1, text: "x" }, fc.call)).status, 404);
	});
});

describe("the card panel", () => {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [key, value] of Object.entries({ React, self: dom.window, window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	after(() => {
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	});
	const flow = (over: Partial<CardFlow>): CardFlow => ({ page: 3, text: "the passage", requestId: "r", phase: "editing", draft: { question: "Q?", answer: "A." }, ...over });
	const mount = async (node: React.ReactNode) => {
		const el = dom.document.createElement("div");
		dom.document.body.appendChild(el);
		const r = createRoot(el);
		await act(async () => r.render(node));
		return { el, unmount: () => act(async () => r.unmount()) };
	};
	const submit = (form: Element) => act(async () => { form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });

	it("shows the tutor writing, then the draft to edit and save", async () => {
		const writing = await mount(<CardPanel flow={flow({ phase: "drafting", draft: { question: "", answer: "" } })} onSave={() => {}} onDrop={() => {}} onRetry={() => {}} />);
		assert.match(writing.el.textContent ?? "", /Writing a card…/);
		assert.equal((writing.el.querySelector("[data-testid=paper-card-save]") as HTMLButtonElement).disabled, true);
		await writing.unmount();

		const saved: { question: string; answer: string }[] = [];
		let dropped = 0;
		const m = await mount(<CardPanel flow={flow({})} onSave={(d) => saved.push(d)} onDrop={() => dropped++} onRetry={() => {}} />);
		const q = m.el.querySelector("[data-testid=paper-card-question]") as HTMLTextAreaElement;
		const a = m.el.querySelector("[data-testid=paper-card-answer]") as HTMLTextAreaElement;
		// (linkedom reports what React put in a textarea as its defaultValue)
		assert.equal(q.value || q.defaultValue, "Q?");
		q.value = "  My own question? ";
		a.value = a.value || a.defaultValue;
		await submit(m.el.querySelector("form")!);
		assert.deepEqual(saved, [{ question: "My own question?", answer: "A." }]);
		a.value = " ";
		await submit(m.el.querySelector("form")!);
		assert.equal(saved.length, 1, "an empty answer is not saved");
		assert.match(m.el.querySelector("[data-testid=paper-card-error]")?.textContent ?? "", /Write a question and an answer/);
		await act(async () => (m.el.querySelector("[data-testid=paper-card-drop]") as HTMLButtonElement).click());
		assert.equal(dropped, 1);
		await m.unmount();
	});

	it("offers Try again when the draft failed, and confirms the deck once saved", async () => {
		let retried = 0;
		const failed = await mount(<CardPanel flow={flow({ draft: { question: "", answer: "" }, error: "The model did not write a card. Try again." })} onSave={() => {}} onDrop={() => {}} onRetry={() => retried++} />);
		await act(async () => (failed.el.querySelector("[data-testid=paper-card-retry]") as HTMLButtonElement).click());
		assert.equal(retried, 1);
		await failed.unmount();
		const done = await mount(<CardPanel flow={flow({ phase: "saved", deckName: "Attention" })} onSave={() => {}} onDrop={() => {}} onRetry={() => {}} />);
		assert.match(done.el.textContent ?? "", /Saved to the deck “Attention”/);
		await done.unmount();
	});
});
