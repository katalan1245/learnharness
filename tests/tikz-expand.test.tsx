/** TikZ full screen (components/md-blocks.tsx): the corner button reads the
 * plugin's rendered SVG next to it, and nothing while it is still drawing. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { parseHTML } from "linkedom";
import { tikzSvgNear } from "../components/md-blocks.tsx";

const page = (inner: string) => parseHTML(`<div class="group/md"><div data-plugin-renderer="x">${inner}</div><div><button id="b"></button></div></div>`).document;

it("finds the drawn TikZ svg beside the corner", () => {
	const doc = page(`<div class="rich-code-blocks rich-code-blocks--rendered"><svg viewBox="0 0 10 10"><path d="M0 0"/></svg></div>`);
	const svg = tikzSvgNear(doc.getElementById("b")!);
	assert.ok(svg?.startsWith("<svg") && svg.includes("viewBox"));
});

it("returns null while the diagram is still drawing or shows its source", () => {
	const doc = page(`<div class="rich-code-blocks"><pre><code>\\draw (0,0);</code></pre></div>`);
	assert.equal(tikzSvgNear(doc.getElementById("b")!), null);
});
