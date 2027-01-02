/**
 * The spending meter seam (docs/spending.md): every model request made
 * through piEngineForSpec passes here, so one place can both COUNT it
 * (tokens, for the monthly AI spending page) and PAUSE it (the person's
 * monthly limit).
 *
 * The agent layer never imports the server, so the server installs the
 * meter (src/server/spending.ts). It lives on globalThis because Next can
 * load this module more than once in one process. No meter installed
 * (tests, scripts) means nothing is counted and nothing is paused.
 */
import type { AssistantMessageEventStream, Usage } from "@earendil-works/pi-ai";
import { lazyStream } from "@earendil-works/pi-ai/api/lazy";
import type { StreamFunction } from "@earendil-works/pi-ai";

export interface SpendMeter {
	/** A sentence to refuse this request with, or null to let it run. */
	refusal(model: string): string | null;
	/** One finished (or failed) request's reported token counts. */
	record(model: string, usage: Usage): void;
}

const KEY = Symbol.for("learnharness.spendMeter");
const shared = globalThis as typeof globalThis & { [KEY]?: SpendMeter };

export function installSpendMeter(meter: SpendMeter | undefined): void {
	shared[KEY] = meter;
}

export function spendMeter(): SpendMeter | undefined {
	return shared[KEY];
}

/** The error a paused request fails with; the chat shows its message. */
export class SpendingLimitError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SpendingLimitError";
	}
}

/** Wrap one engine's stream function: ask before each request, count after. */
export function meteredStream(modelId: string, streamFn: StreamFunction): StreamFunction {
	return (model, context, options) => {
		const meter = spendMeter();
		if (!meter) return streamFn(model, context, options);
		let refusal: string | null = null;
		try { refusal = meter.refusal(modelId); }
		catch (error) { console.error("[spending] limit check failed; letting the request run:", error); }
		if (refusal) {
			const message = refusal;
			return lazyStream(model, async () => { throw new SpendingLimitError(message); }) as AssistantMessageEventStream;
		}
		const stream = streamFn(model, context, options);
		void stream.result().then((message) => {
			const usage = message?.usage;
			if (usage && (usage.input > 0 || usage.output > 0 || usage.cacheRead > 0 || usage.cacheWrite > 0)) {
				try { meter.record(modelId, usage); }
				catch (error) { console.error("[spending] could not record a request:", error); }
			}
		}, () => { /* the caller sees the failure; nothing billed to count */ });
		return stream;
	};
}
