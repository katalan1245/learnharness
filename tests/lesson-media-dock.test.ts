import { test } from "node:test";
import assert from "node:assert/strict";
import type { LhViewMessage } from "@/src/core";
import { lessonMediaItems, lessonMediaOf, nextDocked, type LessonMediaItem } from "@/components/phone/lesson-media-dock";

const steer = (id: string, kind: string, result: unknown, ui?: unknown): LhViewMessage => ({
	id,
	role: "user",
	metadata: { subagentResult: { kind } },
	parts: [{ type: "data-subagent-artifact", data: { kind, result, ui } }],
} as unknown as LhViewMessage);

const video = { topic: "Fourier", videoId: "abcdefghijk", title: "Circles", channel: "c", durationSeconds: 60, start: 0, why: "", summary: "", captions: "used" };

test("videos, demos and pictures are lesson media; failures and other results are not", () => {
	assert.deepEqual(lessonMediaOf(steer("v", "video", video, { watched: true })), { messageId: "v", kind: "video", title: "Circles", watched: true });
	assert.equal(lessonMediaOf(steer("d", "demo", { title: "Add circles", html: "<p>x</p>", tested: true }))?.title, "Add circles");
	assert.equal(lessonMediaOf(steer("p", "visual", { svg: "<svg/>" }))?.title, "Picture");
	assert.equal(lessonMediaOf(steer("x", "video", { ...video, videoId: "" })), null, "a video not found is not media");
	assert.equal(lessonMediaOf(steer("y", "demo", { title: "t", html: "" })), null, "a failed demo is not media");
	assert.equal(lessonMediaOf(steer("r", "research", { brief: "b", sources: [] })), null);
	assert.equal(lessonMediaOf({ id: "u", role: "user", parts: [{ type: "text", text: "hi" }] } as unknown as LhViewMessage), null);
	assert.deepEqual(lessonMediaItems([steer("p", "visual", { svg: "<svg/>" }), steer("v", "video", video)]).map((i) => i.messageId), ["p", "v"]);
});

test("new media replaces the docked one, except an unwatched video: then it waits behind the pill", () => {
	const item = (messageId: string, kind: LessonMediaItem["kind"], watched = false): LessonMediaItem => ({ messageId, kind, title: messageId, watched });
	const demo = item("d", "demo");
	assert.deepEqual(nextDocked(item("p", "visual"), demo, new Set()), { docked: "d", pending: null });
	assert.deepEqual(nextDocked(item("v", "video"), demo, new Set()), { docked: "v", pending: "d" });
	assert.deepEqual(nextDocked(item("v", "video", true), demo, new Set()), { docked: "d", pending: null }, "watched on the record");
	assert.deepEqual(nextDocked(item("v", "video"), demo, new Set(["v"])), { docked: "d", pending: null }, "watched in this visit");
	assert.deepEqual(nextDocked(undefined, demo, new Set()), { docked: "d", pending: null });
});
