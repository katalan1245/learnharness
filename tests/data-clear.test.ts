/** Clear all data (docs/archive/round2-plan.md part B): exactly the learning-data
 *  folders are emptied; settings, keys, plugins and graph display settings
 *  survive; the route needs DELETE and passes the API access checks. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-clear-"));
const data = path.join(root, "data");
const authFile = path.join(root, "auth.json");
process.env.LH_DATA_DIR = data;
process.env.LH_AUTH_FILE = authFile;
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { CLEARED_FOLDERS, clearLearningData, dataCounts, handleDataClear, handleDataCounts } = await import("../src/server/data-clear.ts");
const { subscribe } = await import("../src/core/events.ts");
const { registerTurn, unregisterTurn } = await import("../src/server/turn-runs.ts");

function write(relative: string, text = "{}") {
	const file = path.join(data, relative);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
}

function seed() {
	fs.rmSync(data, { recursive: true, force: true });
	write("chats/chat_a.json");
	write("chats/chat_b.json");
	write("courses/course_a.json");
	write("graph/nodes.jsonl", '{"id":"n1"}\n{"id":"n2"}\n{"id":"n3"}\n');
	write("graph/source-organization.json");
	write("graph/render-settings.json", '{"labels":"always"}');
	write("jobs/job_a.json", JSON.stringify({ id: "job_a", chatId: "chat_a", status: "done", createdAt: "", updatedAt: "" }));
	write("uploads/u1/paper.pdf", "%PDF");
	write("uploads/u2/notes.txt", "notes");
	write("uploads/u2/.big.pdf.part", "partial");
	write("papers/p1.json");
	write("debug/provider-events/chat_a.jsonl");
	write("progress/study-time.json");
	write("video-notes/chat_a.json");
	write("reminders/devices.json");
	write("settings.json", '{"version":1}');
	write("prompts/system-prompt.md", "custom");
	write("themes/mine.json");
	write("plugins/x/manifest.json");
	write("core-plugin-data/x.json");
	fs.writeFileSync(authFile, '{"OPENAI_API_KEY":"k"}');
}

// No desktop secret is set, so the API check runs in browser-only mode:
// same-host requests pass, cross-site writes are refused.
const request = (method: string, body?: unknown) => new Request("http://localhost:3000/api/data/clear", {
	method,
	headers: { host: "localhost:3000", "content-type": "application/json" },
	body: body === undefined ? undefined : JSON.stringify(body),
});

describe("clear all data", () => {
	beforeEach(seed);

	it("counts what will be deleted", () => {
		assert.deepEqual(dataCounts(data), { sessions: 2, courses: 1, graphEntries: 3, papers: 1, files: 2 });
	});

	it("empties exactly the learning-data folders and keeps the rest", async () => {
		const events: string[] = [];
		const off = subscribe((event) => events.push(event.type));
		const deleted = await clearLearningData({ root: data, settleTimeoutMs: 0 });
		off();
		assert.equal(deleted.sessions, 2);
		for (const folder of CLEARED_FOLDERS) {
			const left = fs.readdirSync(path.join(data, folder));
			assert.deepEqual(left, folder === "graph" ? ["render-settings.json"] : [], folder);
		}
		assert.equal(fs.readFileSync(path.join(data, "graph/render-settings.json"), "utf8"), '{"labels":"always"}');
		for (const kept of ["settings.json", "prompts/system-prompt.md", "themes/mine.json", "plugins/x/manifest.json", "core-plugin-data/x.json", "reminders/devices.json"]) {
			assert.ok(fs.existsSync(path.join(data, kept)), kept);
		}
		assert.equal(fs.readFileSync(authFile, "utf8"), '{"OPENAI_API_KEY":"k"}');
		assert.deepEqual(dataCounts(data), { sessions: 0, courses: 0, graphEntries: 0, papers: 0, files: 0 });
		for (const type of ["chats-changed", "jobs-changed", "sources-changed", "courses-changed"]) assert.ok(events.includes(type), type);
	});

	it("stops running turns before deleting", async () => {
		let aborted = false;
		const handle = { abort: () => { aborted = true; unregisterTurn("chat_a"); } } as unknown as Parameters<typeof registerTurn>[1];
		registerTurn("chat_a", handle);
		await clearLearningData({ root: data, settleTimeoutMs: 1000 });
		assert.equal(aborted, true);
		assert.deepEqual(fs.readdirSync(path.join(data, "chats")), []);
	});

	it("the route refuses without DELETE and clears with it", async () => {
		const counts = await handleDataCounts(request("GET"), { root: data }).json() as { counts: { sessions: number } };
		assert.equal(counts.counts.sessions, 2);
		for (const body of [undefined, {}, { confirm: "delete" }, { confirm: "yes" }]) {
			const response = await handleDataClear(request("POST", body), { root: data, settleTimeoutMs: 0 });
			assert.equal(response.status, 400);
		}
		assert.equal(dataCounts(data).sessions, 2);
		const response = await handleDataClear(request("POST", { confirm: "DELETE" }), { root: data, settleTimeoutMs: 0 });
		assert.equal(response.status, 200);
		assert.equal(dataCounts(data).sessions, 0);
	});

	it("the route refuses cross-site and signed-out requests", async () => {
		const crossSite = new Request("http://localhost:3000/api/data/clear", {
			method: "POST",
			headers: { host: "localhost:3000", origin: "https://evil.example", "content-type": "application/json" },
			body: JSON.stringify({ confirm: "DELETE" }),
		});
		assert.equal((await handleDataClear(crossSite, { root: data })).status, 403);
		process.env.LH_CLOUD = "1";
		try {
			const signedOut = await handleDataClear(request("POST", { confirm: "DELETE" }), { root: data });
			assert.ok(signedOut.status === 401 || signedOut.status === 403, String(signedOut.status));
		} finally {
			delete process.env.LH_CLOUD;
		}
		assert.equal(dataCounts(data).sessions, 2);
	});
});
