/** Teacher animations (docs/archive/animations-plan.md): the player document, the
 *  maker's look-before-finish loop (faux model, fake browser), the job
 *  contracts, and the teacher tool. No real browser or provider. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import {
	createFauxCore,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type FauxResponseStep,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import type { PiEngine } from "../src/agent/models.ts";
import type { AnimationFramesResult, HeadlessApi } from "../src/agent/subagents/headless.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-animations-"));
process.env.LH_DATA_DIR = path.join(scratch, "data");
process.env.LH_AUTH_FILE = path.join(scratch, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const { buildAnimationDocument, scriptSafe } = await import("../src/core/animation-runtime.ts");
const { runAnimationMaker, defaultFrameTimes, sceneMode } = await import("../src/agent/subagents/animation-maker.ts");
const { isSubagentFailure, buildSubagentSteer } = await import("../src/core/contracts.ts");
const { jobTools } = await import("../src/agent/tools/jobs.ts");
const { TOGGLEABLE_TOOLS } = await import("../src/core/pending.ts");
const { ROLE_SLOT } = await import("../src/core/settings.ts");
const { threeSource } = await import("../src/agent/animation-library.ts");

const SCENE = `LH.animation({ mode: "2d", width: 800, height: 400,
  steps: [{ caption: "A request leaves the program.", duration: 2 }, { caption: "The OS answers.", duration: 3 }],
  setup(ctx) { ctx.dot = ctx.el("circle", { r: 10, cy: 200, fill: ctx.colors.blue }); },
  frame(ctx, f) { ctx.dot.setAttribute("cx", 100 + f.t * 100); } });`;

function png(): Buffer {
	const canvas = createCanvas(200, 100);
	const context = canvas.getContext("2d");
	context.fillStyle = "#3366aa";
	context.fillRect(0, 0, 200, 100);
	return canvas.toBuffer("image/png");
}

function scripted(steps: FauxResponseStep[]) {
	const faux = createFauxCore({ tokenSize: { min: 64, max: 64 } });
	faux.setResponses(steps);
	const base = faux.getModel();
	const model: PiEngine["model"] = { ...base, input: ["text", "image"] };
	const requests: TranscriptContext[] = [];
	const engine: PiEngine = {
		model,
		streamFn: (m, context, options) => {
			requests.push(structuredClone(context));
			return faux.streamSimple(m, context, options);
		},
	};
	return { engine, requests };
}

function imageCount(context: TranscriptContext): number {
	return context.messages.flatMap((m) => Array.isArray(m.content) ? m.content.filter((p) => p.type === "image") : []).length;
}

function text(context: TranscriptContext): string {
	return context.messages.flatMap((m) => typeof m.content === "string" ? [m.content] : m.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text)).join("\n");
}

function fakeBrowser(errorsFor: (html: string) => string[] = () => []) {
	const calls: { html: string; times: (number | "end")[] }[] = [];
	const headless: HeadlessApi = {
		available: () => true,
		unavailableReason: () => null,
		runDemo: async () => { throw new Error("unexpected demo run"); },
		renderSvg: async () => { throw new Error("unexpected svg render"); },
		renderPdfPages: async () => [],
		renderAnimationFrames: async (html, times): Promise<AnimationFramesResult> => {
			calls.push({ html, times });
			const errors = errorsFor(html);
			const steps = [{ caption: "A request leaves the program.", duration: 2 }, { caption: "The OS answers.", duration: 3 }];
			if (errors.length > 0) return { errors, total: 0, steps: [], frames: [] };
			return { errors: [], total: 5, steps, size: { width: 800, height: 400 }, frames: times.map((t) => ({ t: t === "end" ? 5 : t, png: png() })) };
		},
	};
	return { headless, calls };
}

describe("the player document", () => {
	it("embeds the runtime and scene, and three.js only for 3D", () => {
		const two = buildAnimationDocument({ scene: SCENE, mode: "2d", scheme: "dark" });
		assert.match(two, /<html data-scheme="dark">/);
		assert.ok(two.includes("window.LH=") && two.includes("LH.animation({ mode: \"2d\""));
		assert.ok(!two.includes("three.js r"));
		const three = buildAnimationDocument({ scene: SCENE.replace('"2d"', '"3d"'), mode: "3d", threeSource: threeSource() });
		assert.ok(three.includes("three.js r"), "the bundled three.js is inlined for 3D");
		assert.ok(three.length > 500_000);
	});

	it("never lets a scene close its script tag", () => {
		const doc = buildAnimationDocument({ scene: 'var s = "</script><script>alert(1)</script>"; <!-- x', mode: "2d" });
		assert.equal(doc.match(/<\/script>/g)?.length, 2, "only the runtime's and the scene's own closing tags");
		assert.equal(scriptSafe("a</SCRIPT>b"), "a<\\/SCRIPT>b");
	});

	it("reads the mode and picks frame times: each step's middle, then the end", () => {
		assert.equal(sceneMode(SCENE), "2d");
		assert.equal(sceneMode(SCENE.replace('"2d"', "'3d'")), "3d");
		assert.deepEqual(defaultFrameTimes([{ duration: 2 }, { duration: 3 }]), [1, 3.5, "end"]);
		assert.equal(defaultFrameTimes(Array.from({ length: 12 }, () => ({ duration: 1 }))).length, 8);
	});
});

describe("the animation maker", () => {
	it("writes, renders, looks and delivers the checked scene", async () => {
		const { headless, calls } = fakeBrowser();
		const { engine, requests } = scripted([
			fauxAssistantMessage([fauxToolCall("write_scene", { scene: SCENE }, { id: "w1" }), fauxToolCall("render_frames", {}, { id: "r1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Step 1 sends the request; step 2 shows the reply.")]),
		]);
		const result = await runAnimationMaker({ title: "System call", brief: "A program asks the OS for data." }, { engine, headless });
		assert.equal(result.scene, SCENE);
		assert.equal(result.mode, "2d");
		assert.equal(result.steps.length, 2);
		assert.equal(result.aspect, 2);
		assert.match(result.notes!, /^Step 1 sends/);
		assert.deepEqual(calls.at(-1)!.times, [1, 3.5, "end"], "default frames: each step's middle and the end");
		assert.equal(imageCount(requests[1]!), 3, "the model saw all three frames");
		assert.match(text(requests[1]!), /step 2\/2: "The OS answers\."/);
	});

	it("makes the model look before it may finish", async () => {
		const { headless } = fakeBrowser();
		const { engine, requests } = scripted([
			fauxAssistantMessage([fauxToolCall("write_scene", { scene: SCENE }, { id: "w1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Done, trust me.")]),
			fauxAssistantMessage([fauxText("Looked: both steps are right.")]),
		]);
		const result = await runAnimationMaker({ title: "System call", brief: "…" }, { engine, headless });
		assert.equal(requests.length, 3);
		assert.match(text(requests[2]!), /You finished without looking at frames/);
		assert.ok(imageCount(requests[2]!) > 0);
		assert.equal(result.scene, SCENE);
		assert.match(result.notes!, /^Looked/);
	});

	it("never delivers a scene that does not run", async () => {
		const broken = "LH.animation({ mode: \"2d\", steps: [] })";
		const { headless } = fakeBrowser((html) => html.includes("steps: []") ? ["steps must be a non-empty array"] : []);
		const { engine, requests } = scripted([
			fauxAssistantMessage([fauxToolCall("write_scene", { scene: broken }, { id: "w1" }), fauxToolCall("render_frames", {}, { id: "r1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Finished.")]),
			fauxAssistantMessage([fauxText("Finished again.")]),
		]);
		const result = await runAnimationMaker({ title: "Broken", brief: "…" }, { engine, headless, maxIterations: 3 });
		assert.equal(result.scene, "");
		assert.match(result.notes!, /^FAILED: iteration limit/);
		assert.match(text(requests[1]!), /ERRORS — the scene did not run cleanly:\n- steps must be a non-empty array/);
		assert.match(text(requests[2]!), /does not run cleanly/);
		assert.ok(requests.every((r) => imageCount(r) === 0));
	});

	it("refuses an edit that does not match exactly once", async () => {
		const { headless } = fakeBrowser();
		const { engine, requests } = scripted([
			fauxAssistantMessage([fauxToolCall("write_scene", { scene: SCENE }, { id: "w1" }), fauxToolCall("edit_scene", { old_text: "ctx", new_text: "c" }, { id: "e1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxToolCall("render_frames", { times: [0.5] }, { id: "r1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Fine.")]),
		]);
		const result = await runAnimationMaker({ title: "Edit", brief: "…" }, { engine, headless });
		assert.match(text(requests[1]!), /old_text appears \d+ times/);
		assert.equal(result.scene, SCENE);
	});

	it("fails honestly without a browser that can render frames", async () => {
		const { engine } = scripted([]);
		const headless: HeadlessApi = { available: () => true, unavailableReason: () => null, runDemo: async () => { throw new Error("x"); }, renderSvg: async () => png(), renderPdfPages: async () => [] };
		const result = await runAnimationMaker({ title: "No browser", brief: "…" }, { engine, headless });
		assert.equal(result.scene, "");
		assert.match(result.notes!, /^FAILED: this browser helper cannot render animation frames/);
	});
});

describe("job contracts and the teacher tool", () => {
	it("an empty scene is a failure", () => {
		assert.equal(isSubagentFailure("animation", { title: "x", mode: "", scene: "", steps: [] }), true);
		assert.equal(isSubagentFailure("animation", { title: "x", mode: "2d", scene: SCENE, steps: [] }), false);
	});

	it("the delivered steer carries the scene and lists the steps for the teacher", () => {
		const steer = buildSubagentSteer({ id: "job_1", kind: "animation", toolCallId: "call_1" }, { title: "Hello", mode: "2d", scene: SCENE, steps: [{ caption: "A", duration: 2 }, { caption: "B", duration: 3 }] });
		assert.equal(steer.customType, "subagent-steer");
		assert.match(steer.content, /Hello/);
		assert.match(steer.content, /2\. \(0:02\) B/);
		assert.equal((steer.details as { result: { scene: string } }).result.scene, SCENE);
	});

	it("the animation tool is a toggleable job tool on the Vision slot", async () => {
		assert.ok((TOGGLEABLE_TOOLS as readonly string[]).includes("animation"));
		assert.equal(ROLE_SLOT.animationMaker, "vision");
		const spawned: unknown[] = [];
		const created: { kind: string }[] = [];
		const tools = jobTools({
			chatId: "chat_1",
			jobStore: {
				createJob: (job: { kind: string }) => { created.push(job); return { ...job, id: "job_1" }; },
				findJobByToolCallId: () => undefined,
			} as never,
			spawn: (job, input) => spawned.push({ job, input }),
		});
		assert.ok(tools.animation, "the teacher gets the animation tool");
		const output = await tools.animation!.execute("call_1", { title: "Flow", brief: "Two boxes." }, undefined as never);
		assert.match(JSON.stringify(output), /Dispatched \(job job_1\)/);
		assert.equal(created[0]!.kind, "animation");
		assert.equal(spawned.length, 1);
	});
});
