/**
 * The light half of the chat-diagram renderer: constants, the font probe and
 * the on-demand loader. The renderer itself (pele + temml, ~300 KB compressed,
 * measured 2027-01-02) lives in components/mermaid-engine.ts and is fetched
 * the first time a diagram mounts, so pages without one never download it.
 *
 * useMermaidRenderer() returns the synchronous renderMermaid once the engine
 * is loaded, else null (callers show their loading state). The server never
 * loads the engine, so server HTML and hydration both show that state; tests
 * that server-render diagrams `await loadMermaidEngine()` first.
 */

import { useSyncExternalStore } from "react";

type MermaidEngine = typeof import("./mermaid-engine");

/** The chart's base font size (px) — pele sizes text relative to this, so
 *  the em display-width cap (md-blocks.tsx) divides by it to match the
 *  session's reading size at any scale. */
export const MERMAID_FONT_SIZE = 16;

export type DiagramRenderResult = { svg: string; error: null } | { svg: null; error: string };

let engine: MermaidEngine | null = null;
let loading: Promise<MermaidEngine> | null = null;
const listeners = new Set<() => void>();

/** Fetch the diagram engine once; every waiting diagram re-renders when it lands. */
export function loadMermaidEngine(): Promise<MermaidEngine> {
	loading ??= import("./mermaid-engine").then(
		(loaded) => {
			engine = loaded;
			for (const listener of listeners) listener();
			return loaded;
		},
		(error: unknown) => {
			// A failed chunk fetch (offline) may succeed on the next diagram.
			loading = null;
			throw error;
		},
	);
	return loading;
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	if (!engine) loadMermaidEngine().catch(() => {});
	return () => { listeners.delete(listener); };
}

const snapshot = () => engine?.renderMermaid ?? null;

/** The synchronous renderer, or null until the engine has loaded. */
export function useMermaidRenderer(): MermaidEngine["renderMermaid"] | null {
	return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Resolve the computed CSS prose font stack in the browser so Pele measures
 *  the same font CSS draws (`var(--font-prose)`), preventing box overflow on
 *  non-default or monospace reading fonts. Pass the chart's own container element
 *  so unrelated `.lh-prose` elements elsewhere in the page cannot skew it.
 *  Returns undefined during SSR. */
export function resolvedChartFont(el?: Element | null): string | undefined {
	if (typeof document === "undefined" || typeof getComputedStyle !== "function") return undefined;
	const target = el ?? document.querySelector(".lh-prose");
	if (target) return getComputedStyle(target).fontFamily || undefined;
	const probe = document.createElement("span");
	probe.className = "lh-prose";
	probe.style.display = "none";
	document.body?.appendChild(probe);
	const family = getComputedStyle(probe).fontFamily || undefined;
	probe.remove();
	return family;
}

