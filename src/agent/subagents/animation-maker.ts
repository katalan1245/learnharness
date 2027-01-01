import { randomUUID } from "node:crypto";
import type { Message, Tool, ToolResultMessage, Usage } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { piEngineFor, type PiEngine } from "../models.ts";
import { ANTIGRAVITY_PROVIDER } from "../antigravity/constants.ts";
import { processImage, type ProcessImageResult } from "../image-processing/index.ts";
import { providerEventObserver } from "../provider-events.ts";
import { backgroundCaptureStream, createBackgroundCapture } from "../background-capture.ts";
import { createWorkerRequestScope } from "../worker-request-admission.ts";
import type { AnimationResult } from "../../core/contracts.ts";
import { buildAnimationDocument, type AnimationMode } from "../../core/animation-runtime.ts";
import { threeSource } from "../animation-library.ts";
import { getHeadless, type AnimationFramesResult, type HeadlessApi } from "./headless.ts";
import { streamOnce, toolText } from "./visual-maker.ts";

/**
 * The animation maker (docs/archive/animations-plan.md): writes ONE short animated
 * explanation as a scene script for the player runtime
 * (src/core/animation-runtime.ts), renders frames of it in the headless
 * browser, LOOKS at them, and iterates — the visual maker's doctrine,
 * extended over time. Nothing is delivered without its final version having
 * been rendered error-free and looked at.
 *
 * Failure: { scene: "", mode: "", notes: "FAILED: …" } — the card shows the
 * note, the teacher falls back to prose.
 */

export interface AnimationMakerInput {
	title: string;
	brief: string;
}

export interface AnimationMakerOptions {
	/** Test seam: scripted engine; production uses the animationMaker role. */
	engine?: PiEngine;
	headless?: HeadlessApi;
	/** Assistant-turn cap (default 24). */
	maxIterations?: number;
	onActivity?: (line: string) => void;
	abortSignal?: AbortSignal;
	onUsage?: (usage: Usage) => void;
	chatId?: string;
}

const MAX_FRAMES = 8;
const DEFAULT_MAX_ITERATIONS = 24;

export const ANIMATION_INSTRUCTIONS = `You are an animation maker inside a learning app. You receive a brief for ONE short animated
explanation and deliver it as a scene script for the app's player. You never see the lesson; the brief is
everything you know. Think "a good lecture slide that moves": simple shapes, clear labels, one idea per
step — not a film. Prefer 2D. Use 3D only when the brief's idea is genuinely three-dimensional (a surface,
a rotation in space, a vector in 3D, a solid).

THE SCENE SCRIPT — plain JavaScript (ES2020, no imports, no network, no storage) that calls LH.animation once:

LH.animation({
  mode: "2d",                       // or "3d"
  width: 800, height: 450,          // stage size; 2D draws in this coordinate space (SVG viewBox)
  steps: [                          // 3-7 steps; each caption is ONE short sentence shown under the stage
    { caption: "A process asks the kernel to read a file.", duration: 2.5 },
    { caption: "The kernel hands the request to the disk driver.", duration: 3 },
  ],
  setup(ctx) { /* create every object ONCE and keep references on ctx */ },
  frame(ctx, f) { /* set every animated property for time f.t */ },
});

frame(ctx, f) MUST be a pure function of time: it sets the full state for that moment (positions,
opacity, colors, text) from f alone, never by incrementing what the previous frame left. The learner
scrubs and jumps between steps, so any frame can follow any other. f has:
  f.t (seconds since start), f.step (0-based step index), f.p (0..1 progress within the step),
  f.stepT (seconds into the step), f.total, f.steps.
Show earlier steps' results in later steps (if step 1 drew an arrow, it stays drawn in step 2):
compute each element's state from f.step and f.p, e.g. opacity = f.step > 1 ? 1 : f.step === 1 ? f.p : 0.

Helpers: LH.lerp(a, b, p), LH.ease(p) (smooth 0..1), LH.clamp(x, lo, hi),
LH.seg(p, a, b) — eased 0..1 progress of p between a and b (e.g. LH.seg(f.p, 0, 0.5) for the first half).

2D (mode "2d"): ctx.svg is the SVG root; ctx.el(tag, attrs, parent?) creates an SVG element (attrs.text sets
its text content). ctx.colors holds CSS colors that follow the app's light or dark theme — ALWAYS use them,
never hard-coded hex: fg (text, strokes), muted, faint (grid lines, inactive), panel (box fills), bg, and
accents blue, orange, green, red, purple, teal, yellow. Text is already the theme's foreground; set
font-size on <text> (16-24 reads well). Keep 30+ units of margin from the edges.

3D (mode "3d"): ctx.THREE is three.js (r187); ctx.scene, ctx.camera (PerspectiveCamera, starts at (4,3,6)
looking at the origin), ctx.renderer, ctx.target (the point the learner orbits around, a THREE.Vector3 —
set it if your subject is not at the origin). ctx.colors holds plain color strings for the theme (the same
names as 2D) — use them for materials. Add lights in setup (ambient + one directional). The learner can
drag to rotate and scroll/pinch to zoom on top of your camera. Labels in 3D are hard to read: keep them
few, or explain with the captions instead. No textures or models from the network.

The player (play/pause, timeline, step buttons, speed, captions) is built in — never draw your own controls,
titles or captions inside the stage.

Quality bar: one idea per step; large, sparse, readable; motion that shows the CAUSE (things move from where
they were to where they go); consistent colors with a meaning (e.g. data is always blue). Nothing false:
a wrong direction, order or label is a failure even if it looks nice. Total length 8-25 seconds.

Your tools:
- write_scene({ scene }) — the complete script (overwrites the previous one).
- edit_scene({ old_text, new_text }) — replace one exact spot (old_text must appear exactly once).
- render_frames({ times? }) — run the scene in a browser and show you frames: by default the middle of every
  step and the end; or pass up to ${MAX_FRAMES} times in seconds. Errors are reported instead of frames.

THE RULE: verify by looking. You are done only when the frames of your FINAL script rendered without errors
and you looked at them and they are true to the brief: correct order, directions and labels; nothing
overlapping, clipped or too small; earlier steps' results still visible where they should be.

Your FINAL message: 1-2 sentences of notes for the teacher (what each step shows, anything to point at) —
never the script itself. If you cannot make a correct animation of the brief, say so and why.`;

