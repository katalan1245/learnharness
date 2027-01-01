/** The paper reader's server side (docs/archive/paper-reader-plan.md). */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { unstable_doesMiddlewareMatch as unstable_doesProxyMatch } from "next/experimental/testing/server";
import { config } from "../proxy.ts";
import { quoteFilePath } from "../src/core/file-paths.ts";
import { applyPaperChange, formatPaperNotes, isServablePaper, learnerTextsOf, pdfPathsIn, readPaperState } from "../src/store/papers.ts";
import { handlePaperFile, handlePaperState } from "../src/server/papers.ts";
import { createPaperNotesTool } from "../src/agent/tools/paper-notes.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-papers-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const uploadsRoot = path.join(root, "uploads");
const dataRoot = path.join(root, "data");
fs.mkdirSync(path.join(uploadsRoot, "2026-12-18-abc"), { recursive: true });
const paper = path.join(uploadsRoot, "2026-12-18-abc", "attention.pdf");
fs.writeFileSync(paper, "%PDF-1.4 test bytes");
const notPdf = path.join(uploadsRoot, "2026-12-18-abc", "notes.txt");
fs.writeFileSync(notPdf, "x");
const outside = path.join(root, "outside.pdf");
fs.writeFileSync(outside, "%PDF");
const link = path.join(uploadsRoot, "2026-12-18-abc", "escape.pdf");
fs.symlinkSync(outside, link);

const cloud = { env: { LH_CLOUD: "1" } as unknown as NodeJS.ProcessEnv, uploadsRoot, dataRoot };
const rect = [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }];

describe("which files the reader may open", () => {
	it("only existing .pdf files inside uploads, no traversal or symlink out", () => {
		assert.equal(isServablePaper(paper, uploadsRoot), true);
		assert.equal(isServablePaper(notPdf, uploadsRoot), false);
		assert.equal(isServablePaper(outside, uploadsRoot), false);
		assert.equal(isServablePaper(link, uploadsRoot), false);
		assert.equal(isServablePaper(path.join(uploadsRoot, "2026-12-18-abc", "..", "..", "outside.pdf"), uploadsRoot), false);
		assert.equal(isServablePaper(path.join(uploadsRoot, "missing.pdf"), uploadsRoot), false);
		assert.equal(isServablePaper("attention.pdf", uploadsRoot), false);
		assert.equal(isServablePaper(undefined, uploadsRoot), false);
	});

	it("every /api/papers route sits behind the sign-in proxy", () => {
		for (const url of ["/api/papers", "/api/papers/file?path=x", "/api/papers/state"]) {
			assert.equal(unstable_doesProxyMatch({ config, url }), true, url);
		}
	});
});

describe("the file route", () => {
	it("streams the PDF and refuses everything else", async () => {
		const ok = handlePaperFile(new Request(`http://lh/api/papers/file?path=${encodeURIComponent(paper)}`), cloud);
		assert.equal(ok.status, 200);
		assert.equal(ok.headers.get("content-type"), "application/pdf");
		assert.equal(await ok.text(), "%PDF-1.4 test bytes");
		for (const p of [notPdf, outside, link]) {
			assert.equal(handlePaperFile(new Request(`http://lh/api/papers/file?path=${encodeURIComponent(p)}`), cloud).status, 404, p);
		}
		assert.equal(handlePaperFile(new Request("http://lh/api/papers/file"), cloud).status, 404);
	});

	it("is cloud mode only", () => {
		const local = handlePaperFile(new Request(`http://lh/api/papers/file?path=${encodeURIComponent(paper)}`), { ...cloud, env: {} as unknown as NodeJS.ProcessEnv });
		assert.equal(local.status, 404);
	});
});

