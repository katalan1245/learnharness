import assert from "node:assert/strict";
import { it } from "node:test";
import type { LhViewMessage, Phase3 } from "../src/core";
import { buildSessionStructure, filterStructure, plainText } from "../components/session-structure-model";

const user = (id: string, text: string): LhViewMessage => ({ id, role: "user", parts: [{ type: "text", text }] });
const tutor = (id: string, parts: LhViewMessage["parts"]): LhViewMessage => ({ id, role: "assistant", parts });

it("plain text drops Markdown, math and links, and stays one short line", () => {
	assert.equal(plainText("**Bold** and [a link](http://x) with $x^2$\n\n> quoted"), "Bold and a link with x^2 quoted");
	assert.ok(plainText("word ".repeat(100)).endsWith("…"));
});

it("lists phases, headings in reading order, learner messages, questions with status, demos and problems", () => {
	const messages: LhViewMessage[] = [
		user("u1", "I want to learn **entropy**"),
		tutor("a1", [{ type: "text", id: "a1-t0", text: "Let me check what you know." }, { type: "tool-probe", toolCallId: "q1", state: "output-available", input: { question: "What is heat?" }, output: { kind: "probe", questionText: "What is heat?", dontKnow: true, answers: [], answeredAt: "" } }]),
		{ id: "h1", role: "user", parts: [{ type: "data-probe-handoff", data: null }] },
		tutor("a2", [{ type: "text", id: "a2-t0", text: "# Entropy\nEntropy counts arrangements.\n\n## Microstates\nMore text\n### A detail" },
			{ type: "tool-quiz", toolCallId: "q2", state: "output-available", input: { question: "Which has more?" }, output: { kind: "quiz", questionText: "Which has more?", dontKnow: false, correct: true, answers: [], answeredAt: "" } },
			{ type: "tool-quiz", toolCallId: "q3", state: "input-available", input: { question: "Pending one", options: [] } }]),
		{ id: "d1", role: "user", metadata: { subagentResult: { jobId: "j", kind: "demo", toolCallId: "t" } }, parts: [{ type: "text", text: "steer" }, { type: "data-subagent-artifact", data: { kind: "demo", result: { title: "Gas in a box", html: "<p>", tested: true } } }] },
	];
	const phases: Phase3[] = ["probe", "probe", "plan", "teach", "teach"];
	const outline = buildSessionStructure(messages, phases);
	assert.deepEqual(outline.map(phase => phase.phase), ["probe", "plan", "teach"]);
	assert.deepEqual(outline[0]!.items.map(item => [item.kind, item.text, item.status]), [
		["learner", "I want to learn entropy", undefined], ["prose", "Let me check what you know.", undefined], ["question", "What is heat?", "did not know"]]);
	assert.equal(outline[1]!.items.length, 0);
	assert.deepEqual(outline[1]!.target, { key: "phase:plan" });
	assert.deepEqual(outline[2]!.items.map(item => [item.kind, item.text, item.status]), [
		["heading", "Entropy", undefined], ["prose", "Entropy counts arrangements.", undefined], ["heading", "Microstates", undefined], ["subheading", "A detail", undefined],
		["question", "Which has more?", "correct"], ["question", "Pending one", "pending"], ["demo", "Gas in a box", undefined]]);
	assert.deepEqual(outline[2]!.items[2]!.target, { key: "part:a2-t0", heading: 1 });
	assert.deepEqual(outline[2]!.items[4]!.target, { key: "part:q2" });
	assert.deepEqual(outline[2]!.items[6]!.target, { key: "message:d1" });
	assert.deepEqual(outline[0]!.items[0]!.target, { key: "message:u1" });
});

it("practice sessions have no phases, and list their problems", () => {
	const outline = buildSessionStructure([tutor("a1", [{ type: "tool-problem", toolCallId: "p1", pluginProblem: { label: "Proof", input: { statement: "Prove $1+1=2$" } } as never }])]);
	assert.equal(outline.length, 1);
	assert.equal(outline[0]!.phase, undefined);
	assert.deepEqual(outline[0]!.items.map(item => [item.kind, item.text]), [["problem", "Prove 1+1=2"]]);
});

it("headings inside code blocks are not headings; streaming and errored questions are left out", () => {
	const outline = buildSessionStructure([tutor("a", [{ type: "text", id: "a-t0", text: "```\n# not a heading\n```" },
		{ type: "tool-quiz", toolCallId: "q", state: "input-streaming", input: { question: "half" } },
		{ type: "tool-quiz", toolCallId: "r", state: "output-error", input: { question: "failed" } }])], ["teach"]);
	assert.deepEqual(outline.flatMap(phase => phase.items), []);
});

it("filters keep the phases and only the chosen kinds", () => {
	const outline = buildSessionStructure([user("u", "hi"), tutor("a", [{ type: "text", id: "a-t0", text: "# Title\nBody" }])], ["probe", "teach"]);
	const filtered = filterStructure(outline, new Set(["heading"]));
	assert.deepEqual(filtered.map(phase => [phase.phase, phase.items.map(item => item.kind)]), [["probe", []], ["teach", ["heading"]]]);
});

it("a quoted file path reads as its file name", () => {
	assert.equal(plainText("Read `/data/uploads/2027/attention.pdf` and `C:\\notes\\x.pdf` please"), "Read attention.pdf and x.pdf please");
});