export function createAnimationTools(): Record<string, Tool> {
	return {
		write_scene: {
			name: "write_scene",
			description: "Write the complete scene script (overwrites any previous version).",
			parameters: Type.Object({
				scene: Type.String({ description: "JavaScript that calls LH.animation({...}) exactly once." }),
			}),
		},
		edit_scene: {
			name: "edit_scene",
			description: "Replace one exact spot in the current script: old_text must appear EXACTLY ONCE. Call write_scene first.",
			parameters: Type.Object({
				old_text: Type.String({ description: "The exact text to replace — must match exactly once." }),
				new_text: Type.String({ description: "The replacement text." }),
			}),
		},
		render_frames: {
			name: "render_frames",
			description: `Run the current script and show frames. Default: the middle of every step plus the end (at most ${MAX_FRAMES}). Or pass times in seconds.`,
			parameters: Type.Object({
				times: Type.Optional(Type.Array(Type.Number(), { description: `Up to ${MAX_FRAMES} times in seconds.`, maxItems: MAX_FRAMES })),
			}),
		},
	};
}

/** The scene's declared mode, read without running it (the runtime validates). */
export function sceneMode(scene: string): AnimationMode {
	return /\bmode\s*:\s*["'`]3d["'`]/i.test(scene) ? "3d" : "2d";
}

/** Default frame times: the middle of each step, then the end, at most MAX_FRAMES. */
export function defaultFrameTimes(steps: { duration: number }[]): (number | "end")[] {
	const middles: number[] = [];
	let at = 0;
	for (const step of steps) {
		middles.push(at + step.duration / 2);
		at += step.duration;
	}
	const keep = MAX_FRAMES - 1;
	const picked = middles.length <= keep ? middles : Array.from({ length: keep }, (_, i) => middles[Math.round(i * (middles.length - 1) / (keep - 1))]!);
	return [...picked, "end"];
}

function clock(t: number): string {
	return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}${t % 1 ? `.${Math.round((t % 1) * 10)}` : ""}`;
}

export async function runAnimationMaker(input: AnimationMakerInput, opts: AnimationMakerOptions = {}): Promise<AnimationResult> {
	const title = input.title.trim() || "Animation";
	const failed = (notes: string): AnimationResult => ({ title, mode: "", scene: "", steps: [], notes: `FAILED: ${notes}` });
	const headless = opts.headless ?? getHeadless();
	const reason = headless.unavailableReason();
	if (reason) return failed(reason);
	if (!headless.renderAnimationFrames) return failed("this browser helper cannot render animation frames");
	const renderFrames = headless.renderAnimationFrames.bind(headless);

	const engine = opts.engine ?? piEngineFor("animationMaker");
	if (engine.model.provider === ANTIGRAVITY_PROVIDER) {
		return failed("animations don't support Antigravity models yet — choose another Vision model in Settings → Agent");
	}
	const tools = createAnimationTools();
	const declarations = Object.values(tools);
	const sessionId = randomUUID();
	const capture = createBackgroundCapture({ role: "animationMaker", runId: sessionId, sourceId: opts.chatId });
	const requests = createWorkerRequestScope(engine.streamFn, opts.abortSignal);
	const streamEngine = { ...engine, streamFn: backgroundCaptureStream(requests.streamFn, capture) };
	const observer = opts.chatId ? providerEventObserver(opts.chatId, "job:animationMaker") : undefined;
	const maxIterations = opts.maxIterations ?? DEFAULT_MAX_ITERATIONS;

	let messages: Message[] = [{
		role: "user",
		content: [
			"Brief for ONE animation (from the teacher, verbatim — it is everything you know):",
			`Title: ${title}`,
			input.brief.trim() || "(no brief)",
			"",
			"Write the scene, render frames, look at them, iterate until correct, then finish with your notes.",
		].join("\n"),
		timestamp: Date.now(),
	}];

	let current: string | null = null;
	/** The script whose frames were last shown error-free. */
	let looked: string | null = null;
	let lastRender: AnimationFramesResult | null = null;

	type Preview = Extract<ProcessImageResult, { ok: true }>;
	const render = async (scene: string, times?: number[]): Promise<{ text: string; images: { label: string; image: Preview }[] }> => {
		const mode = sceneMode(scene);
		const html = buildAnimationDocument({ scene, mode, scheme: "light", autoplay: false, threeSource: mode === "3d" ? threeSource() : undefined });
		// A first pass learns the steps (for default times) when none were given.
		let result = await renderFrames(html, times && times.length > 0 ? times.slice(0, MAX_FRAMES) : [0]);
		if (result.errors.length === 0 && !(times && times.length > 0)) result = await renderFrames(html, defaultFrameTimes(result.steps));
		opts.abortSignal?.throwIfAborted();
		lastRender = result;
		if (result.errors.length > 0) {
			return { text: `ERRORS — the scene did not run cleanly:\n${result.errors.slice(0, 8).map((e) => `- ${e}`).join("\n")}\nFix them (write_scene or edit_scene) and render again.`, images: [] };
		}
		const images: { label: string; image: Preview }[] = [];
		for (const frame of result.frames) {
			const shown = await processImage(frame.png, "image/png", { resizeOptions: engine.model.inputLimits?.images?.resize });
			if (!shown.ok) throw new Error(shown.message);
			let index = 0;
			let at = 0;
			result.steps.forEach((step, i) => { if (frame.t >= at - 1e-9) index = i; at += step.duration; });
			images.push({ label: `t=${clock(frame.t)} — step ${index + 1}/${result.steps.length}: "${result.steps[index]?.caption ?? ""}"`, image: shown });
		}
		const purity = result.historyDependent
			? "\nWARNING: the same moment looked different after visiting the end — frame() depends on earlier frames. Make it set the full state from f alone."
			: "";
		return {
			text: `Rendered ${result.frames.length} frames of ${result.steps.length} steps (${clock(result.total)} total). They follow in the next message — look at each one critically.${purity}`,
			images,
		};
	};
	const framesMessage = (lead: string, images: { label: string; image: Preview }[]): Message => ({
		role: "user",
		content: [
			{ type: "text", text: lead },
			...images.flatMap(({ label, image }) => [
				{ type: "text" as const, text: [label, ...image.hints].join("\n") },
				{ type: "image" as const, data: image.data, mimeType: image.mimeType },
			]),
		],
		timestamp: Date.now(),
	});

	try {
		for (let iteration = 0; iteration < maxIterations; iteration++) {
			const reply = await streamOnce(streamEngine, ANIMATION_INSTRUCTIONS, messages, declarations, sessionId, engine.level, opts.abortSignal, observer, capture);
			opts.onUsage?.(reply.usage);
			messages = [...messages, reply];
			const calls = reply.content.filter((c): c is Extract<typeof c, { type: "toolCall" }> => c.type === "toolCall");

			if (calls.length === 0) {
				const notes = reply.content.filter((c): c is { type: "text"; text: string } => c.type === "text").map((c) => c.text).join("").trim();
				if (!current) return failed(notes || "no scene was written");
				if (looked === current) {
					const rendered = lastRender as AnimationFramesResult | null;
					const size = rendered?.size;
					return {
						title, mode: sceneMode(current), scene: current, steps: rendered?.steps ?? [],
						...(size && size.height > 0 ? { aspect: size.width / size.height } : {}),
						notes: notes || undefined,
					};
				}
				// Never deliver unlooked: render the final script and make it look.
				const shown = await render(current);
				if (shown.images.length === 0) {
					messages = [...messages, { role: "user", content: `You finished, but your final script does not run cleanly. ${shown.text}`, timestamp: Date.now() }];
				} else {
					looked = current;
					messages = [...messages, framesMessage(`You finished without looking at frames of your final script. Here they are. If they are correct, reply with just your notes; otherwise fix and render again.`, shown.images)];
				}
				opts.onActivity?.("render_frames: checking final version");
				continue;
			}

			const results: ToolResultMessage[] = [];
			let pending: { label: string; image: Preview }[] | null = null;
			for (const call of calls) {
				const args = (call.arguments ?? {}) as Record<string, unknown>;
				if (call.name === "write_scene") {
					if (typeof args.scene !== "string" || !args.scene.includes("LH.animation")) {
						results.push(toolText(call.id, call.name, "ERROR: expected the complete script calling LH.animation({...}) in `scene`."));
						continue;
					}
					current = args.scene;
					pending = null;
					opts.onActivity?.(`write_scene: ${(current.length / 1024).toFixed(1)} KB`);
					results.push(toolText(call.id, call.name, `Saved (${current.length} bytes, ${sceneMode(current)}). Call render_frames to look at it.`));
				} else if (call.name === "edit_scene") {
					if (!current) { results.push(toolText(call.id, call.name, "ERROR: nothing to edit — call write_scene first.")); continue; }
					if (typeof args.old_text !== "string" || !args.old_text || typeof args.new_text !== "string") {
						results.push(toolText(call.id, call.name, "ERROR: expected old_text (non-empty) and new_text strings."));
						continue;
					}
					const count = current.split(args.old_text).length - 1;
					if (count !== 1) {
						results.push(toolText(call.id, call.name, count === 0 ? "ERROR: old_text not found." : `ERROR: old_text appears ${count} times — include more context.`));
						continue;
					}
					current = current.replace(args.old_text, () => args.new_text as string);
					pending = null;
					opts.onActivity?.("edit_scene: applied");
					results.push(toolText(call.id, call.name, "OK — replaced 1 occurrence. Call render_frames to look at it."));
				} else if (call.name === "render_frames") {
					if (!current) { results.push(toolText(call.id, call.name, "ERROR: nothing to render — call write_scene first.")); continue; }
					opts.onActivity?.("render_frames: rendering");
					const times = Array.isArray(args.times) ? args.times.filter((t): t is number => typeof t === "number" && Number.isFinite(t)) : undefined;
					try {
						const shown = await render(current, times);
						if (shown.images.length > 0) { looked = current; pending = shown.images; }
						results.push(toolText(call.id, call.name, shown.text));
					} catch (err) {
						opts.abortSignal?.throwIfAborted();
						results.push(toolText(call.id, call.name, `RENDER ERROR: ${err instanceof Error ? err.message : String(err)}`));
					}
				} else {
					results.push(toolText(call.id, call.name, `ERROR: unknown tool "${call.name}". Use write_scene, edit_scene or render_frames.`));
				}
			}
			messages = [...messages, ...results];
			if (pending) messages = [...messages, framesMessage("Here are the frames:", pending)];
		}
		return failed(`iteration limit (${maxIterations}) reached without a finished, checked animation`);
	} finally {
		requests.close();
	}
}