describe("saved state: last page, highlights, notes", () => {
	it("starts empty, then keeps the page and highlights", () => {
		assert.deepEqual(readPaperState(paper, dataRoot).highlights, []);
		const paged = applyPaperChange(paper, { action: "page", page: 7 }, dataRoot);
		assert.ok(!("error" in paged) && paged.lastPage === 7);
		const added = applyPaperChange(paper, { action: "add", page: 3, text: "  scaled dot-product attention ", rects: rect, note: "why sqrt(d)?" }, dataRoot);
		assert.ok(!("error" in added));
		const h = added.highlights[0]!;
		assert.equal(h.text, "scaled dot-product attention");
		assert.equal(h.note, "why sqrt(d)?");
		const renoted = applyPaperChange(paper, { action: "note", id: h.id, note: "" }, dataRoot);
		assert.ok(!("error" in renoted) && renoted.highlights[0]!.note === undefined, "an empty note removes it");
		const state = readPaperState(paper, dataRoot);
		assert.equal(state.lastPage, 7);
		assert.equal(state.highlights.length, 1);
		const deleted = applyPaperChange(paper, { action: "delete", id: h.id }, dataRoot);
		assert.ok(!("error" in deleted) && deleted.highlights.length === 0);
	});

	it("refuses malformed changes", () => {
		for (const change of [
			null, { action: "page", page: 0 }, { action: "page", page: 1.5 },
			{ action: "add", page: 1, text: "", rects: rect },
			{ action: "add", page: 1, text: "x", rects: [] },
			{ action: "add", page: 1, text: "x", rects: [{ x: 3, y: 0, w: 1, h: 1 }] },
			{ action: "add", page: 1, text: "x".repeat(5000), rects: rect },
			{ action: "note", id: "hl_missing", note: "n" },
			{ action: "delete", id: "hl_missing" },
			{ action: "rename" },
		]) {
			assert.ok("error" in applyPaperChange(paper, change, dataRoot), JSON.stringify(change));
		}
	});

	it("the state route reads and writes only servable papers", async () => {
		const post = (body: unknown) => handlePaperState(new Request("http://lh/api/papers/state", { method: "POST", body: JSON.stringify(body) }), cloud);
		assert.equal((await post({ path: paper, change: { action: "page", page: 2 } })).status, 200);
		assert.equal((await post({ path: outside, change: { action: "page", page: 2 } })).status, 404);
		assert.equal((await post({ path: paper, change: { action: "page", page: -1 } })).status, 400);
		const got = await handlePaperState(new Request(`http://lh/api/papers/state?path=${encodeURIComponent(paper)}`), cloud);
		assert.equal(((await got.json()) as { lastPage: number }).lastPage, 2);
	});
});

describe("finding papers in lessons, and the teacher's paper_notes", () => {
	const messages = [
		{ role: "user", content: `read this ${quoteFilePath(paper)} and ${quoteFilePath(notPdf)}` },
		{ role: "assistant", content: [{ type: "text", text: quoteFilePath(outside) }] },
		{ role: "user", content: [{ type: "text", text: `again ${quoteFilePath(paper)}` }] },
	];

	it("lists each uploaded PDF the learner attached, once", () => {
		assert.deepEqual(pdfPathsIn(learnerTextsOf(messages), uploadsRoot), [paper]);
	});

	it("formats highlights by page with notes", () => {
		const text = formatPaperNotes({ version: 1, path: paper, highlights: [
			{ id: "b", page: 5, text: "later", rects: rect, createdAt: "2", updatedAt: "2" },
			{ id: "a", page: 2, text: "first", rects: rect, note: "check this", createdAt: "1", updatedAt: "1" },
		], updatedAt: "" });
		assert.equal(text, 'attention.pdf (2 highlights):\n- p. 2: "first"\n  Note: check this\n- p. 5: "later"');
		assert.equal(formatPaperNotes({ version: 1, path: paper, highlights: [], updatedAt: "" }), "attention.pdf: no highlights yet.");
	});

	it("paper_notes answers only for this lesson's PDFs", async () => {
		const none = await createPaperNotesTool({ attached: () => [], notes: () => "" }).execute("c1", {} as never);
		assert.match(JSON.stringify(none.content), /No PDFs are attached/);
		const tool = createPaperNotesTool({ attached: () => [paper], notes: (p) => `notes for ${path.basename(p)}` });
		assert.match(JSON.stringify((await tool.execute("c2", {} as never)).content), /notes for attention\.pdf/);
		assert.match(JSON.stringify((await tool.execute("c3", { path: outside } as never)).content), /not attached in this lesson/);
	});
});
