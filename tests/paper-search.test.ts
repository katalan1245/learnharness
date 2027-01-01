/** Search across papers (night plan D3): each PDF's text pulled out once and
 *  kept in the paper store, searched with the learner's highlights and
 *  notes — by the Papers list's box and by the teacher's paper_search. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-paper-search-"));
process.env.LH_DATA_DIR = path.join(root, "data");
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { unstable_doesMiddlewareMatch: doesProxyMatch } = await import("next/experimental/testing/server");
const { config } = await import("../proxy.ts");
const { quoteFilePath } = await import("../src/core/file-paths.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { applyPaperChange, formatPaperSearch, readPaperText, searchPapers, snippetAround, writePaperText } = await import("../src/store/papers.ts");
const { ensurePaperText } = await import("../src/server/paper-text.ts");
const { handlePaperList, handlePaperSearch, paperSearchSource } = await import("../src/server/papers.ts");
const { createPaperSearchTool } = await import("../src/agent/tools/paper-search.ts");
const { createTeacherTools } = await import("../src/agent/tools.ts");
const { splitHitLine } = await import("../components/papers/paper-client.ts");

const uploadsRoot = path.join(root, "data", "uploads");
const dataRoot = path.join(root, "data");
const dir = path.join(uploadsRoot, "2027-01-01-abc");
fs.mkdirSync(dir, { recursive: true });
const sample = path.join(dir, "sample.pdf");
fs.copyFileSync(new URL("./fixtures/sample-3page.pdf", import.meta.url), sample);
const other = path.join(dir, "other.pdf");
fs.writeFileSync(other, "%PDF-1.4 not really");
const cloud = { env: { LH_CLOUD: "1" } as unknown as NodeJS.ProcessEnv, uploadsRoot, dataRoot };
const rect = [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }];

describe("the matching line", () => {
	it("keeps a short line whole and marks the match", () => {
		assert.deepEqual(snippetAround("Force  equals mass", 7, 6), { line: "Force equals mass", match: { start: 6, length: 6 } });
	});

	it("cuts a long line around the match at word edges", () => {
		const long = `${"word ".repeat(60)}needle here ${"tail ".repeat(60)}`;
		const s = snippetAround(long, long.indexOf("needle"), 6);
		assert.ok(s.line.startsWith("…") && s.line.endsWith("…"));
		assert.ok(s.line.length <= 185, String(s.line.length));
		assert.equal(s.line.slice(s.match.start, s.match.start + s.match.length), "needle");
	});

	it("splits a hit for display without throwing on bad offsets", () => {
		assert.deepEqual(splitHitLine({ line: "a big cat", match: { start: 2, length: 3 } }), ["a ", "big", " cat"]);
		assert.deepEqual(splitHitLine({ line: "abc", match: { start: 9, length: 4 } }), ["abc", "", ""]);
	});
});

describe("kept text and search", () => {
	it("keeps a paper's text and forgets it when the file changes", () => {
		const f = path.join(dir, "changing.pdf");
		fs.writeFileSync(f, "%PDF-1 one");
		writePaperText(f, ["first page"], dataRoot);
		assert.deepEqual(readPaperText(f, dataRoot)?.pages, ["first page"]);
		fs.writeFileSync(f, "%PDF-1 a longer file");
		assert.equal(readPaperText(f, dataRoot), null);
	});

	it("finds text, highlights and notes, case-insensitively, with pages", () => {
		writePaperText(other, ["Nothing here", "The Attention mechanism\nweights tokens", ""], dataRoot);
		const added = applyPaperChange(other, { action: "add", page: 3, text: "cross attention", rects: rect, note: "ask about attention heads" }, dataRoot);
		assert.ok(!("error" in added));
		const [result] = searchPapers("ATTENTION", [{ path: other, name: "other.pdf" }], { dataRoot });
		assert.ok(result);
		assert.deepEqual(result.hits.map((h) => [h.kind, h.page, h.line]), [
			["highlight", 3, "cross attention"],
			["note", 3, "ask about attention heads"],
			["text", 2, "The Attention mechanism"],
		]);
		assert.equal(result.total, 3);
		assert.deepEqual(searchPapers("a", [{ path: other, name: "other.pdf" }], { dataRoot }), [], "too short");
		assert.deepEqual(searchPapers("zebra", [{ path: other, name: "other.pdf" }], { dataRoot }), []);
	});

	it("caps hits per paper but counts them all", () => {
		const many = path.join(dir, "many.pdf");
		fs.writeFileSync(many, "%PDF-1 many");
		writePaperText(many, Array.from({ length: 9 }, (_, i) => `loss on page ${i + 1}`), dataRoot);
		const [r] = searchPapers("loss", [{ path: many, name: "many.pdf" }], { dataRoot, perPaper: 3 });
		assert.equal(r?.hits.length, 3);
		assert.equal(r?.total, 9);
		assert.match(formatPaperSearch("loss", [r!]), /p\. 1: loss on page 1[\s\S]*…and 6 more/);
	});

	it("pulls text out of a real PDF once, even when asked twice at once", async () => {
		let calls = 0;
		const extract = async (p: string) => { calls++; const { convertPdf } = await import("../src/agent/subagents/pdf-ops.ts"); const c = await convertPdf(new Uint8Array(fs.readFileSync(p)), 100); return c.kind === "converted" ? c.pages.map((pg) => (pg.kind === "text" ? pg.markdown : "")) : []; };
		const [a, b] = await Promise.all([ensurePaperText(sample, { dataRoot, extract }), ensurePaperText(sample, { dataRoot, extract })]);
		assert.equal(calls, 1);
		assert.equal(a?.pages.length, 3);
		assert.match(b?.pages[1] ?? "", /force equals mass/i);
		await ensurePaperText(sample, { dataRoot, extract });
		assert.equal(calls, 1, "kept, not pulled out again");
	});

	it("keeps an unreadable PDF as empty text instead of retrying", async () => {
		const bad = path.join(dir, "bad.pdf");
		fs.writeFileSync(bad, "%PDF-1 broken");
		const text = await ensurePaperText(bad, { dataRoot, extract: async () => { throw new Error("broken"); } });
		assert.deepEqual(text?.pages, []);
	});
});

describe("the search route and the teacher's paper_search", () => {
	const chat = chatStore.createChat("Physics lesson");
	chatStore.saveMessages(chat.id, [{ role: "user", content: `read ${quoteFilePath(sample)} and ${quoteFilePath(other)}`, timestamp: Date.now() } as never]);
	const fresh = path.join(root, "data2");
	const options = { ...cloud, dataRoot: fresh };

	it("sits behind the sign-in proxy and is cloud mode only", async () => {
		assert.equal(doesProxyMatch({ config, url: "/api/papers/search?q=x" }), true);
		assert.equal((await handlePaperSearch(new Request("http://lh/api/papers/search?q=force"), { ...options, env: {} as NodeJS.ProcessEnv })).status, 404);
	});

	it("reads papers that have no kept text yet, then finds the line and its lesson", async () => {
		let reads = 0;
		const extract = async (p: string) => { reads++; return p === sample ? ["Calculus", "Physics page: force equals mass times acceleration", "Chemistry"] : ["nothing"]; };
		// Opening the list starts reading in the background.
		assert.equal(handlePaperList(new Request("http://lh/api/papers"), { ...options, extract }).status, 200);
		const res = await handlePaperSearch(new Request("http://lh/api/papers/search?q=Force%20equals"), { ...options, extract });
		assert.equal(res.status, 200);
		const body = await res.json() as { results: { path: string; chatId: string; hits: { page: number; line: string }[] }[]; pending: number };
		assert.equal(body.pending, 0);
		assert.equal(body.results.length, 1);
		assert.equal(body.results[0]!.path, sample);
		assert.equal(body.results[0]!.chatId, chat.id);
		assert.deepEqual(body.results[0]!.hits.map((h) => h.page), [2]);
		assert.equal(reads, 2, "each paper read once");
	});

	it("reports papers still being read when the wait runs out", async () => {
		const slow = { ...cloud, dataRoot: path.join(root, "data3"), searchBudgetMs: 20, extract: () => new Promise<string[]>((r) => setTimeout(() => r(["force"]), 300)) };
		const body = await (await handlePaperSearch(new Request("http://lh/api/papers/search?q=force"), slow)).json() as { pending: number };
		assert.ok(body.pending >= 1);
		const text = await paperSearchSource({ ...slow, searchBudgetMs: 2000 }).search("force");
		assert.match(text, new RegExp(`${sample.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n  - p\\. 1: force`));
	});

	it("the tool answers with the formatted search, and joins the teacher only when wired", async () => {
		const tool = createPaperSearchTool({ search: async (q) => `results for ${q}` });
		assert.match(JSON.stringify((await tool.execute("c1", { query: "softmax" } as never)).content), /results for softmax/);
		const base = { chatId: "c", chatStore, jobStore: {} as never, spawn: () => {} } as never;
		assert.equal("paper_search" in createTeacherTools(base), false);
		assert.equal("paper_search" in createTeacherTools({ ...(base as object), paperSearch: { search: async () => "" } } as never), true);
	});
});
