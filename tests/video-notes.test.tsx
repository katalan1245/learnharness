/** Video notes (night plan D2): "Note" pauses the video and keeps its time
 *  with the learner's text; notes list under the video, a tap jumps there,
 *  they persist with the lesson, and the teacher reads them (video_notes). */
import React, { act } from "react";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-video-notes-"));
process.env.LH_DATA_DIR = path.join(root, "data");
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");
after(() => fs.rmSync(root, { recursive: true, force: true }));

const { chatStore } = await import("../src/store/chats.ts");
const { applyVideoNoteChange, deleteVideoNotes, formatVideoNotes, readVideoNotes, videoClock } = await import("../src/store/video-notes.ts");
const { handleVideoNotes, lessonHasVideo, lessonVideos, videoNotesFor } = await import("../src/server/video-notes.ts");
const { createVideoNotesTool } = await import("../src/agent/tools/video-notes.ts");
const { createTeacherTools } = await import("../src/agent/tools.ts");
const { buildSubagentSteer } = await import("../src/core/contracts/jobs.ts");
const { videoEmbedUrl, VideoOutputCard } = await import("../components/artifacts/video-card.tsx");
const { ChatActionsContext } = await import("../components/chat.tsx");

const dataRoot = path.join(root, "notes-only");
const result = {
	topic: "Fourier", videoId: "r6sGWTCMz2k", title: "But what is a Fourier series?", channel: "3b1b", durationSeconds: 1500,
	start: 263, end: 562, why: "Shows the circles", summary: "", captions: "used" as const,
};
const steer = buildSubagentSteer({ id: "job_v1", kind: "video", toolCallId: "call_v1" }, result as never);
const chat = chatStore.createChat("Fourier lesson");
chatStore.saveMessages(chat.id, [{ role: "user", content: "teach me", timestamp: 1 } as never, steer as never]);

describe("the notes store", () => {
	const isVideo = (id: string) => id === steer.id;

	it("adds notes in time order and deletes them", () => {
		const a = applyVideoNoteChange(chat.id, { action: "add", messageId: steer.id, seconds: 312.44, text: "  circles add up  " }, isVideo, dataRoot);
		assert.ok(!("error" in a));
		const b = applyVideoNoteChange(chat.id, { action: "add", messageId: steer.id, seconds: 270, text: "start" }, isVideo, dataRoot);
		assert.ok(!("error" in b));
		const notes = readVideoNotes(chat.id, dataRoot).notes;
		assert.deepEqual(notes.map((n) => [n.seconds, n.text]), [[270, "start"], [312.4, "circles add up"]]);
		const removed = applyVideoNoteChange(chat.id, { action: "delete", id: notes[0]!.id }, isVideo, dataRoot);
		assert.ok(!("error" in removed) && removed.notes.length === 1);
	});

	it("refuses notes that aren't on one of this lesson's videos, or are malformed", () => {
		const bad = [
			{ action: "add", messageId: "other", seconds: 1, text: "x" },
			{ action: "add", messageId: steer.id, seconds: -1, text: "x" },
			{ action: "add", messageId: steer.id, seconds: Number.NaN, text: "x" },
			{ action: "add", messageId: steer.id, seconds: 1, text: "   " },
			{ action: "delete", id: "nope" },
			{ action: "edit" },
			null,
		];
		for (const change of bad) assert.ok("error" in applyVideoNoteChange(chat.id, change, isVideo, dataRoot), JSON.stringify(change));
		assert.ok("error" in applyVideoNoteChange("../escape", { action: "add", messageId: steer.id, seconds: 1, text: "x" }, isVideo, dataRoot));
	});

	it("goes with the lesson", () => {
		deleteVideoNotes(chat.id, dataRoot);
		assert.deepEqual(readVideoNotes(chat.id, dataRoot).notes, []);
	});

	it("formats notes for the teacher, per video", () => {
		assert.equal(videoClock(3725), "1:02:05");
		const text = formatVideoNotes([{ messageId: "m1", title: "A" }, { messageId: "m2", title: "B" }], {
			version: 1, chatId: "c", notes: [{ id: "n", messageId: "m1", seconds: 75, text: "why epicycles?", createdAt: "" }],
		});
		assert.equal(text, '"A" (1 note):\n- at 1:15: why epicycles?\n\n"B": no notes.');
		assert.equal(formatVideoNotes([], { version: 1, chatId: "c", notes: [] }), "No videos in this lesson yet.");
	});
});

