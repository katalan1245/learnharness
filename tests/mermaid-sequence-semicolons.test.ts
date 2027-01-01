/**
 * Sequence diagrams treat ";" as a statement separator, so a literal
 * semicolon in a message broke the whole chart (components/mermaid-render.ts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { escapeSequenceSemicolons, renderMermaid } from "../components/mermaid-render.ts";

const LABEL = "containerd: pull the image; CNI: assign an IP";

function messages(chart: string): string[] {
	const result = renderMermaid(chart);
	assert.ok(result.svg !== null, result.error ?? "no svg");
	const { document } = parseHTML(`<html><body>${result.svg}</body></html>`);
	return [...document.querySelectorAll(".pele-edge-label")].map(n => n.textContent ?? "");
}

test("a message with a literal semicolon renders whole", () => {
	assert.deepEqual(messages(`sequenceDiagram\n  K->>K: ${LABEL}`), [LABEL]);
});

test("real separators, titles and entities survive the recovery", () => {
	const chart = ["sequenceDiagram", "  K->>A: start; title Overview", `  K->>K: ${LABEL}; A-->>K: registered #lt; 2`].join("\n");
	assert.deepEqual(messages(chart), ["start", LABEL, "registered < 2"]);
	const escaped = escapeSequenceSemicolons(chart)!;
	assert.ok(escaped.includes("#lt; 2") && escaped.includes("start; title"));
});

test("valid charts are left alone, and other diagram kinds never change", () => {
	assert.deepEqual(messages("sequenceDiagram\n  K->>A: start#59; check; A-->>K: ready"), ["start; check", "ready"]);
	assert.equal(escapeSequenceSemicolons("flowchart LR\n  A-->B; B-->C"), null);
	assert.equal(escapeSequenceSemicolons("sequenceDiagram\n  Note over K: one; two"), null, "only messages, not notes");
});

test("a chart that stays broken keeps its original error", () => {
	const chart = `sequenceDiagram\n  K->>K: ${LABEL}\n  K ??? A`;
	const result = renderMermaid(chart);
	assert.equal(result.svg, null);
	assert.ok(result.error);
});