describe("the route and the teacher's video_notes", () => {
	const post = (change: unknown, id = chat.id) => handleVideoNotes(id, new Request("http://lh/x", { method: "POST", body: JSON.stringify({ change }) }));

	it("finds the lesson's videos", () => {
		assert.deepEqual(lessonVideos(chatStore.getChat(chat.id)!.messages), [{ messageId: steer.id, title: result.title }]);
		assert.equal(lessonHasVideo(chat.id), true);
		const plain = chatStore.createChat("No video");
		assert.equal(lessonHasVideo(plain.id), false);
	});

	it("saves on the server with the lesson and reads back", async () => {
		assert.equal((await post({ action: "add", messageId: steer.id, seconds: 300, text: "the key step" })).status, 200);
		assert.equal((await post({ action: "add", messageId: "steer_nope", seconds: 1, text: "x" })).status, 400);
		assert.equal((await post({ action: "add", messageId: steer.id, seconds: 1, text: "x" }, "chat_missing")).status, 404);
		const got = await (await handleVideoNotes(chat.id, new Request("http://lh/x"))).json() as { notes: { text: string }[] };
		assert.deepEqual(got.notes.map((n) => n.text), ["the key step"]);
	});

	it("the teacher reads them, and gets the tool only in a lesson with a video", async () => {
		const tool = createVideoNotesTool(videoNotesFor(chat.id));
		assert.match(JSON.stringify((await tool.execute("c1", {} as never)).content), /at 5:00: the key step/);
		const base = { chatId: chat.id, chatStore, jobStore: {} as never, spawn: () => {} } as never;
		assert.equal("video_notes" in createTeacherTools(base), false);
		assert.equal("video_notes" in createTeacherTools({ ...(base as object), videoNotes: videoNotesFor(chat.id) } as never), true);
	});

	it("the player is open to the IFrame API", () => {
		assert.equal(new URL(videoEmbedUrl(result)).searchParams.get("enablejsapi"), "1");
	});
});

describe("the Note button and the list", () => {
	it("pauses, keeps the time with the text, lists the note, and jumps on a tap", async () => {
		const dom = parseHTML("<html><head></head><body><div id='root'></div></body></html>");
		const calls: string[] = [];
		let now = 431.7;
		class Player {
			constructor(_el: unknown, options: { events?: { onReady?: () => void } }) { setTimeout(() => options.events?.onReady?.(), 0); }
			getCurrentTime() { return now; }
			pauseVideo() { calls.push("pause"); }
			playVideo() { calls.push("play"); }
			seekTo(s: number) { calls.push(`seek ${s}`); now = s; }
			destroy() {}
		}
		(dom.window as unknown as { YT: unknown }).YT = { Player };
		const previous = new Map<string, PropertyDescriptor | undefined>();
		const fetchImpl = async (url: string, init?: RequestInit) => {
			const id = decodeURIComponent(/\/api\/chats\/([^/]+)\/video-notes/.exec(url)![1]!);
			return handleVideoNotes(id, new Request(`http://lh${url}`, init));
		};
		for (const [key, value] of Object.entries({
			React, self: dom.window, window: dom.window, document: dom.document, navigator: dom.window.navigator,
			Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
			HTMLInputElement: dom.window.HTMLInputElement, HTMLTextAreaElement: dom.window.HTMLTextAreaElement, IS_REACT_ACT_ENVIRONMENT: true, fetch: fetchImpl,
		})) {
			previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
			Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
		}
		const reactRoot = createRoot(dom.document.getElementById("root")!);
		const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
		try {
			await act(async () => reactRoot.render(
				<ChatActionsContext.Provider value={{ chatId: chat.id, syncFromServer: async () => {}, sendText: () => {}, openSetup: () => {} }}>
					<VideoOutputCard output={result} messageId={steer.id} />
				</ChatActionsContext.Provider>,
			));
			await settle();
			// The note saved through the route earlier is listed already.
			assert.deepEqual([...document.querySelectorAll("[data-testid=video-note-time]")].map((e) => e.textContent), ["5:00"]);
			await act(async () => (document.querySelector("[data-testid=video-note-button]") as HTMLButtonElement).click());
			assert.deepEqual(calls, ["pause"]);
			const editor = document.querySelector("[data-testid=video-note-editor]");
			assert.ok(editor);
			assert.match(editor.textContent ?? "", /Note at 7:11/);
			const input = document.querySelector("[data-testid=video-note-input]") as HTMLTextAreaElement;
			// An empty note is not saved.
			await act(async () => (editor as HTMLFormElement).dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
			assert.ok(document.querySelector("[data-testid=video-note-editor]"));
			input.value = "aha: phase";
			await act(async () => (editor as HTMLFormElement).dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
			await settle();
			assert.equal(document.querySelector("[data-testid=video-note-editor]") === null, true, "the editor closes");
			assert.deepEqual([...document.querySelectorAll("[data-testid=video-note-time]")].map((e) => e.textContent), ["5:00", "7:11"]);
			assert.equal(readVideoNotes(chat.id).notes.at(-1)?.text, "aha: phase");
			await act(async () => (document.querySelectorAll("[data-testid=video-note]")[0] as HTMLButtonElement).click());
			assert.deepEqual(calls.slice(1), ["seek 300", "play"]);
		} finally {
			await act(async () => reactRoot.unmount());
			for (const [key, descriptor] of previous) {
				if (descriptor) Object.defineProperty(globalThis, key, descriptor);
				else delete (globalThis as Record<string, unknown>)[key];
			}
		}
	});
});
